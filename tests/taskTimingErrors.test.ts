import { TRPCClientError } from "@trpc/client";
import { appErrorCodes, isTaskTimingErrorCode } from "@/lib/appErrorCodes";
import { getAppErrorCode, getErrorMessage } from "@/lib/appErrors";

// superjson ships as an ES module that this Jest setup does not transform. The envelope is all the formatter needs.
jest.mock("superjson", () => ({
	__esModule: true,
	default: {
		serialize: (json: unknown) => ({ json }),
		deserialize: ({ json }: { json: unknown }) => json,
	},
}));
jest.mock("@/lib/auth", () => ({ getAuthSession: jest.fn(async () => null) }));
jest.mock("@/lib/households", () => ({ getHouseholdMembership: jest.fn() }));
jest.mock("@/lib/sessionValidation", () => ({ validateSessionExpiry: jest.fn() }));

const t = (key: string) => key;
const generic = ["INVALID_INPUT", "INTERNAL_SERVER_ERROR", "NOT_FOUND", "FORBIDDEN", "CONFLICT"];
const clientError = (message: string, data: Record<string, unknown>) =>
	new TRPCClientError(message, { result: { error: { message, code: -32600, data } } });

// Load the real error formatter as production does: the sanitiser reads NODE_ENV when its module loads.
const respondInProduction = async () => {
	const restore = jest.replaceProperty(process, "env", { ...process.env, NODE_ENV: "production" });
	try {
		let response: Promise<Response> | undefined;
		jest.isolateModules(() => {
			const { router, publicProcedure } = require("@/server/trpc") as typeof import("@/server/trpc");
			const { timingError } = require("@/server/taskTimingErrors") as typeof import("@/server/taskTimingErrors");
			const { fetchRequestHandler } =
				require("@trpc/server/adapters/fetch") as typeof import("@trpc/server/adapters/fetch");
			const appRouter = router({
				order: publicProcedure.query(() => {
					throw timingError("TASK_TIMING_ORDER", "Check the order of the task times.");
				}),
			});
			response = fetchRequestHandler({
				endpoint: "/trpc",
				req: new Request("http://localhost/trpc/order"),
				router: appRouter,
				createContext: () => ({
					session: null,
					sessionTimestamps: { iat: undefined, lastActivity: undefined },
					req: undefined,
				}),
				onError: () => {},
			});
		});
		if (!response) throw new Error("Expected a response");
		const body = (await (await response).json()) as {
			error: { json: { message: string; data: Record<string, unknown> } };
		};
		return body.error.json;
	} finally {
		restore.restore();
	}
};

test("every timing reason has its own copy", () => {
	const timingCodes = appErrorCodes.filter(isTaskTimingErrorCode);
	expect(timingCodes.length).toBeGreaterThan(10);
	for (const code of timingCodes) {
		const message = getErrorMessage(null, t, code);
		expect(generic).not.toContain(message);
		expect(message).not.toMatch(/^[A-Z_]+$/);
	}
	expect(isTaskTimingErrorCode("TASK_OCCURRENCE_CHANGED")).toBe(false);
	expect(isTaskTimingErrorCode("INVALID_INPUT")).toBe(false);
});

test("the form reads the reason from the code once production has replaced the message", async () => {
	const { message, data } = await respondInProduction();
	expect(message).toBe("Invalid request");
	expect(data).toMatchObject({ code: "BAD_REQUEST", appErrorCode: "TASK_TIMING_ORDER" });

	const error = clientError(message, data);
	expect(getAppErrorCode(error)).toBe("TASK_TIMING_ORDER");
	expect(getErrorMessage(error, t)).toBe("Check the order of the task times.");
});

test("a failure without a timing reason falls back to generic copy, never the sanitised text", () => {
	const missing = clientError("Resource not found", { code: "NOT_FOUND", appErrorCode: "NOT_FOUND" });
	expect(isTaskTimingErrorCode(getAppErrorCode(missing))).toBe(false);
	expect(getErrorMessage(missing, t)).toBe("NOT_FOUND");
	const invalid = clientError("Invalid request", { code: "BAD_REQUEST" });
	expect(getErrorMessage(invalid, t)).toBe("INVALID_INPUT");
	expect(getAppErrorCode(new TypeError("Failed to fetch"))).toBeNull();
});
