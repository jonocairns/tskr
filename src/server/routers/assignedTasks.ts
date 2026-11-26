import "server-only";

import { Prisma } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { isAssignedTaskInWindow } from "@/lib/assignedTasks";
import {
	presetApprovalOverrideSchema,
	presetBucketSchema,
	presetIconKeySchema,
	presetLabelSchema,
} from "@/lib/presetInput";
import { createPresetWithOrdering } from "@/lib/presetTaskOrderManagement";
import { prisma } from "@/lib/prisma";
import { performedAtSchema } from "@/lib/taskPerformedAt";
import { reminderInputSchema } from "@/lib/taskReminders";
import { taskScheduleIntervalSchema, taskTimingSchema } from "@/lib/taskTiming";
import { DEFAULT_TIME_ZONE } from "@/lib/timeZones";
import {
	assertHouseholdAssignee,
	createOneOffFromSharedPreset,
	createPersonalOneOff,
	requireSharedTaskPreset,
} from "@/server/assignedTaskCreation";
import {
	ensureAssignedTaskCapacity,
	getAssignedTaskStatus,
	hasAssignedTaskCapacity,
	lockAssignedTask,
} from "@/server/assignedTaskState";
import {
	archiveCompletionRepeat,
	getCompletionRepeatAncestorIds,
	saveCompletionRepeat,
} from "@/server/completionRepeats";
import { mcpTaskCredentialsRouter } from "@/server/mcpTaskCredentials";
import {
	findTaskCompletionCandidates,
	getCompletionTime,
	notifyTaskCompleted,
	writePresetCompletion,
} from "@/server/presetCompletion";
import { occurrenceAssigneeSchema, readTaskRotation, rotationMemberIdsSchema } from "@/server/taskRotations";
import {
	materializeHouseholdTaskOccurrences,
	previewTaskTiming,
	readTaskTimingDetails,
	refreshTaskOccurrenceAssignee,
	saveTaskTiming,
	skipTaskOccurrence,
} from "@/server/taskSchedules";
import { approverProcedure, householdProcedure, router } from "@/server/trpc";

const assignmentFieldsSchema = z.object({
	householdId: z.string().min(1),
	assigneeId: z.string().min(1).nullish(),
	cadenceTarget: z.number().int().min(1),
	cadenceIntervalMinutes: z.number().int().min(1),
	isRecurring: z.boolean(),
});

const createAssignedTaskSchema = assignmentFieldsSchema.extend({
	presetId: z.string().min(1),
});

const createAssignedTaskWithPresetSchema = assignmentFieldsSchema.extend({
	preset: z.object({
		label: presetLabelSchema,
		bucket: presetBucketSchema,
		iconKey: presetIconKeySchema,
		approvalOverride: presetApprovalOverrideSchema,
	}),
});

const createPersonalTaskSchema = z.union([
	z.strictObject({ householdId: z.string().min(1), label: presetLabelSchema }),
	z.strictObject({ householdId: z.string().min(1), presetId: z.string().min(1) }),
]);

const updateAssignedTaskSchema = z
	.object({
		householdId: z.string().min(1),
		id: z.string(),
		assigneeId: z.string().min(1).nullish(),
		cadenceTarget: z.number().int().min(1).optional(),
		cadenceIntervalMinutes: z.number().int().min(1).optional(),
		isRecurring: z.boolean().optional(),
	})
	.refine(
		(data) =>
			data.assigneeId !== undefined ||
			data.cadenceTarget !== undefined ||
			data.cadenceIntervalMinutes !== undefined ||
			data.isRecurring !== undefined,
		{ message: "No updates provided" },
	);

const completeAssignedTaskSchema = z.object({
	householdId: z.string().min(1),
	id: z.string(),
});

const deleteAssignedTaskSchema = z.object({
	householdId: z.string().min(1),
	id: z.string(),
});

const taskTimingEditSchema = completeAssignedTaskSchema
	.extend({
		scope: z.enum(["occurrence", "series", "flexible"]),
		timing: taskTimingSchema,
		interval: taskScheduleIntervalSchema.optional(),
		position: z.number().int().nonnegative().optional(),
		reminder: reminderInputSchema.optional(),
		rotationMemberIds: rotationMemberIdsSchema.nullish(),
		occurrenceAssignee: occurrenceAssigneeSchema.nullish(),
	})
	.refine(
		(input) =>
			(input.occurrenceAssignee === undefined || input.scope === "occurrence") &&
			(input.rotationMemberIds === undefined || input.scope === "series"),
	);

const getTimingActor = (ctx: { session: { user: { id: string } }; household: { membership: { role: string } } }) => ({
	userId: ctx.session.user.id,
	canManage: ["APPROVER", "DICTATOR"].includes(ctx.household.membership.role),
});

type AssignmentFields = z.infer<typeof assignmentFieldsSchema>;

const buildAssignedTaskData = (
	householdId: string,
	presetId: string,
	assignedById: string,
	{ assigneeId, cadenceTarget, cadenceIntervalMinutes, isRecurring }: AssignmentFields,
) => ({
	householdId,
	presetId,
	assignedToId: assigneeId,
	assignedById,
	cadenceTarget: isRecurring ? cadenceTarget : 1,
	cadenceIntervalMinutes: Math.max(1, cadenceIntervalMinutes),
	isRecurring,
	status: "ACTIVE" as const,
});

export const assignedTasksRouter = router({
	mcpCredentials: mcpTaskCredentialsRouter,

	timingDetails: householdProcedure(completeAssignedTaskSchema).query(({ ctx, input }) =>
		readTaskTimingDetails({ ...input, actor: getTimingActor(ctx) }),
	),
	previewTiming: householdProcedure(taskTimingEditSchema).query(({ ctx, input }) =>
		previewTaskTiming({ ...input, actor: getTimingActor(ctx), edit: input }),
	),
	saveTiming: householdProcedure(taskTimingEditSchema).mutation(({ ctx, input }) =>
		saveTaskTiming({ ...input, actor: getTimingActor(ctx), edit: input }),
	),
	saveCompletionRepeat: approverProcedure(
		completeAssignedTaskSchema.extend({ interval: taskScheduleIntervalSchema.nullable() }),
	).mutation(({ input }) => saveCompletionRepeat(input)),
	skipOccurrence: approverProcedure(completeAssignedTaskSchema).mutation(({ ctx, input }) =>
		skipTaskOccurrence({ ...input, actor: getTimingActor(ctx) }),
	),

	createPersonal: householdProcedure(createPersonalTaskSchema).mutation(async ({ ctx, input }) => {
		const householdId = ctx.household.id;
		const userId = ctx.session.user.id;
		const assignedTask = await prisma.$transaction((tx) =>
			"label" in input
				? createPersonalOneOff(tx, { householdId, userId, label: input.label })
				: createOneOffFromSharedPreset(tx, {
						householdId,
						presetId: input.presetId,
						assignedById: userId,
						assigneeId: userId,
					}),
		);
		return { assignedTask };
	}),

	create: approverProcedure(createAssignedTaskSchema).mutation(async ({ ctx, input }) => {
		const householdId = ctx.household.id;
		const { presetId, ...assignment } = input;

		try {
			return await prisma.$transaction(async (tx) => {
				await lockAssignedTask(tx, "", householdId);
				await assertHouseholdAssignee(tx, householdId, assignment.assigneeId);
				const preset = await requireSharedTaskPreset(tx, householdId, presetId);
				const assignedTask = await tx.assignedTask.create({
					data: buildAssignedTaskData(householdId, preset.id, ctx.session.user.id, assignment),
				});
				return { assignedTask };
			});
		} catch (error) {
			if (error instanceof TRPCError) throw error;
			console.error("[assignedTasks:create]", error);
			throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Failed to add task" });
		}
	}),

	// Creates a shared preset and its assignment together, so a failed assignment never leaves an orphan preset.
	createWithPreset: approverProcedure(createAssignedTaskWithPresetSchema).mutation(async ({ ctx, input }) => {
		const householdId = ctx.household.id;
		const userId = ctx.session.user.id;
		const { preset: presetInput, ...assignment } = input;

		try {
			return await prisma.$transaction(async (tx) => {
				// A no-match update still acquires SQLite's write lock before any reads.
				await lockAssignedTask(tx, "", householdId);
				await assertHouseholdAssignee(tx, householdId, assignment.assigneeId);
				const { preset, sortOrder } = await createPresetWithOrdering(tx, {
					householdId,
					userId,
					label: presetInput.label,
					bucket: presetInput.bucket,
					iconKey: presetInput.iconKey,
					approvalOverride: presetInput.approvalOverride,
					isShared: true,
				});
				const assignedTask = await tx.assignedTask.create({
					data: buildAssignedTaskData(householdId, preset.id, userId, assignment),
				});
				return { preset: { ...preset, sortOrder }, assignedTask };
			});
		} catch (error) {
			if (error instanceof TRPCError) {
				throw error;
			}
			console.error("[assignedTasks:createWithPreset]", error);
			throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Failed to add task" });
		}
	}),

	update: approverProcedure(updateAssignedTaskSchema).mutation(async ({ ctx, input }) => {
		const householdId = ctx.household.id;
		const { id } = input;

		return prisma.$transaction(async (tx) => {
			await lockAssignedTask(tx, id, householdId);
			const task = await tx.assignedTask.findFirst({
				where: { id, householdId, archivedAt: null },
				include: {
					schedule: {
						select: {
							id: true,
							versions: {
								orderBy: { firstPosition: "desc" },
								select: { firstPosition: true, rotation: true },
							},
						},
					},
					completionRepeatNext: { select: { status: true, archivedAt: true } },
				},
			});
			if (!task) {
				throw new TRPCError({ code: "NOT_FOUND", message: "Task not found" });
			}
			await assertHouseholdAssignee(tx, householdId, input.assigneeId);
			if (task.occurrenceScheduleId) {
				throw new TRPCError({ code: "BAD_REQUEST", message: "Use task details to edit this occurrence" });
			}
			if (task.status === "WAITING_FOR_COMPLETION") {
				throw new TRPCError({ code: "BAD_REQUEST", message: "Task is not active" });
			}
			const successor = task.completionRepeatNext;
			if (successor && !successor.archivedAt && successor.status !== "WAITING_FOR_COMPLETION") {
				throw new TRPCError({ code: "CONFLICT", message: "The task advanced to its next occurrence" });
			}
			if (task.repeatAfterCompletion || task.completionRepeatFromId) {
				if (
					input.isRecurring !== undefined ||
					input.cadenceTarget !== undefined ||
					input.cadenceIntervalMinutes !== undefined
				) {
					throw new TRPCError({ code: "BAD_REQUEST", message: "Use task details to change when this task repeats" });
				}
				const assignedTask = await tx.assignedTask.update({ where: { id }, data: { assignedToId: input.assigneeId } });
				await tx.assignedTask.updateMany({
					where: { completionRepeatFromId: id, status: "WAITING_FOR_COMPLETION" },
					data: { assignedToId: input.assigneeId },
				});
				return { assignedTask };
			}
			if (task.schedule) {
				const { versions } = task.schedule;
				const latestRotation = versions.findIndex(readTaskRotation);
				if (
					latestRotation === 0 ||
					input.isRecurring !== undefined ||
					input.cadenceTarget !== undefined ||
					input.cadenceIntervalMinutes !== undefined
				) {
					throw new TRPCError({ code: "BAD_REQUEST", message: "Use task details to change the calendar schedule" });
				}
				const assignedTask = await tx.assignedTask.update({
					where: { id },
					data: { assignedToId: input.assigneeId },
				});
				await tx.assignedTask.updateMany({
					where: {
						occurrenceScheduleId: task.schedule.id,
						availableAt: { gt: new Date() },
						// Preserve moved occurrences that still belong to an earlier rotating version.
						schedulePosition: latestRotation > 0 ? { gte: versions[latestRotation - 1].firstPosition } : undefined,
						archivedAt: null,
						skippedAt: null,
						occurrenceAssigneeOverride: { equals: Prisma.DbNull },
						logs: { none: {} },
					},
					data: { assignedToId: input.assigneeId },
				});
				return { assignedTask };
			}

			const isRecurring = input.isRecurring ?? task.isRecurring;
			const cadenceTarget = isRecurring ? (input.cadenceTarget ?? task.cadenceTarget) : 1;
			const status = await getAssignedTaskStatus(tx, { ...task, isRecurring, cadenceTarget }, householdId);
			const assignedTask = await tx.assignedTask.update({
				where: { id },
				data: {
					assignedToId: input.assigneeId,
					isRecurring,
					cadenceTarget,
					cadenceIntervalMinutes: input.cadenceIntervalMinutes ?? task.cadenceIntervalMinutes,
					status,
					...(!task.isRecurring &&
						isRecurring && {
							availableAt: null,
							intendedAt: null,
							dueAt: null,
							expiresAt: null,
							hasExplicitExpiry: false,
						}),
				},
			});
			return { assignedTask };
		});
	}),

	delete: approverProcedure(deleteAssignedTaskSchema).mutation(async ({ ctx, input }) => {
		const householdId = ctx.household.id;
		const { id } = input;

		return prisma.$transaction(async (tx) => {
			await lockAssignedTask(tx, id, householdId);
			const task = await tx.assignedTask.findFirst({
				where: { id, householdId, archivedAt: null },
				select: {
					id: true,
					occurrenceScheduleId: true,
					schedule: { select: { id: true } },
					completionRepeatFromId: true,
					completionRepeatNext: { select: { id: true } },
				},
			});
			if (!task) {
				throw new TRPCError({ code: "NOT_FOUND", message: "Task not found" });
			}
			if (task.occurrenceScheduleId) {
				throw new TRPCError({ code: "BAD_REQUEST", message: "Use task details to skip this occurrence" });
			}
			const archivedAt = new Date();
			if (task.completionRepeatFromId || task.completionRepeatNext) {
				await archiveCompletionRepeat(tx, id, archivedAt);
				return { ok: true };
			}
			await tx.assignedTask.update({ where: { id }, data: { archivedAt } });
			if (task.schedule) {
				await tx.assignedTask.updateMany({
					where: { occurrenceScheduleId: task.schedule.id, archivedAt: null },
					data: { archivedAt },
				});
			}
			return { ok: true };
		});
	}),

	complete: householdProcedure(
		completeAssignedTaskSchema.extend({ performedAt: performedAtSchema.optional() }),
	).mutation(async ({ ctx, input }) => {
		const householdId = ctx.household.id;
		const userId = ctx.session.user.id;
		const { id } = input;

		const { entry, task } = await prisma.$transaction(async (tx) => {
			await lockAssignedTask(tx, id, householdId);
			const selected = await tx.assignedTask.findFirst({
				where: { id, householdId, archivedAt: null },
				include: {
					assignedTo: { select: { name: true, email: true } },
					household: { select: { timeZone: true } },
					preset: { select: { id: true, label: true, bucket: true, approvalOverride: true } },
				},
			});
			if (!selected?.preset) {
				throw new TRPCError({ code: "NOT_FOUND", message: "Task not found" });
			}
			const time = getCompletionTime(input.performedAt);
			let task = selected;
			if (
				time.performedAt &&
				selected.completionRepeatFromId &&
				selected.availableAt &&
				time.at < selected.availableAt
			) {
				const taskIds = await getCompletionRepeatAncestorIds(tx, id);
				const [match] = await findTaskCompletionCandidates(tx, {
					householdId,
					presetId: selected.preset.id,
					taskIds,
					at: time.at,
				});
				if (match) {
					await ensureAssignedTaskCapacity({
						tx,
						task: match,
						householdId,
						at: time.at,
						timeZone: match.household.timeZone ?? DEFAULT_TIME_ZONE,
					});
					task = { ...match, preset: selected.preset };
				}
			} else if (time.performedAt && selected.occurrenceScheduleId && !isAssignedTaskInWindow(selected, time.at)) {
				const scope = {
					householdId,
					presetId: selected.preset.id,
					occurrenceScheduleId: selected.occurrenceScheduleId,
					at: time.at,
					assigneeAt: time.submittedAt,
				};
				await materializeHouseholdTaskOccurrences(tx, scope);
				const candidates = await findTaskCompletionCandidates(tx, scope);
				for (const candidate of candidates) {
					const available = await hasAssignedTaskCapacity({
						tx,
						task: candidate,
						householdId,
						at: time.at,
						timeZone: candidate.household.timeZone ?? DEFAULT_TIME_ZONE,
					});
					if (!available) continue;
					if (task !== selected) {
						throw new TRPCError({
							code: "BAD_REQUEST",
							cause: { appErrorCode: "AMBIGUOUS_TASK_OCCURRENCE" },
						});
					}
					task = { ...candidate, preset: selected.preset };
				}
			}
			if (task.status !== "ACTIVE") {
				throw new TRPCError({ code: "BAD_REQUEST", message: "Task is not active" });
			}

			if (task === selected) {
				await ensureAssignedTaskCapacity({
					tx,
					task,
					householdId,
					at: time.at,
					timeZone: task.household.timeZone ?? DEFAULT_TIME_ZONE,
				});
			}
			const assignment = isAssignedTaskInWindow(task, time.submittedAt)
				? await refreshTaskOccurrenceAssignee(tx, task)
				: null;
			const completionTask = assignment ? { ...task, ...assignment } : task;

			const entry = await writePresetCompletion(tx, {
				householdId,
				userId,
				preset: task.preset,
				task: completionTask,
				...time,
			});
			return { entry, task: completionTask };
		});

		await notifyTaskCompleted({ householdId, user: ctx.session.user, entry, task });
		return { entry };
	}),
});
