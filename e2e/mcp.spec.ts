import { createHash, randomBytes } from "node:crypto";
import { request as httpRequest } from "node:http";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { type APIRequestContext, expect, test } from "@playwright/test";
import type { McpTaskScope } from "@prisma/client";
import { createHousehold, createPreset, getPrisma } from "./support/db";
import { AUTH_STATE, BASE_URL } from "./support/env";

const credentialRequest = (request: APIRequestContext, procedure: "issue" | "revoke", json: Record<string, unknown>) =>
	request.post(`/api/trpc/assignedTasks.mcpCredentials.${procedure}`, {
		data: { json },
		headers: { Origin: BASE_URL },
	});

const makeCredential = () => {
	const token = `tskr_mcp_${randomBytes(32).toString("hex")}`;
	return { token, tokenHash: createHash("sha256").update(token).digest("hex") };
};

const issueCredential = async (request: APIRequestContext, householdId: string, scope: McpTaskScope) => {
	const { token, tokenHash } = makeCredential();
	const response = await credentialRequest(request, "issue", { householdId, scope, tokenHash });
	expect(response.ok()).toBe(true);
	const result = await response.json();
	expect(Object.keys(result.result.data.json).sort()).toEqual(["id", "scope"]);
	expect(result.result.data.json.scope).toBe(scope);
	return { token, tokenHash, id: result.result.data.json.id as string };
};

const connectClient = async (token: string) => {
	const client = new Client({ name: "tskr-e2e", version: "1.0.0" });
	try {
		await client.connect(
			new StdioClientTransport({
				command: process.execPath,
				args: ["--import", "tsx", resolve("scripts/tskr-mcp.ts")],
				env: { TSKR_URL: BASE_URL, TSKR_MCP_TOKEN: token },
			}),
		);
		return client;
	} catch (error) {
		await client.close();
		throw error;
	}
};

const listTasks = (client: Client) => client.callTool({ name: "list_tasks", arguments: {} });
const addTask = (client: Client, args: Record<string, unknown>) =>
	client.callTool({ name: "add_task", arguments: args });

const oversizedStreamStatus = (token: string) =>
	new Promise<number | undefined>((resolve, reject) => {
		const request = httpRequest(
			new URL("/api/mcp/tasks", BASE_URL),
			{ method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } },
			(response) => {
				response.resume();
				resolve(response.statusCode);
				request.destroy();
			},
		);
		request.on("error", reject);
		request.setTimeout(5_000, () => request.destroy(new Error("Server waited for the full request body")));
		// Keep the body open. The route must reject this chunk before the client finishes uploading.
		request.write(" ".repeat(4_097));
	});

test("a local MCP client lists and creates browser tasks with the issuing member's permissions", async ({
	browser,
	playwright,
	request: anonymous,
}) => {
	const { householdId, userIds } = await createHousehold([
		{ user: "approver", role: "APPROVER" },
		{ user: "member", role: "DOER", requiresApproval: true },
	]);
	const { presetId } = await createPreset({
		householdId,
		createdById: userIds.approver,
		label: "Move the bins",
		bucket: "ROUTINE",
	});
	const other = await createHousehold([{ user: "approver", role: "APPROVER" }]);
	const { presetId: foreignPreset } = await createPreset({
		householdId: other.householdId,
		createdById: other.userIds.approver,
		label: "Other household task",
		bucket: "QUICK",
	});
	const prisma = getPrisma();
	const unnamedMember = await prisma.user.create({
		data: {
			email: `unnamed-${householdId}@example.invalid`,
			memberships: { create: { householdId, role: "DOER" } },
		},
		select: { id: true, email: true },
	});
	const memberContext = await browser.newContext({ baseURL: BASE_URL, storageState: AUTH_STATE.member });
	const approver = await playwright.request.newContext({ baseURL: BASE_URL, storageState: AUTH_STATE.approver });
	const clients: Client[] = [];
	const connect = async (token: string) => {
		const client = await connectClient(token);
		clients.push(client);
		return client;
	};
	try {
		const member = memberContext.request;
		const { tokenHash } = makeCredential();
		const issue = { householdId, scope: "READ", tokenHash };
		expect((await credentialRequest(anonymous, "issue", issue)).status()).toBe(401);
		expect((await credentialRequest(member, "issue", { ...issue, householdId: other.householdId })).status()).toBe(403);
		expect((await credentialRequest(member, "issue", { ...issue, scope: "ASSIGN" })).status()).toBe(403);
		const crossOrigin = await member.post("/api/trpc/assignedTasks.mcpCredentials.issue", {
			data: { json: issue },
			headers: { Origin: "https://other.example" },
		});
		expect(crossOrigin.status()).toBe(403);
		expect((await anonymous.get("/api/mcp/tasks")).status()).toBe(401);

		const readGrant = await issueCredential(member, householdId, "READ");
		const read = await connect(readGrant.token);
		const selfGrant = await issueCredential(member, householdId, "ADD_SELF");
		const self = await connect(selfGrant.token);
		const assignGrant = await issueCredential(approver, householdId, "ASSIGN");
		const assign = await connect(assignGrant.token);
		const oversizedAdd = (token: string) =>
			anonymous.post("/api/mcp/tasks", {
				headers: { Authorization: `Bearer ${token}` },
				data: { label: "x".repeat(5_000) },
			});
		expect((await oversizedAdd(makeCredential().token)).status()).toBe(401);
		expect((await oversizedAdd(readGrant.token)).status()).toBe(403);
		expect((await oversizedAdd(selfGrant.token)).status()).toBe(413);
		expect(await oversizedStreamStatus(selfGrant.token)).toBe(413);
		// Next's filesystem lookup considers decoded paths, but the App Router must still match the API route.
		for (const path of ["/api/mcp/%74asks", "/api/%6Dcp/tasks", "/%61pi/mcp/tasks"]) {
			const alias = await anonymous.post(path, {
				headers: { Authorization: `Bearer ${selfGrant.token}` },
				data: { label: "Percent-encoded route probe" },
				maxRedirects: 0,
			});
			expect(alias.status(), path).toBe(404);
			expect(alias.headers()["content-security-policy"], path).toContain("'nonce-");
		}
		const credentials = await prisma.mcpTaskCredential.findMany({ where: { id: readGrant.id } });
		expect(credentials.map((credential) => credential.tokenHash === readGrant.tokenHash)).toEqual([true]);
		expect(
			(await anonymous.get("/api/mcp/tasks", { headers: { Authorization: `Bearer ${readGrant.tokenHash}` } })).status(),
		).toBe(401);

		const { tools } = await self.listTools();
		expect(tools.map((tool) => tool.name).sort()).toEqual(["add_task", "list_tasks"]);
		expect(tools.every((tool) => tool.inputSchema.type === "object")).toBe(true);
		expect(await listTasks(read)).toMatchObject({ structuredContent: { tasks: [], sharedTasks: [], assignees: [] } });
		expect(await addTask(read, { label: "Read-only write" })).toMatchObject({ isError: true });
		expect(await addTask(self, { sharedTaskId: presetId, assigneeId: userIds.approver })).toMatchObject({
			isError: true,
		});
		expect(await addTask(self, { sharedTaskId: presetId, assigneeId: null })).toMatchObject({ isError: true });
		expect(await addTask(assign, { sharedTaskId: foreignPreset })).toMatchObject({ isError: true });
		expect(await prisma.assignedTask.count({ where: { householdId } })).toBe(0);
		expect(await listTasks(assign)).toMatchObject({
			structuredContent: {
				sharedTasks: [{ id: presetId, label: "Move the bins" }],
				assignees: expect.arrayContaining([
					expect.objectContaining({ id: userIds.member }),
					{ id: unnamedMember.id, name: unnamedMember.email },
				]),
			},
		});

		const created = await addTask(self, { label: "Fold the towels" });
		expect(created.isError).toBeFalsy();
		expect(JSON.stringify(created).includes(selfGrant.token)).toBe(false);
		const { href, id } = created.structuredContent as { href: string; id: string };
		expect(href).toBe(`${BASE_URL}/${householdId}/tasks?userId=${userIds.member}#task-${id}`);
		expect(await prisma.assignedTask.findUnique({ where: { id }, include: { preset: true } })).toMatchObject({
			assignedById: userIds.member,
			assignedToId: userIds.member,
			status: "ACTIVE",
			isRecurring: false,
			preset: { isShared: false, showInQuickLog: false, approvalOverride: null },
		});
		const picked = await addTask(self, { sharedTaskId: presetId });
		expect(picked.structuredContent).toMatchObject({ assigneeId: userIds.member });
		const open = await addTask(assign, { sharedTaskId: presetId, assigneeId: null });
		expect(open.structuredContent).toMatchObject({ assigneeId: null });
		const assigned = await addTask(assign, { sharedTaskId: presetId, assigneeId: userIds.member });
		expect(assigned.structuredContent).toMatchObject({ assigneeId: userIds.member });

		const board = await listTasks(read);
		expect(board.structuredContent).toMatchObject({
			tasks: expect.arrayContaining([
				{
					id,
					href,
					assigneeId: userIds.member,
					group: "mine",
					label: "Fold the towels",
					assigneeLabel: "Morgan Member",
					state: "available",
					points: 3,
					progress: 0,
					target: 1,
				},
				expect.objectContaining({ assigneeId: null, group: "open", label: "Move the bins", points: 6 }),
			]),
		});
		const scheduledLabel = "Put the recycling out";
		const { presetId: scheduledPreset } = await createPreset({
			householdId,
			createdById: userIds.approver,
			label: scheduledLabel,
			bucket: "QUICK",
		});
		const opensAt = new Date(Date.now() - 60 * 60 * 1_000);
		const source = await prisma.assignedTask.create({
			data: {
				householdId,
				presetId: scheduledPreset,
				assignedById: userIds.approver,
				assignedAt: opensAt,
				cadenceEndsAt: opensAt,
				cadenceTarget: 1,
				cadenceIntervalMinutes: 1_440,
			},
		});
		const schedule = await prisma.taskSchedule.create({
			data: {
				sourceId: source.id,
				versions: {
					create: {
						firstPosition: 0,
						anchorPosition: 0,
						timeZone: "UTC",
						interval: 1_440,
						opensLocal: opensAt.toISOString().slice(0, 16),
					},
				},
			},
		});
		const occurrenceKey = { occurrenceScheduleId: schedule.id, schedulePosition: 0 };
		expect(await prisma.assignedTask.count({ where: occurrenceKey })).toBe(0);
		const scheduledBoard = await listTasks(read);
		const occurrence = await prisma.assignedTask.findFirstOrThrow({ where: occurrenceKey });
		expect(scheduledBoard.structuredContent).toMatchObject({
			tasks: expect.arrayContaining([
				expect.objectContaining({ id: occurrence.id, label: scheduledLabel, group: "open", state: "available" }),
			]),
		});

		const page = await memberContext.newPage();
		await Promise.all([page.waitForRequest((req) => new URL(req.url()).pathname === "/api/stream"), page.goto(href)]);
		const row = page.locator(`[id="task-${id}"]`);
		await expect(row).toContainText("Fold the towels");
		await expect(page.locator(`[id="task-${occurrence.id}"]`)).toContainText(scheduledLabel);
		await row.getByRole("button", { name: "Complete Fold the towels" }).click();
		await expect(row).toContainText("Awaiting approval");
		expect(await listTasks(read)).toMatchObject({
			structuredContent: {
				tasks: expect.arrayContaining([
					expect.objectContaining({ id, state: "awaitingApproval", progress: 1, points: 3 }),
				]),
			},
		});
		expect(await prisma.pointLog.findFirst({ where: { assignedTaskId: id } })).toMatchObject({
			userId: userIds.member,
			status: "PENDING",
			points: 3,
		});

		await prisma.householdMember.update({
			where: { householdId_userId: { householdId, userId: userIds.approver } },
			data: { role: "DOER" },
		});
		expect(await listTasks(assign)).toMatchObject({ structuredContent: { assignees: [] } });
		expect(await addTask(assign, { sharedTaskId: presetId, assigneeId: null })).toMatchObject({ isError: true });
		expect(await addTask(assign, { sharedTaskId: presetId, assigneeId: userIds.member })).toMatchObject({
			isError: true,
		});

		const revoke = { householdId, id: readGrant.id };
		expect((await credentialRequest(anonymous, "revoke", revoke)).status()).toBe(401);
		await credentialRequest(approver, "revoke", revoke);
		expect((await listTasks(read)).isError).toBeFalsy();
		expect((await credentialRequest(member, "revoke", revoke)).ok()).toBe(true);
		expect(await listTasks(read)).toMatchObject({ isError: true });
		expect((await credentialRequest(member, "issue", { ...issue, tokenHash: readGrant.tokenHash })).status()).toBe(409);

		const membership = { householdId, userId: userIds.member };
		await prisma.householdMember.delete({ where: { householdId_userId: membership } });
		expect(await listTasks(self)).toMatchObject({ isError: true });
		await prisma.householdMember.create({ data: { ...membership, role: "DOER" } });
		expect(await listTasks(self)).toMatchObject({ isError: true });
		expect(await addTask(self, { label: "Removed membership write" })).toMatchObject({ isError: true });
	} finally {
		await Promise.all(clients.map((client) => client.close()));
		await memberContext.close();
		await approver.dispose();
	}
});
