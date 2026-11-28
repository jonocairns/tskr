import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { mcpAddTaskInput, mcpTaskTokenPattern } from "../src/lib/tasks/mcpInput";

const origin = process.env.TSKR_URL;
const token = process.env.TSKR_MCP_TOKEN;
const endpoint = origin && URL.canParse(origin) ? new URL(origin) : null;

const loopbackHosts = ["127.0.0.1", "localhost", "[::1]"];
if (
	!endpoint ||
	(endpoint.protocol !== "https:" && !(endpoint.protocol === "http:" && loopbackHosts.includes(endpoint.hostname))) ||
	endpoint.username ||
	endpoint.password ||
	endpoint.pathname !== "/" ||
	endpoint.search ||
	endpoint.hash ||
	!token ||
	!mcpTaskTokenPattern.test(token)
) {
	console.error("Configure TSKR_URL (HTTPS or loopback HTTP) and TSKR_MCP_TOKEN before starting the Tskr MCP server.");
	process.exit(1);
}
endpoint.pathname = "/api/mcp/tasks";

const failure = (text: string) => ({ isError: true, content: [{ type: "text" as const, text }] });

const requestTasks = async (input?: z.infer<typeof mcpAddTaskInput>) => {
	try {
		const response = await fetch(endpoint, {
			method: input ? "POST" : "GET",
			headers: { Authorization: `Bearer ${token}`, ...(input && { "Content-Type": "application/json" }) },
			body: input ? JSON.stringify(input) : undefined,
			redirect: "error",
			signal: AbortSignal.timeout(10_000),
		});
		if (response.status === 401) return failure("Tskr rejected the credential. Check that it is still active.");
		if (response.status === 403) return failure("This Tskr credential or membership cannot add tasks to that list.");
		if (response.status === 400)
			return failure("Tskr rejected the task or assignee. Check `list_tasks` for valid IDs.");
		if (!response.ok) return failure("Tskr could not complete the task request.");
		const data = (await response.json()) as Record<string, unknown>;
		return { structuredContent: data, content: [{ type: "text" as const, text: JSON.stringify(data) }] };
	} catch {
		return failure("Could not get a response from Tskr.");
	}
};

serveStdio(() => {
	const server = new McpServer({ name: "tskr", version: "1.0.0" });
	server.registerTool(
		"list_tasks",
		{
			description: "List the household's To do tasks. With add access, also list shared tasks reusable by add_task.",
			inputSchema: z.strictObject({}),
			annotations: { readOnlyHint: true, openWorldHint: false },
		},
		() => requestTasks(),
	);
	server.registerTool(
		"add_task",
		{
			description:
				"Add a one-off task. Use label for a personal task or use sharedTaskId from list_tasks. For a shared task, omit assigneeId to add it to your list, use a member ID for their list, or use null for Open. Other members and Open require assignment access.",
			inputSchema: mcpAddTaskInput,
			annotations: { destructiveHint: false, idempotentHint: false, openWorldHint: false },
		},
		(input) => requestTasks(input),
	);
	return server;
});
