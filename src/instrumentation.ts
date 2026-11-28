export const register = async () => {
	if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.TSKR_SCHEDULED_PUSH_WORKER !== "1") return;
	const { isPushConfigured } = await import("@/lib/push");
	if (!isPushConfigured()) return;
	const { startTaskReminderWorker } = await import("@/server/taskReminderRunner");
	startTaskReminderWorker();
};
