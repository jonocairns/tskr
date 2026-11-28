import "server-only";

import type { Prisma } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { buildAuditEntries } from "@/lib/dashboard/buildAuditEntries";
import { getServerT } from "@/lib/i18nServer";
import { DURATION_KEYS, type DurationKey, findPreset, getBucketPoints } from "@/lib/points";
import { getVisiblePresetWhere } from "@/lib/presetVisibility";
import { prisma } from "@/lib/prisma";
import { broadcastPush, isPushConfigured } from "@/lib/push";
import { releaseRewardAllocations } from "@/lib/rewardMonthlyAllowances";
import { getTaskPerformedAt, performedAtSchema } from "@/lib/taskPerformedAt";
import { getTaskScheduleLocal } from "@/lib/taskSchedule";
import { getTaskUrgency } from "@/lib/taskTiming";
import { DEFAULT_TIME_ZONE } from "@/lib/timeZones";
import {
	ensureAssignedTaskCapacity,
	getAssignedTaskStatus,
	hasAssignedTaskCapacity,
	lockAssignedTask,
} from "@/server/assignedTaskState";
import { reconcileCompletionRepeat } from "@/server/completionRepeats";
import {
	assertTaskCompletionTarget,
	findTaskCompletionCandidates,
	getCompletionTime,
	getTaskCompletionTarget,
	notifyTaskCompleted,
	taskCompletionTargetSchema,
	writePresetCompletion,
} from "@/server/presetCompletion";
import { materializeHouseholdTaskOccurrences } from "@/server/taskSchedules";
import { householdProcedure, protectedProcedure, router } from "@/server/trpc";

const presetSchema = z
	.object({
		householdId: z.string().min(1),
		type: z.literal("preset"),
		presetKey: z.string().min(1).optional(),
		presetId: z.string().min(1).optional(),
		description: z.string().max(120).optional(),
		performedAt: performedAtSchema.optional(),
		assignedTaskId: z.string().min(1).nullable().optional(),
		expectedTarget: taskCompletionTargetSchema.extend({ occurrenceDate: z.iso.date().nullable() }).optional(),
	})
	.refine((data) => Boolean(data.presetKey) !== Boolean(data.presetId), {
		message: "Provide presetKey or presetId",
		path: ["presetKey"],
	})
	.refine(
		(data) => (data.assignedTaskId === undefined && !data.expectedTarget) || Boolean(data.performedAt && data.presetId),
		{
			message: "Choosing a task match requires a past time and a Quick log item.",
			path: ["assignedTaskId"],
		},
	)
	.refine((data) => !data.expectedTarget || data.assignedTaskId === undefined, {
		message: "Choose one task match.",
		path: ["expectedTarget"],
	});

const timedSchema = z.object({
	householdId: z.string().min(1),
	type: z.literal("timed"),
	bucket: z.enum(DURATION_KEYS),
	description: z.string().min(1, "Describe what you did").max(160, "Keep the note short"),
	durationMinutes: z.number().int().positive().max(120).optional(),
	performedAt: performedAtSchema.optional(),
});

const createLogSchema = z.union([presetSchema, timedSchema]);

const historyQuerySchema = z.object({
	householdId: z.string().min(1),
	offset: z.number().int().min(0).default(0),
	limit: z.number().int().min(1).max(50).default(10),
});

const updateLogSchema = z.object({
	id: z.string(),
	action: z.enum(["approve", "reject", "resubmit", "revert"]),
});

const lateQuickLogSchema = z.object({
	householdId: z.string().min(1),
	presetId: z.string().min(1),
	performedAt: performedAtSchema,
});

type TransactionClient = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

const getQuickLogPreset = async (tx: TransactionClient, householdId: string, userId: string, presetId: string) => {
	const preset = await tx.presetTask.findFirst({
		where: { id: presetId, ...getVisiblePresetWhere(householdId, userId) },
	});
	if (!preset || !DURATION_KEYS.includes(preset.bucket as DurationKey)) {
		throw new TRPCError({ code: "BAD_REQUEST", message: "Unknown quick log task" });
	}
	return preset;
};

const getQuickLogMatches = async (
	tx: TransactionClient,
	{
		householdId,
		userId,
		presetId,
		at,
		assigneeAt,
		late,
		assignedTaskId,
	}: {
		householdId: string;
		userId: string;
		presetId: string;
		at: Date;
		assigneeAt: Date;
		late: boolean;
		assignedTaskId?: string;
	},
) => {
	const scope = { householdId, presetId, at };
	await materializeHouseholdTaskOccurrences(tx, { ...scope, assigneeAt });
	const candidates = await findTaskCompletionCandidates(tx, scope);
	const priority = (task: (typeof candidates)[number]) =>
		task.assignedToId === userId ? 0 : task.assignedToId === null ? 1 : 2;
	candidates.sort((a, b) => priority(a) - priority(b) || getTaskUrgency(a) - getTaskUrgency(b));
	const matches: typeof candidates = [];
	for (const task of candidates) {
		if (assignedTaskId && assignedTaskId !== task.id) continue;
		if (
			await hasAssignedTaskCapacity({
				tx,
				task,
				householdId,
				at,
				timeZone: task.household.timeZone ?? DEFAULT_TIME_ZONE,
			})
		) {
			matches.push(task);
			if (!late || assignedTaskId) break;
		}
	}
	return matches;
};

const needsMatchChoice = (matches: Awaited<ReturnType<typeof getQuickLogMatches>>) =>
	matches.length > 1 &&
	matches.some((task) => task.occurrenceScheduleId || task.repeatAfterCompletion || task.completionRepeatFromId);

const describeQuickLogMatches = async (
	tx: TransactionClient,
	matches: Awaited<ReturnType<typeof getQuickLogMatches>>,
) => {
	const scheduleIds = [...new Set(matches.flatMap((task) => task.occurrenceScheduleId ?? []))];
	const versions = scheduleIds.length
		? await tx.taskScheduleVersion.findMany({
				where: { scheduleId: { in: scheduleIds } },
				orderBy: { firstPosition: "desc" },
			})
		: [];
	return matches.map((task) => {
		const position = task.schedulePosition;
		const version =
			position == null
				? undefined
				: versions.find(
						(candidate) => candidate.scheduleId === task.occurrenceScheduleId && candidate.firstPosition <= position,
					);
		return {
			...getTaskCompletionTarget(task),
			assigneeName: task.assignedTo?.name ?? task.assignedTo?.email ?? null,
			occurrenceDate: version && position != null ? getTaskScheduleLocal(version, position).show.slice(0, 10) : null,
		};
	});
};

export const logsRouter = router({
	getHistory: householdProcedure(historyQuerySchema).query(async ({ ctx, input }) => {
		const householdId = ctx.household.id;

		const take = input.limit + 1;
		const logs = await prisma.pointLog.findMany({
			where: { householdId },
			include: {
				user: { select: { id: true, name: true, email: true } },
			},
			orderBy: { createdAt: "desc" },
			skip: input.offset,
			take,
		});

		const hasMore = logs.length > input.limit;
		const trimmedLogs = hasMore ? logs.slice(0, input.limit) : logs;

		return {
			entries: buildAuditEntries(trimmedLogs),
			hasMore,
		};
	}),

	lateQuickLogMatches: householdProcedure(lateQuickLogSchema).query(async ({ ctx, input }) => {
		const { id: householdId } = ctx.household;
		const userId = ctx.session.user.id;
		return prisma.$transaction(async (tx) => {
			await lockAssignedTask(tx, "", householdId);
			const { at, submittedAt } = getCompletionTime(input.performedAt);
			const preset = await getQuickLogPreset(tx, householdId, userId, input.presetId);
			const matches = preset.isShared
				? await getQuickLogMatches(tx, {
						householdId,
						userId,
						presetId: preset.id,
						at,
						assigneeAt: submittedAt,
						late: true,
					})
				: [];
			return {
				chooseMatch: needsMatchChoice(matches),
				matches: await describeQuickLogMatches(tx, matches),
			};
		});
	}),

	create: householdProcedure(createLogSchema).mutation(async ({ ctx, input }) => {
		const userId = ctx.session.user.id;
		const t = await getServerT(ctx.session.user.language);
		const actorLabel = ctx.session.user.name ?? ctx.session.user.email ?? t("Someone");

		const { id: householdId, membership } = ctx.household;

		const notifyTask = async (description: string, points: number) => {
			if (!isPushConfigured()) {
				return;
			}

			const trimmed = description.length > 96 ? `${description.slice(0, 93)}...` : description;

			try {
				await broadcastPush(
					{
						title: t("Task logged"),
						body: t('{{actor}} logged {{points}} points for "{{task}}"', {
							actor: actorLabel,
							points,
							task: trimmed,
						}),
						url: "/",
						icon: "/icon-192.png",
						badge: "/icon-192.png",
					},
					{ householdId, excludeUserId: userId, householdActivity: true },
				);
			} catch (error) {
				console.error("[push] notify failed", error);
			}
		};

		const resolveRequiresApproval = (override?: string | null) => {
			if (override === "REQUIRE") {
				return true;
			}
			if (override === "SKIP") {
				return false;
			}
			return membership.requiresApprovalDefault;
		};

		const getTotalPoints = async () => {
			const total = await prisma.pointLog.aggregate({
				where: {
					userId,
					householdId,
					revertedAt: null,
					status: "APPROVED",
				},
				_sum: { points: true },
			});
			return total._sum.points ?? 0;
		};

		const createEntry = async (data: Prisma.PointLogUncheckedCreateInput) => {
			const { submittedAt, performedAt } = getCompletionTime(input.performedAt);
			const entry = await prisma.pointLog.create({
				data: { ...data, performedAt, ...(performedAt ? { createdAt: submittedAt } : {}) },
			});
			await notifyTask(entry.description, entry.points);
			const totalPoints = await getTotalPoints();

			return { entry, totalPoints, countedTowards: null };
		};

		try {
			if (input.type === "preset") {
				const { presetId, expectedTarget } = input;
				const assignedTaskId = expectedTarget?.id ?? input.assignedTaskId;
				if (presetId) {
					const result = await prisma.$transaction(async (tx) => {
						await lockAssignedTask(tx, "", householdId);
						const preset = await getQuickLogPreset(tx, householdId, userId, presetId);
						const time = getCompletionTime(input.performedAt);
						const matches =
							preset.isShared && assignedTaskId !== null
								? await getQuickLogMatches(tx, {
										householdId,
										userId,
										presetId,
										at: time.at,
										assigneeAt: time.submittedAt,
										late: Boolean(time.performedAt),
										assignedTaskId,
									})
								: [];
						const target = matches[0] ?? null;
						if (expectedTarget) {
							const [currentMatch] = await describeQuickLogMatches(tx, matches);
							assertTaskCompletionTarget(expectedTarget, currentMatch ?? null);
						}
						if (assignedTaskId && !target) {
							throw new TRPCError({ code: "BAD_REQUEST", message: "That task is no longer an available match." });
						}
						if (needsMatchChoice(matches)) {
							throw new TRPCError({ code: "BAD_REQUEST", message: "Choose which task to count this towards." });
						}
						const entry = await writePresetCompletion(tx, {
							householdId,
							userId,
							preset,
							task: target,
							...time,
							description: input.description,
						});
						return {
							entry,
							target: target ? { ...target, preset } : null,
							countedTowards: target
								? {
										id: target.id,
										label: preset.label,
										assigneeName:
											target.assignedToId !== userId
												? (target.assignedTo?.name ?? target.assignedTo?.email ?? null)
												: null,
									}
								: null,
						};
					});
					if (result.target) {
						await notifyTaskCompleted({
							householdId,
							user: ctx.session.user,
							entry: result.entry,
							task: result.target,
						});
					} else {
						await notifyTask(result.entry.description, result.entry.points);
					}
					return {
						entry: result.entry,
						totalPoints: await getTotalPoints(),
						countedTowards: result.countedTowards,
					};
				}

				const preset = findPreset(input.presetKey ?? "");
				if (!preset) {
					throw new TRPCError({ code: "BAD_REQUEST", message: "Unknown quick log task" });
				}

				const requiresApproval = resolveRequiresApproval(null);
				const status = requiresApproval ? "PENDING" : "APPROVED";
				return createEntry({
					householdId,
					userId,
					kind: "PRESET",
					duration: preset.bucket,
					points: getBucketPoints(preset.bucket),
					description: input.description?.trim() || preset.label,
					presetKey: preset.key,
					status,
				});
			}

			const requiresApproval = resolveRequiresApproval(null);
			const status = requiresApproval ? "PENDING" : "APPROVED";
			return createEntry({
				householdId,
				userId,
				kind: "TIMED",
				duration: input.bucket,
				durationMinutes: input.durationMinutes,
				points: getBucketPoints(input.bucket),
				description: input.description.trim(),
				status,
			});
		} catch (error) {
			if (error instanceof TRPCError) {
				throw error;
			}
			console.error("[logs:create]", error);
			throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Failed to log task" });
		}
	}),

	updateStatus: protectedProcedure.input(updateLogSchema).mutation(async ({ ctx, input }) => {
		const userId = ctx.session.user.id;

		return prisma.$transaction(async (tx) => {
			// Acquire SQLite's write lock before reading the log or its assignment.
			// Approval, reversion, and resubmission must see each other's committed state.
			await tx.$executeRaw`UPDATE "PointLog" SET "status" = "status" WHERE "id" = ${input.id}`;
			const log = await tx.pointLog.findFirst({
				where: { id: input.id, household: { members: { some: { userId } } } },
				select: {
					id: true,
					userId: true,
					householdId: true,
					revertedAt: true,
					status: true,
					kind: true,
					assignedTaskId: true,
					createdAt: true,
					performedAt: true,
					household: { select: { members: { where: { userId }, select: { role: true } } } },
				},
			});
			if (!log) {
				throw new TRPCError({ code: "NOT_FOUND", message: "Log not found" });
			}
			const membership = log.household.members[0];
			if (!membership) {
				throw new TRPCError({ code: "FORBIDDEN", message: "You are not a member of this household" });
			}
			if (input.action !== "revert" && log.kind === "REWARD") {
				throw new TRPCError({ code: "BAD_REQUEST", message: "Rewards cannot be approved" });
			}
			if (input.action === "revert" && log.userId !== userId && membership.role === "DOER") {
				throw new TRPCError({ code: "FORBIDDEN", message: "Forbidden" });
			}
			if (log.revertedAt) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: input.action === "revert" ? "Already reverted" : "Log already reverted",
				});
			}

			if (input.action === "revert") {
				const now = new Date();
				if (log.kind === "REWARD") await releaseRewardAllocations(tx as Prisma.TransactionClient, log, now);
				await tx.pointLog.update({
					where: { id: input.id },
					data: { revertedAt: now, revertedById: userId },
				});
			} else if (input.action === "approve" || input.action === "reject") {
				if (membership.role === "DOER") {
					throw new TRPCError({ code: "FORBIDDEN", message: "Forbidden" });
				}
				if (input.action === "approve" && log.userId === userId) {
					throw new TRPCError({ code: "FORBIDDEN", message: "You cannot approve your own tasks" });
				}
				if (log.status !== "PENDING") {
					throw new TRPCError({ code: "BAD_REQUEST", message: "Only pending logs can be updated" });
				}
				await tx.pointLog.update({
					where: { id: input.id },
					data:
						input.action === "approve"
							? {
									status: "APPROVED",
									approvedById: userId,
									approvedAt: new Date(),
									rejectedById: null,
									rejectedAt: null,
								}
							: {
									status: "REJECTED",
									rejectedById: userId,
									rejectedAt: new Date(),
									approvedById: null,
									approvedAt: null,
								},
				});
			} else if (input.action === "resubmit") {
				if (log.status !== "REJECTED") {
					throw new TRPCError({ code: "BAD_REQUEST", message: "Only rejected logs can be resubmitted" });
				}
				if (log.userId !== userId) {
					throw new TRPCError({ code: "FORBIDDEN", message: "Only the log owner can resubmit" });
				}
				if (log.assignedTaskId) {
					const task = await tx.assignedTask.findFirst({
						where: { id: log.assignedTaskId, householdId: log.householdId },
						include: { household: { select: { timeZone: true } } },
					});
					// Archiving removes the task from current lists, not its existing log workflow.
					if (!task || (!task.archivedAt && task.status !== "ACTIVE")) {
						throw new TRPCError({ code: "BAD_REQUEST", message: "Task is not active" });
					}
					await ensureAssignedTaskCapacity({
						tx,
						task,
						householdId: log.householdId,
						// Resubmitting preserves the original completion's cadence window.
						at: getTaskPerformedAt(log),
						resubmitting: true,
						timeZone: task.household.timeZone ?? DEFAULT_TIME_ZONE,
					});
				}
				await tx.pointLog.update({
					where: { id: input.id },
					data: {
						status: "PENDING",
						rejectedById: null,
						rejectedAt: null,
						approvedById: null,
						approvedAt: null,
					},
				});
			}

			if (log.assignedTaskId) {
				const task = await tx.assignedTask.findFirst({
					where: { id: log.assignedTaskId, householdId: log.householdId },
				});
				if (task) {
					const status = await getAssignedTaskStatus(tx, task, log.householdId);
					if (status !== task.status) {
						await tx.assignedTask.update({ where: { id: task.id }, data: { status } });
					}
					await reconcileCompletionRepeat(tx, task);
				}
			}
			return { ok: true };
		});
	}),
});
