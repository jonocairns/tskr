import { z } from "zod";
import { readBoundedJson } from "@/lib/http/readBoundedJson";
import {
	digestHomeAssistantCredential,
	getAuthorizedHomeAssistantIntegration,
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
const rejectCredential = (outcome: "unauthorized" | "forbidden") =>
	outcome === "forbidden"
		? response({ error: "Approver access required" }, 403)
		: response({ error: "Invalid or revoked credential" }, 401);

export const POST = async (request: Request) => {
	const credential = getHomeAssistantCredential(request.headers.get("authorization"));
	if (!credential) return rejectCredential("unauthorized");

	try {
		const digest = digestHomeAssistantCredential(credential);
		const auth = await getAuthorizedHomeAssistantIntegration(digest);
		if (auth.outcome !== "authorized") return rejectCredential(auth.outcome);
		const body = await readBoundedJson(request, maxBodyBytes);
		if (body.status === 413) return response({ error: "Event body too large" }, 413);
		const event = eventSchema.safeParse(body.status === 200 ? body.body : null);
		if (!event.success) return response({ error: "Invalid event" }, 400);
		const result = await ingestHomeAssistantEvent(digest, event.data.eventId);
		switch (result.outcome) {
			case "created":
				return response({ taskId: result.taskId, replayed: false }, 201);
			case "replay":
				return response({ taskId: result.taskId, replayed: true }, 200);
			case "unauthorized":
			case "forbidden":
				return rejectCredential(result.outcome);
			case "unavailable":
				return response({ error: "Configured task or assignee is unavailable" }, 409);
		}
	} catch {
		// Request headers, body, and error details may contain credentials or caller data.
		console.error("[home-assistant] Event transaction failed");
		return response({ error: "Unable to process event" }, 500);
	}
};
