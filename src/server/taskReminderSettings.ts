import "server-only";

import type { TaskReminder } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { getAssignedTaskPeriodBounds } from "@/lib/assignedTasks";
import type { prisma } from "@/lib/prisma";
import { getTaskReminderTiming, type ReminderInput } from "@/lib/taskReminders";
import { resolveTaskLocal, toTaskLocal } from "@/lib/taskTiming";

type TransactionClient = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

export const getReminderMembers = (db: Pick<TransactionClient, "householdMember">, householdId: string) =>
	db.householdMember.findMany({
		where: { householdId },
		select: { id: true, userId: true, user: { select: { name: true, email: true } } },
		orderBy: { joinedAt: "asc" },
	});

type Members = Awaited<ReturnType<typeof getReminderMembers>>;
type Rule = Omit<TaskReminder, "taskId">;

export const getReminderRecipient = <Member extends { id: string; userId: string }>(
	members: Member[],
	assignedToId: string | null,
	openRecipientMemberId: string | null,
) =>
	assignedToId
		? members.find((member) => member.userId === assignedToId)
		: members.find((member) => member.id === openRecipientMemberId);

export const getReminderInput = (rule: Rule | null, timeZone: string, inherits: boolean): ReminderInput => {
	if (!rule) return { mode: inherits ? "INHERIT" : "OFF" };
	const { mode, explicitAt, minutesBeforeDeadline, cycleDay, cycleTime, openRecipientMemberId } = rule;
	if (mode === "EXPLICIT" && explicitAt) {
		return { mode, local: toTaskLocal(explicitAt, timeZone), openRecipientMemberId };
	}
	if (mode === "DEADLINE" && minutesBeforeDeadline != null) {
		return { mode, minutes: minutesBeforeDeadline, openRecipientMemberId };
	}
	if (mode === "CYCLE" && cycleDay && cycleTime) {
		return { mode, day: cycleDay, time: cycleTime, openRecipientMemberId };
	}
	return { mode: "OFF" };
};

export const resolveReminderInput = ({
	input,
	existing,
	inherited,
	timeZone,
	scope,
	members,
	assignedToId,
	canInherit,
}: {
	input: ReminderInput | undefined;
	existing: Rule | null;
	inherited: Rule | null;
	timeZone: string;
	scope: "occurrence" | "series" | "flexible";
	members: Members;
	assignedToId: string | null;
	canInherit: boolean;
}) => {
	const effective = existing ?? inherited;
	if (!input) return { effective, write: undefined };
	if (input.mode === "INHERIT") {
		if (!canInherit) {
			throw new TRPCError({ code: "BAD_REQUEST", message: "Only an occurrence can use a series reminder." });
		}
		return { effective: inherited, write: null };
	}
	if ((input.mode === "CYCLE" && scope !== "flexible") || (input.mode === "EXPLICIT" && scope === "series")) {
		throw new TRPCError({ code: "BAD_REQUEST", message: "Choose a reminder for this task's timing." });
	}
	const recipient = "openRecipientMemberId" in input ? (input.openRecipientMemberId ?? null) : null;
	if (
		input.mode !== "OFF" &&
		((!assignedToId && !recipient) || (recipient && !members.some((member) => member.id === recipient)))
	) {
		throw new TRPCError({ code: "BAD_REQUEST", message: "Choose a current household member for this reminder." });
	}
	const rule = {
		mode: input.mode,
		explicitAt:
			input.mode === "EXPLICIT"
				? existing?.explicitAt && toTaskLocal(existing.explicitAt, timeZone) === input.local
					? existing.explicitAt
					: resolveTaskLocal(input.local, timeZone)
				: null,
		minutesBeforeDeadline: input.mode === "DEADLINE" ? input.minutes : null,
		cycleDay: input.mode === "CYCLE" ? input.day : null,
		cycleTime: input.mode === "CYCLE" ? input.time : null,
		openRecipientMemberId: recipient,
	} satisfies Rule;
	return { effective: rule, write: rule };
};

type PreviewTask = Parameters<typeof getTaskReminderTiming>[1] & { assignedToId: string | null };

export const getReminderPreview = (
	rule: Rule | null,
	task: PreviewTask | null,
	now: Date,
	timeZone: string,
	members: Members,
) => {
	if (!rule || rule.mode === "OFF" || !task) return null;
	const recipient = getReminderRecipient(members, task.assignedToId, rule.openRecipientMemberId);
	let timing = getTaskReminderTiming(rule, task, now, timeZone);
	if (rule.mode === "CYCLE" && task.isRecurring && timing && timing.expiresAt <= now) {
		const { periodEnd } = getAssignedTaskPeriodBounds(now, task.cadenceIntervalMinutes, timeZone);
		timing = getTaskReminderTiming(rule, task, periodEnd, timeZone);
	}
	return {
		at: timing?.at ?? null,
		inWindow: Boolean(timing?.inWindow && now < timing.expiresAt),
		recipient: recipient ? { name: recipient.user.name, email: recipient.user.email } : null,
	};
};

export const writeTaskReminder = async (tx: TransactionClient, taskId: string, write: Rule | null | undefined) => {
	if (write === undefined) return;
	if (write === null) {
		await tx.taskReminder.deleteMany({ where: { taskId } });
		return;
	}
	await tx.taskReminder.upsert({ where: { taskId }, create: { taskId, ...write }, update: write });
};
