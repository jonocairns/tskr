import "server-only";

import { Temporal } from "@js-temporal/polyfill";
import type { AssignedTask, TaskScheduleVersion } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { getAssignedTaskPeriodBounds } from "@/lib/assignedTasks";
import { prisma } from "@/lib/prisma";
import {
	getDefaultScheduleOpening,
	getTaskScheduleLocal,
	getTaskSchedulePosition,
	getTaskScheduleTiming,
	type TaskScheduleTemplate,
} from "@/lib/taskSchedule";
import {
	canEditOwnTaskTiming,
	isValidTaskTiming,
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

const getVersion = (schedule: Schedule, position: number) =>
	schedule.versions.findLast((version) => version.firstPosition <= position);

const occurrenceData = (schedule: Schedule, version: TaskScheduleVersion, position: number) => ({
	...getTaskScheduleTiming(version, position),
	assignedToId: schedule.source.assignedToId,
	cadenceIntervalMinutes: version.interval,
});

export const materializeTaskOccurrence = async (tx: TransactionClient, schedule: Schedule, position: number) => {
	const version = getVersion(schedule, position);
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
			const position = getTaskSchedulePosition(version, at);
			const end = schedule.versions[index + 1]?.firstPosition ?? Infinity;
			if (position >= version.firstPosition && position < end) {
				await materializeTaskOccurrence(tx, schedule, position);
			}
			// Keep two upcoming candidates for the details preview. An existing skip must not hide the following pickup.
			let remaining = 2;
			for (
				let candidate = Math.max(version.firstPosition, position + 1);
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

const getNextSeriesPosition = (schedule: Schedule, now: Date) => {
	for (const [index, version] of schedule.versions.entries()) {
		const position = Math.max(version.firstPosition, getTaskSchedulePosition(version, now) + 1);
		if (position < (schedule.versions[index + 1]?.firstPosition ?? Infinity)) return { version, position };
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
	const next = schedule ? getNextSeriesPosition(schedule, now) : null;
	const occurrenceZone =
		occurrence?.schedulePosition == null
			? timeZone
			: ((schedule && getVersion(schedule, occurrence.schedulePosition)?.timeZone) ?? timeZone);
	const following =
		schedule && occurrence?.schedulePosition != null
			? await prisma.assignedTask.findFirst({
					where: {
						occurrenceScheduleId: schedule.id,
						schedulePosition: { gt: occurrence.schedulePosition },
						archivedAt: null,
						skippedAt: null,
						status: "ACTIVE",
						expiresAt: { gt: now },
					},
					orderBy: { schedulePosition: "asc" },
				})
			: null;
	const seriesTiming = next ? getTaskScheduleLocal(next.version, next.position) : null;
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
					timing: {
						availableAt: occurrence.availableAt,
						intendedAt: occurrence.intendedAt,
						dueAt: occurrence.dueAt,
						expiresAt: occurrence.expiresAt,
					},
					canEdit: !occurrence.skippedAt && !occurrence._count.logs && occurrence.status === "ACTIVE",
				}
			: null,
		series:
			next && seriesTiming
				? {
						position: next.position,
						local: seriesTiming,
						interval: next.version.interval,
						timeZone: next.version.timeZone,
						timing: getTaskScheduleTiming(next.version, next.position),
					}
				: null,
		following: following
			? {
					availableAt: following.availableAt,
					intendedAt: following.intendedAt,
					dueAt: following.dueAt,
					expiresAt: following.expiresAt,
				}
			: null,
	};
};

type TimingEdit = {
	scope: TimingScope;
	timing: TaskTimingInput;
	interval?: number;
	position?: number;
};

const planTimingEdit = (context: TimingContext, edit: TimingEdit, now: Date) => {
	const { task, schedule, timeZone, actor } = context;
	if (edit.scope === "occurrence") {
		if (task.schedule || task.isRecurring || task.skippedAt || task.status !== "ACTIVE" || task._count.logs) {
			throw badTiming("This task cannot be rescheduled.");
		}
		if (!schedule) {
			const timing = resolveTaskTiming(edit.timing, timeZone);
			assertTimingOrder(timing);
			return { timing, following: null, template: null, timeZone };
		}
		const position = task.schedulePosition ?? 0;
		const version = getVersion(schedule, position);
		if (!version) throw badTiming("This occurrence has no schedule.");
		const opens = getDefaultScheduleOpening(edit.timing);
		if (!opens) throw badTiming("Add a time for this occurrence.");
		const timing = resolveTaskTiming({ ...edit.timing, show: opens }, version.timeZone);
		assertTimingOrder(timing);
		if (!timing.expiresAt) {
			const local = Temporal.PlainDateTime.from(opens);
			const original = getTaskScheduleLocal(version, position).show;
			const following = getTaskScheduleLocal(version, position + 1).show;
			timing.expiresAt = resolveTaskLocal(
				local.add(Temporal.PlainDateTime.from(original).until(following)),
				version.timeZone,
			);
			assertTimingOrder(timing);
		}
		return { timing, following: null, template: null, timeZone: version.timeZone };
	}

	if (!actor.canManage) throw new TRPCError({ code: "FORBIDDEN", message: "Only approvers can manage a series" });
	const interval = edit.interval;
	if (!interval || !TASK_SCHEDULE_INTERVALS.some((supported) => interval === supported)) {
		throw badTiming("Choose a repeat interval.");
	}
	if (!schedule && task.status !== "ACTIVE") throw badTiming("This task cannot be scheduled.");
	const next = schedule ? getNextSeriesPosition(schedule, now) : null;
	if (next && edit.position !== next.position) throw badTiming("The next occurrence changed. Reopen task details.");
	const position = next?.position ?? 0;
	const zone = next?.version.timeZone ?? timeZone;
	const template = buildTemplate(edit.timing, interval, position, zone);
	const requested = resolveTaskTiming({ ...edit.timing, show: template.opensLocal }, zone);
	assertTimingOrder(requested);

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
	return {
		template,
		timing,
		following: getTaskScheduleTiming(template, template.firstPosition + 1),
		timeZone: zone,
	};
};

type TimingRequest = { householdId: string; id: string; actor: Actor; edit: TimingEdit };

export const previewTaskTiming = async ({ householdId, id, actor, edit }: TimingRequest) =>
	planTimingEdit(await getTimingContext(prisma, householdId, id, actor), edit, new Date());

export const saveTaskTiming = async ({ householdId, id, actor, edit }: TimingRequest) =>
	prisma.$transaction(async (tx) => {
		await lockAssignedTask(tx, id, householdId);
		const now = new Date();
		const context = await getTimingContext(tx, householdId, id, actor);
		const { task, schedule, timeZone } = context;
		const plan = planTimingEdit(context, edit, now);
		const { template, timing } = plan;
		if (!template) {
			await tx.assignedTask.update({
				where: { id },
				data: { ...timing, occurrenceOverridden: Boolean(schedule) },
			});
			return plan;
		}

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
			// Keep earlier positions, one-occurrence overrides, skips and everything linked to recorded work.
			const untouched = await tx.assignedTask.findMany({
				where: {
					occurrenceScheduleId: schedule.id,
					schedulePosition: { gte: template.firstPosition },
					archivedAt: null,
					skippedAt: null,
					occurrenceOverridden: false,
					logs: { none: {} },
				},
				select: { id: true, schedulePosition: true },
			});
			for (const row of untouched) {
				if (row.schedulePosition == null) continue;
				await tx.assignedTask.update({
					where: { id: row.id },
					data: occurrenceData(schedule, version, row.schedulePosition),
				});
			}
		}
		await materializeHouseholdTaskOccurrences(tx, { householdId, presetId: task.presetId, at: now });
		return plan;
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
