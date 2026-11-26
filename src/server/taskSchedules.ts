import "server-only";

import { Temporal } from "@js-temporal/polyfill";
import type { AssignedTask, TaskScheduleVersion } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { getAssignedTaskEligibility, getAssignedTaskPeriodBounds } from "@/lib/assignedTasks";
import { prisma } from "@/lib/prisma";
import {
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

type TransactionClient = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
type Schedule = {
	id: string;
	source: AssignedTask;
	versions: TaskScheduleVersion[];
};

const scheduleInclude = { source: true, versions: { orderBy: { firstPosition: "asc" } } } as const;

const scheduleWhere = (householdId: string, presetId?: string) => ({
	source: { householdId, presetId, archivedAt: null, preset: { archivedAt: null } },
});

const getVersion = <Version extends TaskScheduleTemplate>(versions: Version[], position: number) =>
	versions.findLast((version) => version.firstPosition <= position);

const getSeriesTiming = (versions: TaskScheduleTemplate[], version: TaskScheduleTemplate, position: number) =>
	getTaskScheduleTiming(version, position, getVersion(versions, position + 1));

const occurrenceData = (schedule: Schedule, version: TaskScheduleVersion, position: number) => ({
	...getSeriesTiming(schedule.versions, version, position),
	assignedToId: schedule.source.assignedToId,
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

export const materializeTaskOccurrence = async (tx: TransactionClient, schedule: Schedule, position: number) => {
	const version = getVersion(schedule.versions, position);
	if (!version || schedule.source.archivedAt) return null;
	const key = { occurrenceScheduleId: schedule.id, schedulePosition: position };
	const existing = await tx.assignedTask.findUnique({ where: { occurrenceScheduleId_schedulePosition: key } });
	if (existing) return existing;
	return tx.assignedTask.create({
		data: {
			...key,
			...occurrenceData(schedule, version, position),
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
	{ householdId, at, presetId }: { householdId: string; at: Date; presetId?: string },
) => {
	const schedules = await tx.taskSchedule.findMany({
		where: scheduleWhere(householdId, presetId),
		include: scheduleInclude,
	});
	for (const schedule of schedules) {
		for (const [index, version] of schedule.versions.entries()) {
			const estimate = getTaskSchedulePosition(version, at);
			const end = schedule.versions[index + 1]?.firstPosition ?? Infinity;
			const position = Math.min(estimate, end - 1);
			// A later version can extend the outgoing version's last window past its usual opening.
			if (
				position >= version.firstPosition &&
				(estimate < end || getSeriesTiming(schedule.versions, version, position).expiresAt > at)
			) {
				await materializeTaskOccurrence(tx, schedule, position);
			}
			// Keep upcoming rows available for editing individual occurrences.
			let remaining = 2;
			for (
				let candidate = Math.max(version.firstPosition, estimate + 1);
				candidate < end && remaining > 0;
				candidate++
			) {
				const occurrence = await materializeTaskOccurrence(tx, schedule, candidate);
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

const badTiming = (message: string) => new TRPCError({ code: "BAD_REQUEST", message });

const assertTimingOrder = (timing: ReturnType<typeof resolveTaskTiming>) => {
	if (!isValidTaskTiming(timing)) throw badTiming("Check the order of the task times.");
};

const buildTemplate = (timing: TaskTimingInput, interval: number, position: number, timeZone: string) => {
	const opensLocal = getDefaultScheduleOpening(timing);
	if (!opensLocal) throw badTiming("Add a time to start the calendar schedule.");
	// Check wall-clock order even when multiple invalid local times resolve to the same first instant after a gap.
	assertTimingOrder(resolveTaskTiming({ ...timing, show: opensLocal }, "UTC"));
	const opens = Temporal.PlainDateTime.from(opensLocal);
	// Use the shortest normal interval so the opening and deadline offsets work in every month.
	const shortestDays = Math.min(
		interval / 1440,
		({ 43200: 28, 129600: 89, 525600: 365 } as Record<number, number>)[interval] ?? Infinity,
	);
	const end = opens.add({ days: shortestDays });
	for (const value of [timing.at, timing.by, timing.expires]) {
		if (value && Temporal.PlainDateTime.compare(value, end) > 0) {
			throw badTiming("Keep the task times within one repeat interval.");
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

const timingDetailsInclude = {
	household: { select: { timeZone: true } },
	_count: { select: { logs: true } },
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
	if (!actor.canManage && !canEditOwnTaskTiming(task, actor.userId)) {
		throw new TRPCError({ code: "FORBIDDEN", message: "You cannot change this task's timing" });
	}
	return { task, schedule: task.schedule ?? task.occurrenceSchedule, timeZone: task.household.timeZone, actor };
};

type TimingContext = Awaited<ReturnType<typeof getTimingContext>>;
type TimingScope = "occurrence" | "series";

const getNextSeriesPosition = (versions: TaskScheduleTemplate[], now: Date) => {
	for (const [index, version] of versions.entries()) {
		const position = Math.max(version.firstPosition, getTaskSchedulePosition(version, now) + 1);
		if (position < (versions[index + 1]?.firstPosition ?? Infinity)) return { version, position };
	}
	throw badTiming("There is no upcoming occurrence to edit.");
};

const getEditableOccurrence = async (
	db: Pick<TransactionClient, "assignedTask">,
	context: TimingContext,
	now: Date,
) => {
	if (context.task.occurrenceScheduleId || !context.schedule) return context.task;
	return db.assignedTask.findFirst({
		where: {
			occurrenceScheduleId: context.schedule.id,
			archivedAt: null,
			skippedAt: null,
			status: "ACTIVE",
			expiresAt: { gt: now },
			logs: { none: {} },
		},
		orderBy: [{ availableAt: "asc" }, { schedulePosition: "asc" }],
		include: { _count: { select: { logs: true } } },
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

const getSeriesPreview = async (
	db: Pick<TransactionClient, "assignedTask">,
	schedule: Schedule | null,
	now: Date,
	template: TaskScheduleTemplate | null = null,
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
					NOT: template
						? { ...replaceableOccurrenceWhere, schedulePosition: { gte: template.firstPosition } }
						: undefined,
				},
				include: {
					logs: {
						where: { revertedAt: null, status: { in: ["PENDING", "APPROVED"] } },
						select: { createdAt: true },
						take: 1,
					},
				},
			})
		: [];
	const kept = new Set<number>();
	const candidates: (ResolvedTaskTiming & { position: number; timeZone: string; availableAt: Date })[] = [];
	const addCandidate = (timing: ResolvedTaskTiming, position: number, timeZone: string) => {
		const { availableAt, expiresAt } = timing;
		if (!availableAt || availableAt <= now || !expiresAt || expiresAt <= availableAt) return false;
		candidates.push({ ...timing, availableAt, position, timeZone });
		return true;
	};
	for (const row of rows) {
		const position = row.schedulePosition;
		if (position == null) continue;
		kept.add(position);
		const version = getVersion(versions, position);
		if (
			version &&
			row.availableAt &&
			getAssignedTaskEligibility({ task: row, logs: row.logs, now: row.availableAt, timeZone: version.timeZone })
				.isActive
		) {
			addCandidate(getOccurrenceTiming(row), position, version.timeZone);
		}
	}
	// Preview unseen positions and proposed edits without materializing or modifying any rows.
	for (const [index, version] of versions.entries()) {
		const end = versions[index + 1]?.firstPosition ?? Infinity;
		const start = Math.max(version.firstPosition, getTaskSchedulePosition(version, now) + 1);
		let remaining = 2;
		for (let position = start; position < end && remaining > 0; position++) {
			if (
				!kept.has(position) &&
				addCandidate(getSeriesTiming(versions, version, position), position, version.timeZone)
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
	const occurrence = await getEditableOccurrence(prisma, context, now);
	const next = schedule ? getNextSeriesPosition(schedule.versions, now) : null;
	const preview = schedule ? await getSeriesPreview(prisma, schedule, now) : null;
	const occurrenceZone =
		occurrence?.schedulePosition == null
			? timeZone
			: ((schedule && getVersion(schedule.versions, occurrence.schedulePosition)?.timeZone) ?? timeZone);
	return {
		timeZone,
		cadenceIntervalMinutes: task.cadenceIntervalMinutes,
		isScheduled: Boolean(schedule),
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
					timing: getOccurrenceTiming(occurrence),
					canEdit: !occurrence.skippedAt && !occurrence._count.logs && occurrence.status === "ACTIVE",
				}
			: null,
		series:
			next && preview
				? {
						position: next.position,
						local: getTaskScheduleLocal(next.version, next.position),
						interval: next.version.interval,
						timeZone: next.version.timeZone,
						...preview,
					}
				: null,
		following:
			(preview?.timing?.position === occurrence?.schedulePosition ? preview?.following : preview?.timing) ?? null,
	};
};

type TimingEdit = {
	scope: TimingScope;
	timing: TaskTimingInput;
	interval?: number;
	position?: number;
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
	if (edit.scope === "occurrence") {
		if (task.schedule || task.isRecurring || task.skippedAt || task.status !== "ACTIVE" || task._count.logs) {
			throw badTiming("This task cannot be rescheduled.");
		}
		const position = task.schedulePosition ?? 0;
		const version = schedule && getVersion(schedule.versions, position);
		const zone = version?.timeZone ?? timeZone;
		if (sameLocalTiming(edit.timing, getLocalInputs(task, zone))) {
			return { scope: edit.scope, timing: getOccurrenceTiming(task), timeZone: zone };
		}
		if (!schedule) {
			const timing = resolveTaskTiming(edit.timing, timeZone);
			assertTimingOrder(timing);
			return { scope: edit.scope, timing, timeZone };
		}
		if (!version) throw badTiming("This occurrence has no schedule.");
		const opens = getDefaultScheduleOpening(edit.timing);
		if (!opens) throw badTiming("Add a time for this occurrence.");
		const timing = resolveTaskTiming({ ...edit.timing, show: opens }, version.timeZone);
		assertTimingOrder(timing);
		if (!timing.expiresAt) {
			const keepsOpening = timing.availableAt?.getTime() === task.availableAt?.getTime();
			timing.expiresAt = keepsOpening && !task.hasExplicitExpiry ? task.expiresAt : null;
			if (!timing.expiresAt && timing.availableAt?.getTime() === getTaskScheduleOpening(version, position).getTime()) {
				const followingVersion = getVersion(schedule.versions, position + 1) ?? version;
				timing.expiresAt = getTaskScheduleOpening(followingVersion, position + 1);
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
			assertTimingOrder(timing);
		}
		return { scope: edit.scope, timing, timeZone: version.timeZone };
	}

	if (!actor.canManage) throw new TRPCError({ code: "FORBIDDEN", message: "Only approvers can manage a series" });
	const interval = edit.interval;
	if (!interval || !TASK_SCHEDULE_INTERVALS.some((supported) => interval === supported)) {
		throw badTiming("Choose a repeat interval.");
	}
	if (!schedule && task.status !== "ACTIVE") throw badTiming("This task cannot be scheduled.");
	const next = schedule ? getNextSeriesPosition(schedule.versions, now) : null;
	if (next && edit.position !== next.position) throw badTiming("The next occurrence changed. Reopen task details.");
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
		return { scope: edit.scope, template: null, timeZone: zone };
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
	if (!next && requested.availableAt && requested.availableAt < cutoff) {
		const candidate = getTaskSchedulePosition(template, cutoff);
		const opening = getTaskScheduleTiming(template, candidate).availableAt;
		template.firstPosition = opening?.getTime() === cutoff.getTime() ? candidate : candidate + 1;
	}
	const timing = getTaskScheduleTiming(template, template.firstPosition);
	assertTimingOrder(timing);
	if (next && timing.availableAt && timing.availableAt < now) throw badTiming("Choose a future time for the series.");
	return { scope: edit.scope, template, timeZone: zone };
};

type TimingRequest = { householdId: string; id: string; actor: Actor; edit: TimingEdit };

export const previewTaskTiming = async ({ householdId, id, actor, edit }: TimingRequest) => {
	const now = new Date();
	const context = await getTimingContext(prisma, householdId, id, actor);
	const plan = planTimingEdit(context, edit, now);
	if (plan.scope === "occurrence") return { ...plan, template: null, following: null };
	return { ...plan, ...(await getSeriesPreview(prisma, context.schedule, now, plan.template)) };
};

export const saveTaskTiming = async ({ householdId, id, actor, edit }: TimingRequest) =>
	prisma.$transaction(async (tx) => {
		await lockAssignedTask(tx, id, householdId);
		const now = new Date();
		const context = await getTimingContext(tx, householdId, id, actor);
		const { task, schedule, timeZone } = context;
		const plan = planTimingEdit(context, edit, now);
		if (plan.scope === "occurrence") {
			if (!sameOccurrenceTiming(task, plan.timing)) {
				await tx.assignedTask.update({
					where: { id },
					data: { ...plan.timing, occurrenceOverridden: Boolean(schedule) },
				});
			}
			return { ...plan, template: null, following: null };
		}
		const { template } = plan;
		const preview = await getSeriesPreview(tx, schedule, now, template);
		if (!template) return { ...plan, ...preview };

		if (!schedule) {
			const cadenceEndsAt = task.isRecurring
				? getAssignedTaskPeriodBounds(now, task.cadenceIntervalMinutes, timeZone).periodEnd
				: now;
			await tx.assignedTask.update({ where: { id }, data: { cadenceEndsAt } });
			await tx.taskSchedule.create({ data: { sourceId: id, versions: { create: template } } });
		} else {
			await tx.taskScheduleVersion.deleteMany({
				where: { scheduleId: schedule.id, firstPosition: { gt: template.firstPosition } },
			});
			const version = await tx.taskScheduleVersion.upsert({
				where: { scheduleId_firstPosition: { scheduleId: schedule.id, firstPosition: template.firstPosition } },
				create: { ...template, scheduleId: schedule.id },
				update: template,
			});
			const revisedSchedule = {
				...schedule,
				versions: [...schedule.versions.filter((existing) => existing.firstPosition < version.firstPosition), version],
			};
			const nextOpening = getTaskScheduleOpening(version, version.firstPosition);
			// An open predecessor's default cutoff follows the next canonical opening.
			await tx.assignedTask.updateMany({
				where: {
					...replaceableOccurrenceWhere,
					occurrenceScheduleId: schedule.id,
					schedulePosition: version.firstPosition - 1,
					hasExplicitExpiry: false,
					availableAt: { lte: now },
					expiresAt: { gt: now },
				},
				data: { expiresAt: nextOpening },
			});
			const untouched = await tx.assignedTask.findMany({
				where: {
					occurrenceScheduleId: schedule.id,
					...replaceableOccurrenceWhere,
					schedulePosition: { gte: template.firstPosition },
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
		}
		await materializeHouseholdTaskOccurrences(tx, { householdId, presetId: task.presetId, at: now });
		return { ...plan, ...preview };
	});

export const skipTaskOccurrence = async ({ householdId, id, actor }: Omit<TimingRequest, "edit">) =>
	prisma.$transaction(async (tx) => {
		await lockAssignedTask(tx, id, householdId);
		const { task } = await getTimingContext(tx, householdId, id, actor);
		if (!task.occurrenceScheduleId || task.skippedAt || task._count.logs) {
			throw badTiming("This occurrence cannot be skipped.");
		}
		await tx.assignedTask.update({ where: { id }, data: { skippedAt: new Date() } });
		return { ok: true };
	});
