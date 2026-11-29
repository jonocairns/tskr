import "server-only";

import { Temporal } from "@js-temporal/polyfill";
import { type AssignedTask, Prisma, type TaskReminder, type TaskScheduleVersion } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import type { z } from "zod";
import { getAssignedTaskEligibility, getAssignedTaskPeriodBounds } from "@/lib/assignedTasks";
import { prisma } from "@/lib/prisma";
import type { ReminderInput } from "@/lib/taskReminders";
import {
	getDefaultOccurrenceCutoff,
	getDefaultScheduleOpening,
	getTaskScheduleLocal,
	getTaskScheduleOpening,
	getTaskSchedulePosition,
	getTaskScheduleTiming,
	type TaskScheduleTemplate,
} from "@/lib/taskSchedule";
import {
	canEditOwnTaskTiming,
	isValidTaskTiming,
	type ResolvedTaskTiming,
	resolveTaskLocal,
	resolveTaskTiming,
	TASK_SCHEDULE_INTERVALS,
	type TaskTimingInput,
	toTaskLocal,
} from "@/lib/taskTiming";
import { lockAssignedTask } from "@/server/assignedTaskState";
import {
	getMemberReminderReach,
	getReminderInput,
	getReminderPreview,
	resolveReminderInput,
	writeTaskReminder,
} from "@/server/taskReminderSettings";
import {
	assertTaskAssignmentMembers,
	getApproverAssignmentMembers,
	getTaskAssignmentMembers,
	type occurrenceAssigneeSchema,
	readOccurrenceAssigneeOverride,
	readTaskRotation,
	resolveTaskOccurrenceAssignee,
	updateTaskOccurrenceAssignee,
} from "@/server/taskRotations";
import { timingError } from "@/server/taskTimingErrors";

type TransactionClient = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
type Schedule = {
	id: string;
	source: AssignedTask & { reminder?: TaskReminder | null };
	versions: TaskScheduleVersion[];
};

const scheduleInclude = {
	source: { include: { reminder: true } },
	versions: { orderBy: { firstPosition: "asc" } },
} as const;

const scheduleWhere = (householdId: string, presetId?: string) => ({
	source: { householdId, presetId, archivedAt: null, preset: { archivedAt: null } },
});

const getVersion = <Version extends TaskScheduleTemplate>(versions: Version[], position: number) =>
	versions.findLast((version) => version.firstPosition <= position);

const getSeriesTiming = (versions: TaskScheduleTemplate[], version: TaskScheduleTemplate, position: number) =>
	getTaskScheduleTiming(version, position, getVersion(versions, position + 1));

const occurrenceData = (schedule: Schedule, version: TaskScheduleVersion, position: number) => ({
	...getSeriesTiming(schedule.versions, version, position),
	cadenceIntervalMinutes: version.interval,
});

// Preserve earlier work, completed tasks, and rows with individual changes when revising a series.
const replaceableOccurrenceWhere = {
	status: "ACTIVE",
	archivedAt: null,
	skippedAt: null,
	occurrenceOverridden: false,
	logs: { none: {} },
} as const;

type AssignmentMembers = Awaited<ReturnType<typeof getTaskAssignmentMembers>>;

// Task details also report whether each member can receive a reminder. Only approvers see other members' reach;
// null means hidden.
const getTimingMembers = async (db: Pick<TransactionClient, "householdMember">, householdId: string, actor: Actor) => {
	const members = await getTaskAssignmentMembers(db, householdId);
	const reach = await getMemberReminderReach(db, householdId);
	return members.map((member) => ({
		...member,
		...(actor.canManage || member.userId === actor.userId
			? (reach.get(member.id) ?? { taskRemindersEnabled: false, hasPushDevice: false })
			: { taskRemindersEnabled: null, hasPushDevice: null }),
	}));
};

type TimingMembers = Awaited<ReturnType<typeof getTimingMembers>>;

const getRotationReach = (rotation: { memberIds: string[] } | null | undefined, members: TimingMembers) =>
	rotation?.memberIds.map((memberId) => {
		// A former member can't receive reminders.
		const member = members.find((candidate) => candidate.id === memberId);
		return {
			memberId,
			taskRemindersEnabled: member ? member.taskRemindersEnabled : false,
			hasPushDevice: member ? member.hasPushDevice : false,
		};
	}) ?? null;

type Rotation = { memberIds: string[]; anchorPosition: number };

// Index of the member whose turn a position is, before skipping departed members.
const getRotationIndex = ({ memberIds, anchorPosition }: Rotation, position: number) =>
	(((position - anchorPosition) % memberIds.length) + memberIds.length) % memberIds.length;

// Task details list a rotation next person first. A list that keeps the same cycle from the next position is unchanged.
const isSameRotation = (memberIds: string[] | null, original: Rotation | null, position: number) => {
	if (!memberIds || !original) return !memberIds && !original;
	if (memberIds.length !== original.memberIds.length) return false;
	const start = getRotationIndex(original, position);
	return memberIds.every((id, index) => id === original.memberIds[(start + index) % memberIds.length]);
};

const qualifyingOccurrenceLogWhere = {
	revertedAt: null,
	status: { in: ["PENDING", "APPROVED"] },
} satisfies Prisma.PointLogWhereInput;

const liveOccurrenceWhere = (at: Date) =>
	({
		status: "ACTIVE",
		archivedAt: null,
		skippedAt: null,
		expiresAt: { gt: at },
		logs: { none: qualifyingOccurrenceLogWhere },
	}) satisfies Prisma.AssignedTaskWhereInput;

// The live turn just before the next canonical position, whichever row opened task details.
const getSeriesPredecessor = async (
	db: Pick<TransactionClient, "assignedTask">,
	schedule: Pick<Schedule, "id">,
	position: number,
	now: Date,
	members: AssignmentMembers,
	// The revised next opening when an edit replaces the version from this position.
	nextOpening?: Date | null,
) => {
	if (position < 1) return null;
	const row = await db.assignedTask.findFirst({
		where: { ...liveOccurrenceWhere(now), occurrenceScheduleId: schedule.id, schedulePosition: position - 1 },
		include: { _count: { select: { logs: true } } },
	});
	if (!row) return null;
	const assignee = members.find((member) => member.userId === row.assignedToId);
	// Mirror reviseScheduleTiming: only an open turn with a default cutoff and no recorded work or override moves.
	const revised =
		nextOpening &&
		!row.hasExplicitExpiry &&
		!row._count.logs &&
		!row.occurrenceOverridden &&
		row.availableAt &&
		row.availableAt <= now
			? getDefaultOccurrenceCutoff(nextOpening, row)
			: null;
	return {
		position: position - 1,
		dueAt: row.dueAt,
		intendedAt: row.intendedAt,
		expiresAt: row.expiresAt,
		// The cutoff this edit sets, or null when it stays as it is.
		revisedExpiresAt: revised && revised.getTime() !== row.expiresAt?.getTime() ? revised : null,
		hasExplicitExpiry: row.hasExplicitExpiry,
		hasLogs: row._count.logs > 0,
		occurrenceOverridden: row.occurrenceOverridden,
		assigneeMemberId: assignee?.id ?? null,
		assigneeName: assignee ? (assignee.user.name ?? assignee.user.email) : null,
	};
};

const refreshScheduleAssignees = async (
	tx: TransactionClient,
	schedule: Schedule,
	at: Date,
	members: AssignmentMembers,
	fromPosition?: number,
) => {
	const rows = await tx.assignedTask.findMany({
		where: {
			...liveOccurrenceWhere(at),
			occurrenceScheduleId: schedule.id,
			schedulePosition: { gte: fromPosition },
		},
		select: { id: true, assignedToId: true, schedulePosition: true, occurrenceAssigneeOverride: true },
	});
	for (const row of rows) {
		if (row.schedulePosition == null) continue;
		const version = getVersion(schedule.versions, row.schedulePosition);
		const override = readOccurrenceAssigneeOverride(row);
		if (!version) continue;
		const assignedToId = resolveTaskOccurrenceAssignee({
			position: row.schedulePosition,
			version,
			override,
			members,
			// A fixed turn keeps its own assignee if the series default changed for later turns.
			defaultAssigneeId: override || fromPosition !== undefined ? schedule.source.assignedToId : row.assignedToId,
		});
		if (assignedToId !== row.assignedToId) {
			await updateTaskOccurrenceAssignee(tx, row, assignedToId);
		}
	}
};

const refreshScheduleAssignmentDefaults = async (
	tx: TransactionClient,
	schedule: Schedule,
	at: Date,
	members: AssignmentMembers,
) => {
	const { source } = schedule;
	const retiredDefault = source.assignedToId && !members.some((member) => member.userId === source.assignedToId);
	if (retiredDefault) await updateTaskOccurrenceAssignee(tx, source, null);
	const refreshed = retiredDefault ? { ...schedule, source: { ...source, assignedToId: null } } : schedule;
	await refreshScheduleAssignees(tx, refreshed, at, members);
	return refreshed;
};

// A stale board can complete a task without refreshing first. Call after checking capacity under the write lock.
export const refreshTaskOccurrenceAssignee = async (tx: TransactionClient, task: AssignedTask, at: Date) => {
	const { occurrenceScheduleId, schedulePosition } = task;
	if (!occurrenceScheduleId || schedulePosition == null) return null;
	const schedule = await tx.taskSchedule.findUnique({ where: { id: occurrenceScheduleId }, include: scheduleInclude });
	if (!schedule) return null;
	const members = await getTaskAssignmentMembers(tx, task.householdId);
	await refreshScheduleAssignmentDefaults(tx, schedule, at, members);
	return tx.assignedTask.findUnique({
		where: { id: task.id },
		select: { assignedToId: true, assignedTo: { select: { name: true, email: true } } },
	});
};

export const materializeTaskOccurrence = async (
	tx: TransactionClient,
	schedule: Schedule,
	position: number,
	members?: AssignmentMembers,
) => {
	const version = getVersion(schedule.versions, position);
	if (!version || schedule.source.archivedAt) return null;
	const key = { occurrenceScheduleId: schedule.id, schedulePosition: position };
	const existing = await tx.assignedTask.findUnique({ where: { occurrenceScheduleId_schedulePosition: key } });
	if (existing) return existing;
	const assignedToId = resolveTaskOccurrenceAssignee({
		position,
		version,
		override: null,
		members: members ?? (await getTaskAssignmentMembers(tx, schedule.source.householdId)),
		defaultAssigneeId: schedule.source.assignedToId,
	});
	return tx.assignedTask.create({
		data: {
			...key,
			...occurrenceData(schedule, version, position),
			assignedToId,
			householdId: schedule.source.householdId,
			presetId: schedule.source.presetId,
			assignedById: schedule.source.assignedById,
			// Preserve eligibility for historical generation, but never before the series was created.
			assignedAt: schedule.source.cadenceEndsAt ?? schedule.source.assignedAt,
			cadenceTarget: 1,
		},
	});
};

// Caller acquires lockAssignedTask before any reads. Materialize the current and next position;
// a worker or late logger can use the same function at its reference instant.
export const materializeHouseholdTaskOccurrences = async (
	tx: TransactionClient,
	{
		householdId,
		at,
		presetId,
		assigneeAt = at,
	}: { householdId: string; at: Date; presetId?: string; assigneeAt?: Date },
) => {
	const schedules = await tx.taskSchedule.findMany({
		where: scheduleWhere(householdId, presetId),
		include: scheduleInclude,
	});
	if (schedules.length === 0) return;
	const members = await getTaskAssignmentMembers(tx, householdId);
	for (const saved of schedules) {
		// Also refresh moves whose timing puts them outside the canonical positions materialized below.
		const schedule = await refreshScheduleAssignmentDefaults(tx, saved, assigneeAt, members);
		for (const [index, version] of schedule.versions.entries()) {
			const estimate = getTaskSchedulePosition(version, at);
			const end = schedule.versions[index + 1]?.firstPosition ?? Infinity;
			const position = Math.min(estimate, end - 1);
			// A later version can extend the outgoing version's last window past its usual opening.
			if (
				position >= version.firstPosition &&
				(estimate < end || getSeriesTiming(schedule.versions, version, position).expiresAt > at)
			) {
				await materializeTaskOccurrence(tx, schedule, position, members);
			}
			// Keep upcoming rows available for editing individual occurrences.
			let remaining = 2;
			for (
				let candidate = Math.max(version.firstPosition, estimate + 1);
				candidate < end && remaining > 0;
				candidate++
			) {
				const occurrence = await materializeTaskOccurrence(tx, schedule, candidate, members);
				if (
					occurrence?.status === "ACTIVE" &&
					!occurrence.archivedAt &&
					!occurrence.skippedAt &&
					occurrence.expiresAt &&
					occurrence.expiresAt > at
				) {
					remaining--;
				}
			}
		}
	}
};

export const refreshHouseholdTaskOccurrences = async (householdId: string, at: Date) => {
	if (!(await prisma.taskSchedule.findFirst({ where: scheduleWhere(householdId), select: { id: true } }))) return;
	await prisma.$transaction(async (tx) => {
		await lockAssignedTask(tx, "", householdId);
		await materializeHouseholdTaskOccurrences(tx, { householdId, at });
	});
};

const assertTimingOrder = (timing: ReturnType<typeof resolveTaskTiming>) => {
	if (!isValidTaskTiming(timing)) throw timingError("TASK_TIMING_ORDER", "Check the order of the task times.");
};

const buildTemplate = (timing: TaskTimingInput, interval: number, position: number, timeZone: string) => {
	const opensLocal = getDefaultScheduleOpening(timing);
	if (!opensLocal) throw timingError("TASK_TIMING_NEEDS_TIME", "Add a time to start the calendar schedule.");
	// Check wall-clock order even when multiple invalid local times resolve to the same first instant after a gap.
	assertTimingOrder(resolveTaskTiming({ ...timing, show: opensLocal }, "UTC"));
	const opens = Temporal.PlainDateTime.from(opensLocal);
	// Use the shortest normal interval so the opening and deadline offsets work in every month.
	const shortestDays = Math.min(
		interval / 1440,
		({ 43200: 28, 129600: 89, 525600: 365 } as Record<number, number>)[interval] ?? Infinity,
	);
	const end = opens.add({ days: shortestDays });
	// A planned time must come before the next opening, so consecutive turns never share it.
	const limits = [
		[timing.at, 0],
		[timing.by, 1],
		[timing.expires, 1],
	] as const;
	for (const [value, limit] of limits) {
		if (value && Temporal.PlainDateTime.compare(value, end) >= limit) {
			throw timingError("TASK_TIMING_OUTSIDE_INTERVAL", "Keep the task times within one repeat interval.");
		}
	}
	return {
		firstPosition: position,
		anchorPosition: position,
		timeZone,
		interval,
		opensLocal,
		atLocal: timing.at,
		dueLocal: timing.by,
		expiresLocal: timing.expires,
	} satisfies TaskScheduleTemplate;
};

const occurrenceHistoryInclude = {
	_count: { select: { logs: true } },
	logs: { where: qualifyingOccurrenceLogWhere, select: { id: true }, take: 1 },
} as const;

const timingDetailsInclude = {
	reminder: true,
	household: { select: { timeZone: true } },
	...occurrenceHistoryInclude,
	schedule: { include: scheduleInclude },
	occurrenceSchedule: { include: scheduleInclude },
} as const;

type Actor = { userId: string; canManage: boolean };

const getTimingContext = async (
	db: Pick<TransactionClient, "assignedTask">,
	householdId: string,
	id: string,
	actor: Actor,
) => {
	const task = await db.assignedTask.findFirst({
		where: { id, householdId, archivedAt: null, preset: { archivedAt: null } },
		include: timingDetailsInclude,
	});
	if (!task) throw new TRPCError({ code: "NOT_FOUND", message: "Task not found" });
	const canEditTiming = actor.canManage || canEditOwnTaskTiming(task, actor.userId);
	if (!canEditTiming && task.assignedToId !== actor.userId) {
		throw new TRPCError({ code: "FORBIDDEN", message: "You cannot change this task's details" });
	}
	return {
		task,
		schedule: task.schedule ?? task.occurrenceSchedule,
		timeZone: task.household.timeZone,
		actor,
		canEditTiming,
	};
};

type TimingContext = Awaited<ReturnType<typeof getTimingContext>>;
type TimingScope = "occurrence" | "series" | "flexible";

const canReassignOccurrence = (
	task: Pick<TimingContext["task"], "occurrenceScheduleId" | "status" | "skippedAt" | "expiresAt" | "logs">,
	now: Date,
) =>
	Boolean(
		task.occurrenceScheduleId &&
			task.status === "ACTIVE" &&
			!task.skippedAt &&
			task.expiresAt &&
			task.expiresAt > now &&
			!task.logs.length,
	);

const getNextSeriesPosition = <Version extends TaskScheduleTemplate>(versions: Version[], now: Date) => {
	for (const [index, version] of versions.entries()) {
		const position = Math.max(version.firstPosition, getTaskSchedulePosition(version, now) + 1);
		if (position < (versions[index + 1]?.firstPosition ?? Infinity)) return { version, position };
	}
	throw timingError("TASK_TIMING_NO_UPCOMING", "There is no upcoming occurrence to edit.");
};

const getEditableOccurrence = async (
	db: Pick<TransactionClient, "assignedTask">,
	context: TimingContext,
	now: Date,
) => {
	if (context.task.occurrenceScheduleId || !context.schedule) return context.task;
	return db.assignedTask.findFirst({
		where: {
			...liveOccurrenceWhere(now),
			occurrenceScheduleId: context.schedule.id,
		},
		orderBy: [{ availableAt: "asc" }, { schedulePosition: "asc" }],
		include: { reminder: true, ...occurrenceHistoryInclude },
	});
};

const getLocalInputs = (task: AssignedTask, timeZone: string): TaskTimingInput => {
	const local = (value: Date | null) => (value ? toTaskLocal(value, timeZone) : null);
	return {
		show: local(task.availableAt),
		at: local(task.intendedAt),
		by: local(task.dueAt),
		expires: task.hasExplicitExpiry ? local(task.expiresAt) : null,
	};
};

const getOccurrenceTiming = ({ availableAt, intendedAt, dueAt, expiresAt, hasExplicitExpiry }: AssignedTask) => ({
	availableAt,
	intendedAt,
	dueAt,
	expiresAt,
	hasExplicitExpiry,
});

const sameLocalTiming = (left: TaskTimingInput, right: TaskTimingInput) =>
	(["show", "at", "by", "expires"] as const).every((field) => left[field] === right[field]);

const sameOccurrenceTiming = (task: AssignedTask, timing: ResolvedTaskTiming) =>
	task.hasExplicitExpiry === timing.hasExplicitExpiry &&
	(["availableAt", "intendedAt", "dueAt", "expiresAt"] as const).every(
		(field) => task[field]?.getTime() === timing[field]?.getTime(),
	);

type PreviewVersion = TaskScheduleTemplate & Pick<TaskScheduleVersion, "rotation">;

const getSeriesPreview = async (
	db: Pick<TransactionClient, "assignedTask">,
	schedule: Schedule | null,
	now: Date,
	{
		members,
		defaultAssigneeId,
		template = null,
		rotationChanged = false,
		defaultChanged = false,
		fromPosition,
		openPosition,
	}: {
		members: AssignmentMembers;
		defaultAssigneeId: string | null;
		template?: PreviewVersion | null;
		rotationChanged?: boolean;
		defaultChanged?: boolean;
		fromPosition?: number;
		// A position that starts already open, such as a one-off converted to start now.
		openPosition?: number;
	},
) => {
	const current = schedule?.versions ?? [];
	const versions = template
		? [...current.filter((version) => version.firstPosition < template.firstPosition), template]
		: current;
	const next = getNextSeriesPosition(versions, now);
	const rows = schedule
		? await db.assignedTask.findMany({
				where: {
					occurrenceScheduleId: schedule.id,
					OR: [{ schedulePosition: { gte: next.position } }, { availableAt: { gt: now } }],
				},
				include: {
					reminder: true,
					_count: { select: { logs: true } },
					logs: {
						where: { revertedAt: null, status: { in: ["PENDING", "APPROVED"] } },
						select: { createdAt: true, performedAt: true },
						take: 1,
					},
				},
			})
		: [];
	const resolveAssignee = (version: PreviewVersion, position: number, row?: (typeof rows)[number]) => {
		const override = row ? readOccurrenceAssigneeOverride(row) : null;
		const changesFrom = template?.firstPosition ?? fromPosition;
		const usesNewDefault = (rotationChanged || defaultChanged) && changesFrom !== undefined && position >= changesFrom;
		return resolveTaskOccurrenceAssignee({
			position,
			version,
			override,
			members,
			defaultAssigneeId: row && !override && !usesNewDefault ? row.assignedToId : defaultAssigneeId,
		});
	};
	const kept = new Set<number>();
	const replaced = new Map<number, (typeof rows)[number]>();
	const candidates: (ResolvedTaskTiming & {
		position: number;
		timeZone: string;
		availableAt: Date;
		assignedToId: string | null;
		reminderOverride: TaskReminder | null;
	})[] = [];
	const addCandidate = (
		timing: ResolvedTaskTiming,
		position: number,
		timeZone: string,
		assignedToId: string | null,
		reminderOverride: TaskReminder | null,
	) => {
		const { availableAt, expiresAt } = timing;
		const allowOpen = position === openPosition && Boolean(expiresAt && expiresAt > now);
		if (!availableAt || (availableAt <= now && !allowOpen) || !expiresAt || expiresAt <= availableAt) return false;
		candidates.push({ ...timing, availableAt, position, timeZone, assignedToId, reminderOverride });
		return true;
	};
	for (const row of rows) {
		const position = row.schedulePosition;
		if (position == null) continue;
		if (
			template &&
			position >= template.firstPosition &&
			row.status === "ACTIVE" &&
			!row.archivedAt &&
			!row.skippedAt &&
			!row.occurrenceOverridden &&
			!row._count.logs
		) {
			replaced.set(position, row);
			continue;
		}
		kept.add(position);
		const version = getVersion(versions, position);
		if (
			version &&
			row.availableAt &&
			getAssignedTaskEligibility({ task: row, logs: row.logs, now: row.availableAt, timeZone: version.timeZone })
				.isActive
		) {
			addCandidate(
				getOccurrenceTiming(row),
				position,
				version.timeZone,
				resolveAssignee(version, position, row),
				row.reminder,
			);
		}
	}
	// Preview unseen positions and proposed edits without materializing or modifying any rows.
	for (const [index, version] of versions.entries()) {
		const end = versions[index + 1]?.firstPosition ?? Infinity;
		const upcoming = Math.max(version.firstPosition, getTaskSchedulePosition(version, now) + 1);
		const start =
			openPosition !== undefined && openPosition >= version.firstPosition && openPosition < upcoming
				? openPosition
				: upcoming;
		let remaining = 2;
		for (let position = start; position < end && remaining > 0; position++) {
			if (
				!kept.has(position) &&
				addCandidate(
					getSeriesTiming(versions, version, position),
					position,
					version.timeZone,
					resolveAssignee(version, position, replaced.get(position)),
					replaced.get(position)?.reminder ?? null,
				)
			) {
				remaining--;
			}
		}
	}
	candidates.sort(
		(left, right) => left.availableAt.getTime() - right.availableAt.getTime() || left.position - right.position,
	);
	return { timing: candidates[0] ?? null, following: candidates[1] ?? null };
};

const getSeriesReminder = (schedule: Schedule | null) => {
	const reminder = schedule?.source.reminder;
	return reminder?.mode === "DEADLINE" || reminder?.mode === "OFF" ? reminder : null;
};

const withOccurrenceReminder = (
	candidate: Awaited<ReturnType<typeof getSeriesPreview>>["timing"] | null,
	rule: TaskReminder | Omit<TaskReminder, "taskId"> | null,
	now: Date,
	members: TimingMembers,
) => {
	if (!candidate) return null;
	const { reminderOverride, assignedToId, ...timing } = candidate;
	return {
		...timing,
		assignedToId,
		reminder: getReminderPreview(
			reminderOverride ?? rule,
			{ ...timing, assignedToId, isRecurring: false, cadenceIntervalMinutes: 1 },
			now,
			timing.timeZone,
			members,
		),
	};
};

export const readTaskTimingDetails = async ({
	householdId,
	id,
	actor,
}: {
	householdId: string;
	id: string;
	actor: Actor;
}) => {
	const now = new Date();
	await refreshHouseholdTaskOccurrences(householdId, now);
	const context = await getTimingContext(prisma, householdId, id, actor);
	const { task, schedule, timeZone } = context;
	const next = schedule ? getNextSeriesPosition(schedule.versions, now) : null;
	const [occurrence, members] = await Promise.all([
		getEditableOccurrence(prisma, context, now),
		getTimingMembers(prisma, householdId, actor),
	]);
	const predecessor =
		schedule && next ? await getSeriesPredecessor(prisma, schedule, next.position, now, members) : null;
	const rotation = next ? readTaskRotation(next.version) : null;
	const seriesReminder = getSeriesReminder(schedule);
	const candidates = schedule
		? await getSeriesPreview(prisma, schedule, now, { members, defaultAssigneeId: schedule.source.assignedToId })
		: null;
	const timing = withOccurrenceReminder(candidates?.timing ?? null, seriesReminder, now, members);
	const following = withOccurrenceReminder(candidates?.following ?? null, seriesReminder, now, members);
	const occurrenceZone =
		occurrence?.schedulePosition == null
			? timeZone
			: ((schedule && getVersion(schedule.versions, occurrence.schedulePosition)?.timeZone) ?? timeZone);
	return {
		timeZone,
		members: members.map(({ id, userId, user }) => ({ id, userId, user })),
		viewerUserId: actor.userId,
		canManage: actor.canManage,
		isFlexible: task.isRecurring && !schedule,
		seriesReminder: getReminderInput(seriesReminder, timeZone, false),
		cadenceIntervalMinutes: task.cadenceIntervalMinutes,
		isScheduled: Boolean(schedule),
		assignmentMembers: actor.canManage ? members.map(({ id, userId, user }) => ({ id, userId, user })) : [],
		defaultAssigneeId: (schedule?.source ?? task).assignedToId,
		canCreateSeries: actor.canManage && !schedule,
		cadenceEndsAt:
			task.isRecurring && !schedule
				? getAssignedTaskPeriodBounds(now, task.cadenceIntervalMinutes, timeZone).periodEnd
				: null,
		occurrence: occurrence
			? {
					id: occurrence.id,
					local: getLocalInputs(occurrence, occurrenceZone),
					timeZone: occurrenceZone,
					timing: {
						...getOccurrenceTiming(occurrence),
						reminder: getReminderPreview(
							occurrence.reminder ?? seriesReminder,
							occurrence,
							now,
							occurrenceZone,
							members,
						),
					},
					assignedToId: occurrence.assignedToId,
					reminderInput: getReminderInput(occurrence.reminder, occurrenceZone, Boolean(schedule)),
					canEdit:
						context.canEditTiming && !occurrence.skippedAt && !occurrence._count.logs && occurrence.status === "ACTIVE",
					canSetReminder:
						!occurrence.skippedAt &&
						occurrence.status === "ACTIVE" &&
						(actor.canManage || occurrence.assignedToId === actor.userId),
					assignment:
						occurrence.occurrenceScheduleId && actor.canManage
							? {
									assigneeId: occurrence.assignedToId,
									override: readOccurrenceAssigneeOverride(occurrence),
									canReassign: canReassignOccurrence(occurrence, now),
								}
							: null,
				}
			: null,
		series: next
			? {
					position: next.position,
					local: getTaskScheduleLocal(next.version, next.position),
					interval: next.version.interval,
					timeZone: next.version.timeZone,
					template: {
						opensLocal: next.version.opensLocal,
						atLocal: next.version.atLocal,
						dueLocal: next.version.dueLocal,
						expiresLocal: next.version.expiresLocal,
						anchorPosition: next.version.anchorPosition,
					},
					rotationMemberIds: rotation?.memberIds ?? null,
					rotationNextIndex: rotation ? getRotationIndex(rotation, next.position) : null,
					rotationReach: getRotationReach(rotation, members),
					predecessor,
					timing,
					following,
				}
			: null,
		following: (timing?.position === occurrence?.schedulePosition ? following : timing) ?? null,
	};
};
type TimingEdit = {
	scope: TimingScope;
	timing: TaskTimingInput;
	interval?: number;
	position?: number;
	reminder?: ReminderInput;
	rotationMemberIds?: string[] | null;
	occurrenceAssignee?: z.infer<typeof occurrenceAssigneeSchema> | null;
	defaultAssigneeMemberId?: string | null;
	startNow?: boolean;
};

const preserveSeriesAnchor = (template: TaskScheduleTemplate, version: TaskScheduleTemplate) => {
	const editedOpening = Temporal.PlainDateTime.from(template.opensLocal);
	const anchor = Temporal.PlainDateTime.from(version.opensLocal).withPlainTime(editedOpening.toPlainTime());
	const shift = (value: string | null) =>
		value ? anchor.add(editedOpening.until(value)).toString({ smallestUnit: "minute" }) : null;
	return {
		...template,
		anchorPosition: version.anchorPosition,
		opensLocal: anchor.toString({ smallestUnit: "minute" }),
		atLocal: shift(template.atLocal),
		dueLocal: shift(template.dueLocal),
		expiresLocal: shift(template.expiresLocal),
	};
};

const planTimingEdit = (context: TimingContext, edit: TimingEdit, now: Date) => {
	const { task, schedule, timeZone, actor } = context;
	if (edit.scope === "flexible") {
		if (!task.isRecurring || schedule || task.status !== "ACTIVE")
			throw timingError("TASK_TIMING_UNAVAILABLE", "This task has no flexible cycle.");
		return { scope: edit.scope, timing: getOccurrenceTiming(task), timeZone };
	}
	if (edit.scope === "occurrence") {
		if (task.schedule || task.isRecurring || task.skippedAt || task.status !== "ACTIVE") {
			throw timingError("TASK_TIMING_LOCKED", "This task cannot be rescheduled.");
		}
		const position = task.schedulePosition ?? 0;
		const version = schedule && getVersion(schedule.versions, position);
		const zone = version?.timeZone ?? timeZone;
		const unchangedTiming = sameLocalTiming(edit.timing, getLocalInputs(task, zone));
		const changesDetailsOnly =
			unchangedTiming &&
			(edit.reminder !== undefined ||
				edit.occurrenceAssignee !== undefined ||
				edit.defaultAssigneeMemberId !== undefined);
		if ((!context.canEditTiming || task._count.logs) && !changesDetailsOnly) {
			throw timingError("TASK_TIMING_LOCKED", "This task cannot be rescheduled.");
		}
		if (unchangedTiming) {
			return { scope: edit.scope, timing: getOccurrenceTiming(task), timeZone: zone };
		}
		if (!schedule) {
			const timing = resolveTaskTiming(edit.timing, timeZone);
			assertTimingOrder(timing);
			return { scope: edit.scope, timing, timeZone };
		}
		if (!version) throw timingError("TASK_TIMING_UNAVAILABLE", "This occurrence has no schedule.");
		const opens = getDefaultScheduleOpening(edit.timing);
		if (!opens) throw timingError("TASK_TIMING_NEEDS_TIME", "Add a time for this occurrence.");
		const timing = resolveTaskTiming({ ...edit.timing, show: opens }, version.timeZone);
		assertTimingOrder(timing);
		if (!timing.expiresAt) {
			const keepsOpening = timing.availableAt?.getTime() === task.availableAt?.getTime();
			timing.expiresAt = keepsOpening && !task.hasExplicitExpiry ? task.expiresAt : null;
			if (!timing.expiresAt && timing.availableAt?.getTime() === getTaskScheduleOpening(version, position).getTime()) {
				const followingVersion = getVersion(schedule.versions, position + 1) ?? version;
				// Match lazy generation, which never closes a turn before its deadline.
				timing.expiresAt = getDefaultOccurrenceCutoff(getTaskScheduleOpening(followingVersion, position + 1), timing);
			}
			if (!timing.expiresAt) {
				const local = Temporal.PlainDateTime.from(opens);
				const original = getTaskScheduleLocal(version, position).show;
				const following = getTaskScheduleLocal(version, position + 1).show;
				timing.expiresAt = resolveTaskLocal(
					local.add(Temporal.PlainDateTime.from(original).until(following)),
					version.timeZone,
				);
			}
			// The order was valid before this derived cutoff, so only the cutoff can fail it now.
			if (!isValidTaskTiming(timing)) {
				throw timingError(
					"TASK_TIMING_PAST_CUTOFF",
					"This occurrence closes before that time. Set Expires at to keep it open longer.",
				);
			}
		}
		return { scope: edit.scope, timing, timeZone: version.timeZone };
	}

	if (!actor.canManage) throw new TRPCError({ code: "FORBIDDEN", message: "Only approvers can manage a series" });
	const interval = edit.interval;
	if (!interval || !TASK_SCHEDULE_INTERVALS.some((supported) => interval === supported)) {
		throw timingError("TASK_TIMING_INTERVAL_REQUIRED", "Choose a repeat interval.");
	}
	if (!schedule && task.status !== "ACTIVE")
		throw timingError("TASK_TIMING_UNAVAILABLE", "This task cannot be scheduled.");
	// Only an unscheduled, unfinished one-off can hand its place on To do straight to the first turn.
	if (edit.startNow && (schedule || task.isRecurring || task.logs.length)) {
		throw timingError("TASK_TIMING_UNAVAILABLE", "Only an unscheduled one-off can start its repeat now.");
	}
	const next = schedule ? getNextSeriesPosition(schedule.versions, now) : null;
	if (next && edit.position !== next.position)
		throw timingError("TASK_TIMING_SERIES_CHANGED", "The next occurrence changed. Reopen task details.");
	const position = next?.position ?? 0;
	const zone = next?.version.timeZone ?? timeZone;
	const opening = getDefaultScheduleOpening(edit.timing);
	const canonical = next && getTaskScheduleLocal(next.version, position);
	if (
		next &&
		canonical &&
		interval === next.version.interval &&
		sameLocalTiming({ ...edit.timing, show: opening }, canonical)
	) {
		return { scope: edit.scope, template: null, timeZone: zone, startsNow: false };
	}
	let template = buildTemplate(edit.timing, interval, position, zone);
	const requested = resolveTaskTiming({ ...edit.timing, show: template.opensLocal }, zone);
	assertTimingOrder(requested);
	// The date shown in the editor can be a clamped month-end. Keep the original day and field offsets.
	if (
		next &&
		canonical &&
		interval === next.version.interval &&
		template.opensLocal.slice(0, 10) === canonical.show.slice(0, 10)
	) {
		template = preserveSeriesAnchor(template, next.version);
	}

	const cutoff =
		!schedule && task.isRecurring
			? getAssignedTaskPeriodBounds(now, task.cadenceIntervalMinutes, timeZone).periodEnd
			: now;
	// An open position 0 must still be ahead of its deadline (or planned time). A future one starts at 0 anyway.
	const first = edit.startNow ? getTaskScheduleTiming(template, 0) : null;
	const startsNow = Boolean(first?.availableAt && first.availableAt <= now);
	if (first && startsNow) {
		const deadline = first.dueAt ?? first.intendedAt;
		if (!deadline || deadline <= now) {
			throw timingError("TASK_TIMING_UNAVAILABLE", "The first occurrence is not open now.");
		}
	} else if (!next && requested.availableAt && requested.availableAt < cutoff) {
		const candidate = getTaskSchedulePosition(template, cutoff);
		const opening = getTaskScheduleTiming(template, candidate).availableAt;
		template.firstPosition = opening?.getTime() === cutoff.getTime() ? candidate : candidate + 1;
	}
	const timing = getTaskScheduleTiming(template, template.firstPosition);
	assertTimingOrder(timing);
	if (next && timing.availableAt && timing.availableAt < now)
		throw timingError("TASK_TIMING_PAST", "Choose a future time for the series.");
	return { scope: edit.scope, template, timeZone: zone, startsNow };
};

type TimingRequest = { householdId: string; id: string; actor: Actor; edit: TimingEdit };

// Task details can echo the current assignee; treat that as no change before any permission or rotation checks.
const withoutUnchangedDefault = ({ task, schedule }: TimingContext, edit: TimingEdit, members: AssignmentMembers) => {
	const memberId = edit.defaultAssigneeMemberId;
	if (memberId === undefined) return edit;
	const userId = memberId === null ? null : members.find((member) => member.id === memberId)?.userId;
	return userId !== undefined && userId === (schedule?.source ?? task).assignedToId
		? { ...edit, defaultAssigneeMemberId: undefined }
		: edit;
};

// A fixed assignee chosen in task details. Calendar occurrences use their own reassignment instead.
const resolveDefaultAssignee = ({ task, actor }: TimingContext, edit: TimingEdit, members: AssignmentMembers) => {
	const memberId = edit.defaultAssigneeMemberId;
	if (memberId === undefined) return undefined;
	if (!actor.canManage) {
		throw new TRPCError({ code: "FORBIDDEN", message: "Only approvers can change who does a task." });
	}
	if (edit.scope === "occurrence" && task.occurrenceScheduleId) {
		throw timingError("TASK_TIMING_UNAVAILABLE", "Reassign this occurrence on its own.");
	}
	if (memberId === null) return null;
	assertTaskAssignmentMembers(members, [memberId]);
	return members.find((member) => member.id === memberId)?.userId ?? null;
};

const planSeriesAssignment = (
	{ actor, schedule, task }: TimingContext,
	template: TaskScheduleTemplate | null,
	memberIds: TimingEdit["rotationMemberIds"],
	defaultAssignedToId: string | null | undefined,
	members: AssignmentMembers,
	now: Date,
) => {
	const next = schedule ? getNextSeriesPosition(schedule.versions, now) : null;
	const originalRotation = next && readTaskRotation(next.version);
	const rotationChanged =
		memberIds !== undefined && !isSameRotation(memberIds, originalRotation ?? null, next?.position ?? 0);
	if (rotationChanged) {
		if (!members.some((member) => member.userId === actor.userId && member.role !== "DOER")) {
			throw new TRPCError({ code: "FORBIDDEN", message: "Only approvers can change scheduled assignments." });
		}
		if (memberIds) assertTaskAssignmentMembers(members, memberIds);
	}
	// The first listed member takes the next position, so an edited list continues from the next turn.
	const rotation =
		rotationChanged && memberIds !== undefined
			? memberIds && { memberIds, anchorPosition: next?.position ?? 0 }
			: originalRotation;
	if (defaultAssignedToId !== undefined && rotation) {
		throw timingError("TASK_TIMING_UNAVAILABLE", "Stop taking turns before choosing one person.");
	}
	const currentDefault = (schedule?.source ?? task).assignedToId;
	const defaultChanged = defaultAssignedToId !== undefined && defaultAssignedToId !== currentDefault;
	let proposed = template;
	if (!proposed && rotationChanged && next) {
		const { scheduleId: _, ...currentVersion } = next.version;
		proposed = { ...currentVersion, firstPosition: next.position };
	}
	return {
		members,
		rotation: rotation ?? null,
		rotationChanged,
		defaultChanged,
		defaultAssigneeId: defaultAssignedToId !== undefined ? defaultAssignedToId : currentDefault,
		// A Who-only change keeps the current versions and applies from the next position.
		fromPosition: proposed?.firstPosition ?? next?.position ?? 0,
		template: proposed ? { ...proposed, rotation } : null,
	};
};

const getTimingEditPreview = async (
	db: Pick<TransactionClient, "assignedTask" | "householdMember">,
	context: TimingContext,
	requested: TimingEdit,
	now: Date,
) => {
	const { task, schedule } = context;
	const members = await getTimingMembers(db, task.householdId, context.actor);
	const edit = withoutUnchangedDefault(context, requested, members);
	// An echoed assignee still counts as a details-only save, so it never locks an unchanged task.
	const plan = planTimingEdit(context, requested, now);
	const defaultAssignedToId = resolveDefaultAssignee(context, edit, members);
	const seriesReminder = getSeriesReminder(schedule);
	const reassignedToId = await resolveOccurrenceReassignment(db, context, edit.occurrenceAssignee, now);
	const series =
		plan.scope === "series"
			? planSeriesAssignment(context, plan.template, edit.rotationMemberIds, defaultAssignedToId, members, now)
			: null;
	const { timing, following } = series
		? await getSeriesPreview(db, schedule, now, {
				...series,
				openPosition: plan.scope === "series" && plan.startsNow ? 0 : undefined,
			})
		: { timing: null, following: null };
	const assignee =
		plan.scope === "series"
			? (timing?.assignedToId ?? following?.assignedToId ?? null)
			: reassignedToId !== undefined
				? reassignedToId
				: defaultAssignedToId !== undefined
					? defaultAssignedToId
					: task.assignedToId;
	const { effective, write } = resolveReminderInput({
		input: edit.reminder,
		existing: plan.scope === "series" ? seriesReminder : task.reminder,
		inherited: task.occurrenceScheduleId && plan.scope === "occurrence" ? seriesReminder : null,
		timeZone: plan.timeZone,
		scope: plan.scope,
		members,
		assignedToId: assignee,
		canInherit: Boolean(task.occurrenceScheduleId) && plan.scope === "occurrence",
	});
	const result =
		plan.scope === "series"
			? {
					timing: withOccurrenceReminder(timing, effective, now, members),
					following: withOccurrenceReminder(following, effective, now, members),
				}
			: {
					timing: {
						...plan.timing,
						reminder: getReminderPreview(
							effective,
							{ ...task, ...plan.timing, assignedToId: assignee },
							now,
							plan.timeZone,
							members,
						),
					},
					following: null,
				};
	if (edit.reminder?.mode === "DEADLINE" && !(result.timing?.dueAt || result.following?.dueAt)) {
		throw timingError("TASK_TIMING_REMINDER_NEEDS_DEADLINE", "Add a deadline before setting a reminder before it.");
	}
	const next = series && schedule ? getNextSeriesPosition(schedule.versions, now) : null;
	const seriesResult =
		series && next && schedule
			? {
					position: next.position,
					predecessor: await getSeriesPredecessor(
						db,
						schedule,
						next.position,
						now,
						members,
						plan.scope === "series" && plan.template
							? getTaskScheduleOpening(plan.template, plan.template.firstPosition)
							: null,
					),
					rotationReach: getRotationReach(series.rotation, members),
				}
			: series
				? { position: null, predecessor: null, rotationReach: getRotationReach(series.rotation, members) }
				: null;
	return {
		plan,
		result: {
			scope: plan.scope,
			timeZone: plan.timeZone,
			...result,
			// The assignee these previews use, and the task's fixed default after the change.
			assignedToId: assignee,
			defaultAssigneeId: series
				? series.defaultAssigneeId
				: schedule
					? schedule.source.assignedToId
					: defaultAssignedToId !== undefined
						? defaultAssignedToId
						: task.assignedToId,
			series: seriesResult,
		},
		write,
		reassignedToId,
		defaultAssignedToId,
		series,
	};
};

const resolveOccurrenceReassignment = async (
	db: Pick<TransactionClient, "householdMember">,
	{ task, schedule, actor }: TimingContext,
	override: TimingEdit["occurrenceAssignee"],
	now: Date,
) => {
	if (override === undefined) return undefined;
	if (!actor.canManage) {
		throw new TRPCError({ code: "FORBIDDEN", message: "Only approvers can reassign an occurrence." });
	}
	const position = task.schedulePosition;
	const version = schedule && position != null ? getVersion(schedule.versions, position) : null;
	if (!schedule || !version || position == null || !canReassignOccurrence(task, now)) {
		throw timingError("TASK_TIMING_NOT_REASSIGNABLE", "This occurrence cannot be reassigned.");
	}
	const members = await getApproverAssignmentMembers(db, task.householdId, actor.userId);
	if (override?.memberId) assertTaskAssignmentMembers(members, [override.memberId]);
	return resolveTaskOccurrenceAssignee({
		position,
		version,
		override,
		members,
		defaultAssigneeId: schedule.source.assignedToId,
	});
};

export const previewTaskTiming = async ({ householdId, id, actor, edit }: TimingRequest) => {
	const now = new Date();
	const context = await getTimingContext(prisma, householdId, id, actor);
	return (await getTimingEditPreview(prisma, context, edit, now)).result;
};

export const saveTaskTiming = async ({ householdId, id, actor, edit }: TimingRequest) =>
	prisma.$transaction(async (tx) => {
		await lockAssignedTask(tx, id, householdId);
		const now = new Date();
		const context = await getTimingContext(tx, householdId, id, actor);
		const { task, schedule, timeZone } = context;
		const { plan, result, write, reassignedToId, defaultAssignedToId, series } = await getTimingEditPreview(
			tx,
			context,
			edit,
			now,
		);
		const reminderTaskId = plan.scope === "series" && schedule ? schedule.source.id : task.id;
		// One-off and flexible tasks follow Manage's assignee rules.
		const reassignsTask =
			plan.scope !== "series" && defaultAssignedToId !== undefined && defaultAssignedToId !== task.assignedToId;
		// Snapshot earlier logs' assignee so Done keeps the person who did them.
		if (reassignsTask) await updateTaskOccurrenceAssignee(tx, task, defaultAssignedToId);
		if (plan.scope === "flexible") {
			await writeTaskReminder(tx, reminderTaskId, write);
			return result;
		}
		if (plan.scope === "occurrence") {
			const changesTiming = !sameOccurrenceTiming(task, plan.timing);
			const reassignment = edit.occurrenceAssignee;
			if (reassignedToId !== undefined && reassignedToId !== task.assignedToId) {
				await updateTaskOccurrenceAssignee(tx, task, reassignedToId);
			}
			if (changesTiming || reassignment !== undefined) {
				await tx.assignedTask.update({
					where: { id },
					data: {
						...(changesTiming && { ...plan.timing, occurrenceOverridden: Boolean(schedule) }),
						...(reassignment !== undefined && { occurrenceAssigneeOverride: reassignment ?? Prisma.DbNull }),
					},
				});
			}
			await writeTaskReminder(tx, reminderTaskId, write);
			return result;
		}
		await writeTaskReminder(tx, reminderTaskId, write);
		if (!series) return result;
		const { template, rotationChanged, defaultChanged, defaultAssigneeId, members } = series;
		if (!template) {
			// A Who-only change keeps the versions: update the source default and the turns from the next position.
			if (schedule && defaultChanged) {
				const source = await updateTaskOccurrenceAssignee(tx, schedule.source, defaultAssigneeId);
				await refreshScheduleAssignees(tx, { ...schedule, source }, now, members, series.fromPosition);
				await materializeHouseholdTaskOccurrences(tx, { householdId, presetId: task.presetId, at: now });
			}
			return withSavedPredecessor(tx, schedule, result, now, members);
		}
		const { rotation, ...timingFields } = template;
		const versionData = { ...timingFields, rotation: rotation ?? Prisma.DbNull };

		if (!schedule) {
			const cadenceEndsAt = task.isRecurring
				? getAssignedTaskPeriodBounds(now, task.cadenceIntervalMinutes, timeZone).periodEnd
				: now;
			if (defaultChanged) await updateTaskOccurrenceAssignee(tx, task, defaultAssigneeId);
			await tx.assignedTask.update({ where: { id }, data: { cadenceEndsAt } });
			await tx.taskSchedule.create({
				data: { sourceId: id, versions: { create: versionData } },
			});
		} else {
			await tx.taskScheduleVersion.deleteMany({
				where: { scheduleId: schedule.id, firstPosition: { gt: template.firstPosition } },
			});
			const version = await tx.taskScheduleVersion.upsert({
				where: { scheduleId_firstPosition: { scheduleId: schedule.id, firstPosition: template.firstPosition } },
				create: { ...versionData, scheduleId: schedule.id },
				update: versionData,
			});
			// Choosing fixed renders Open when the old default has left. Persist that choice on the source too.
			const source = defaultChanged
				? await updateTaskOccurrenceAssignee(tx, schedule.source, defaultAssigneeId)
				: rotationChanged &&
						!rotation &&
						schedule.source.assignedToId &&
						!members.some((member) => member.userId === schedule.source.assignedToId)
					? await updateTaskOccurrenceAssignee(tx, schedule.source, null)
					: schedule.source;
			const revisedSchedule = {
				...schedule,
				source,
				versions: [...schedule.versions.filter((existing) => existing.firstPosition < version.firstPosition), version],
			};
			if (plan.template) {
				await reviseScheduleTiming(tx, revisedSchedule, version, now);
			}
			if (rotationChanged || defaultChanged) {
				await refreshScheduleAssignees(tx, revisedSchedule, now, members, version.firstPosition);
			}
		}
		await materializeHouseholdTaskOccurrences(tx, { householdId, presetId: task.presetId, at: now });
		return withSavedPredecessor(tx, schedule, result, now, members);
	});

type TimingPreviewResult = Awaited<ReturnType<typeof getTimingEditPreview>>["result"];

// A save reports the predecessor as written, keeping the cutoff this edit set.
const withSavedPredecessor = async (
	tx: TransactionClient,
	schedule: Schedule | null,
	result: TimingPreviewResult,
	now: Date,
	members: AssignmentMembers,
) => {
	if (!schedule || result.series?.position == null) return result;
	const saved = await getSeriesPredecessor(tx, schedule, result.series.position, now, members);
	const revisedExpiresAt = result.series.predecessor?.revisedExpiresAt ?? null;
	return { ...result, series: { ...result.series, predecessor: saved && { ...saved, revisedExpiresAt } } };
};

const reviseScheduleTiming = async (
	tx: TransactionClient,
	revisedSchedule: Schedule,
	version: TaskScheduleVersion,
	now: Date,
) => {
	const nextOpening = getTaskScheduleOpening(version, version.firstPosition);
	// An open predecessor's default cutoff follows the next canonical opening, but never before its deadline.
	const predecessors = await tx.assignedTask.findMany({
		where: {
			...replaceableOccurrenceWhere,
			occurrenceScheduleId: revisedSchedule.id,
			schedulePosition: version.firstPosition - 1,
			hasExplicitExpiry: false,
			availableAt: { lte: now },
			expiresAt: { gt: now },
		},
		select: { id: true, dueAt: true, intendedAt: true },
	});
	for (const predecessor of predecessors) {
		await tx.assignedTask.update({
			where: { id: predecessor.id },
			data: { expiresAt: getDefaultOccurrenceCutoff(nextOpening, predecessor) },
		});
	}
	const untouched = await tx.assignedTask.findMany({
		where: {
			occurrenceScheduleId: revisedSchedule.id,
			...replaceableOccurrenceWhere,
			schedulePosition: { gte: version.firstPosition },
		},
		select: { id: true, schedulePosition: true },
	});
	for (const row of untouched) {
		if (row.schedulePosition == null) continue;
		await tx.assignedTask.update({
			where: { id: row.id },
			data: occurrenceData(revisedSchedule, version, row.schedulePosition),
		});
	}
};

export const skipTaskOccurrence = async ({ householdId, id, actor }: Omit<TimingRequest, "edit">) =>
	prisma.$transaction(async (tx) => {
		await lockAssignedTask(tx, id, householdId);
		const { task } = await getTimingContext(tx, householdId, id, actor);
		if (!task.occurrenceScheduleId || task.skippedAt || task._count.logs) {
			throw timingError("TASK_TIMING_NOT_SKIPPABLE", "This occurrence cannot be skipped.");
		}
		await tx.assignedTask.update({ where: { id }, data: { skippedAt: new Date() } });
		return { ok: true };
	});
