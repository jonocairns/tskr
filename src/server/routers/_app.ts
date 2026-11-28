import "server-only";

import { router } from "@/server/trpc";
import { adminRouter } from "./admin";
import { assignedTasksRouter } from "./assignedTasks";
import { claimRouter } from "./claim";
import { healthRouter } from "./health";
import { homeAssistantRouter } from "./homeAssistant";
import { householdsRouter } from "./households/index";
import { logsRouter } from "./logs";
import { passwordResetRouter } from "./passwordReset";
import { presetsRouter } from "./presets";
import { profileRouter } from "./profile";
import { pushRouter } from "./push";

export const appRouter = router({
	admin: adminRouter,
	assignedTasks: assignedTasksRouter,
	claim: claimRouter,
	health: healthRouter,
	homeAssistant: homeAssistantRouter,
	households: householdsRouter,
	logs: logsRouter,
	passwordReset: passwordResetRouter,
	profile: profileRouter,
	presets: presetsRouter,
	push: pushRouter,
});

export type AppRouter = typeof appRouter;
