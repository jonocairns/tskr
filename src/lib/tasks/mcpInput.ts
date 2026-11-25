import { z } from "zod";
import { presetLabelSchema } from "@/lib/presetInput";

export const mcpTaskTokenPattern = /^tskr_mcp_[0-9a-f]{64}$/;
const taskId = z.string().min(1).max(128);

export const mcpAddTaskInput = z.union([
	z.strictObject({ label: presetLabelSchema }),
	z.strictObject({ sharedTaskId: taskId, assigneeId: taskId.nullable().optional() }),
]);
