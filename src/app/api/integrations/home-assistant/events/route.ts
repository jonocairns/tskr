import { z } from "zod";
import {
	digestHomeAssistantCredential,
	getHomeAssistantCredential,
	ingestHomeAssistantEvent,
} from "@/server/homeAssistant";

const maxBodyBytes = 4096;
const eventSchema = z.strictObject({
	eventId: z
		.string()
		.min(1)
		.max(200)
		.refine((value) => value.trim().length > 0),
});
const response = (body: object, status: number) =>
	Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const invalidEvent = { ok: false, error: "Invalid event", status: 400 } as const;

const readEvent = async (request: Request) => {
	const reader = request.body?.getReader();
	if (!reader) return invalidEvent;

	const buffer = new Uint8Array(maxBodyBytes);
	let size = 0;
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			if (size + value.byteLength > maxBodyBytes) {
				await reader.cancel();
				return { ok: false, error: "Event body too large", status: 413 } as const;
			}
			buffer.set(value, size);
			size += value.byteLength;
		}
		const body: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, size)));
		const event = eventSchema.safeParse(body);
		return event.success ? ({ ok: true, eventId: event.data.eventId } as const) : invalidEvent;
	} catch {
		return invalidEvent;
	} finally {
		reader.releaseLock();
	}
};

export const POST = async (request: Request) => {
	const credential = getHomeAssistantCredential(request.headers.get("authorization"));
	if (!credential) return response({ error: "Invalid or revoked credential" }, 401);

	const event = await readEvent(request);
	if (!event.ok) return response({ error: event.error }, event.status);

	try {
		const result = await ingestHomeAssistantEvent(digestHomeAssistantCredential(credential), event.eventId);
		switch (result.outcome) {
			case "created":
				return response({ taskId: result.taskId, replayed: false }, 201);
			case "replay":
				return response({ taskId: result.taskId, replayed: true }, 200);
			case "unauthorized":
				return response({ error: "Invalid or revoked credential" }, 401);
			case "forbidden":
				return response({ error: "Approver access required" }, 403);
			case "unavailable":
				return response({ error: "Configured task or assignee is unavailable" }, 409);
		}
	} catch {
		// Request headers, body, and error details may contain credentials or caller data.
		console.error("[home-assistant] Event transaction failed");
		return response({ error: "Unable to process event" }, 500);
	}
};
