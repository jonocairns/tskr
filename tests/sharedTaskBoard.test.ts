/** @jest-environment jsdom */

jest.mock("@/components/task-actions/presetIcons", () => ({ PresetIconGlyph: () => null }));
jest.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mockRefresh }) }));
jest.mock("@/hooks/useToast", () => ({ useToast: () => ({ toast: mockToast }) }));
jest.mock("@/lib/i18nClient", () => ({
	useTranslation: () => ({
		t: (key: string, params: Record<string, unknown> = {}) =>
			key.replace(/\{\{(\w+)\}\}/g, (_, name) => String(params[name])),
	}),
}));
jest.mock("@/components/task-actions/Context", () => ({
	useTaskActions: () => ({ householdId: "home", currentUserRole: mockRole }),
}));
jest.mock("@/lib/trpc/react", () => ({
	trpc: {
		useUtils: () => ({ logs: { invalidate: mockInvalidateLogs } }),
		logs: {
			updateStatus: {
				useMutation: () => ({ mutate: mockRevert, isPending: false }),
			},
		},
		assignedTasks: {
			complete: {
				useMutation: (options: typeof mockCompletionOptions) => {
					mockCompletionOptions = options;
					return { mutate: mockComplete, isPending: false };
				},
			},
		},
		presets: {
			usage: {
				useQuery: (input: unknown, options: unknown) => {
					mockUsageQuery(input, options);
					return mockUsage;
				},
			},
		},
	},
}));

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { type AssignedTaskEntry, AssignedTaskQueue } from "@/components/AssignedTaskQueue";
import { AssignedTaskTable } from "@/components/AssignedTaskTable";
import { PresetDeleteDialog } from "@/components/task-actions/PresetDeleteDialog";

const mockComplete = jest.fn();
const mockRefresh = jest.fn();
const mockToast = jest.fn();
const mockUsageQuery = jest.fn();
const mockDelete = jest.fn();
let mockRole = "APPROVER";
const mockRevert = jest.fn();
const mockInvalidateLogs = jest.fn();
let mockCompletionOptions: {
	onSuccess: (result: { entry: { id: string; status: string } }) => void;
	onError: (error: { message: string; data: { code: string } }) => void;
};
let mockUsage = {
	data: {
		tasks: [
			{ preset: { label: "Bins" }, assignedTo: { name: "Sam", email: null } },
			{ preset: { label: "Vacuum lounge" }, assignedTo: null },
		],
	},
	isFetching: false,
	isPending: false,
	isError: false,
	refetch: jest.fn(),
};
let container: HTMLDivElement;
let root: Root;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const entry = (group: AssignedTaskEntry["group"], overrides: Partial<AssignedTaskEntry> = {}) => ({
	id: group,
	assignedToOther: group === "others",
	group,
	label: group,
	assigneeLabel: "Sam",
	state: "available" as const,
	pendingCompleters: [],
	presetId: "preset",
	iconKey: null,
	bucket: "QUICK" as const,
	points: 3,
	assignedAt: "2024-01-01T00:00:00.000Z",
	cadenceTarget: 1,
	cadenceIntervalMinutes: 10080,
	isRecurring: true,
	progress: 0,
	dueOn: null,
	nextResetAt: null,
	...overrides,
});
const renderBoard = async (entries: AssignedTaskEntry[], doneThisWeek = 0) =>
	act(async () =>
		root.render(
			createElement(AssignedTaskQueue, {
				entries,
				doneThisWeek,
				householdId: "home",
				timeZone: "UTC",
				dateFormat: "DMY",
				timeFormat: "H24",
			}),
		),
	);
const button = (label: string) => {
	const found = Array.from(document.querySelectorAll("button")).find(
		(element) => element.getAttribute("aria-label") === label || element.textContent === label,
	);
	if (!found) throw new Error(`Missing button: ${label}`);
	return found;
};
const click = async (label: string) => act(async () => button(label).click());
const renderDelete = async () =>
	act(async () =>
		root.render(
			createElement(PresetDeleteDialog, {
				presetId: "preset",
				label: "Bins",
				onDelete: mockDelete,
				// biome-ignore lint/correctness/noChildrenProp: React requires the component's mandatory children prop in createElement.
				children: createElement("button", { type: "button" }, "Delete preset"),
			}),
		),
	);

beforeEach(() => {
	jest.clearAllMocks();
	mockRole = "APPROVER";
	mockUsage = {
		...mockUsage,
		data: {
			tasks: [
				{ preset: { label: "Bins" }, assignedTo: { name: "Sam", email: null } },
				{ preset: { label: "Vacuum lounge" }, assignedTo: null },
			],
		},
		isFetching: false,
		isPending: false,
		isError: false,
	};
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
});
afterEach(async () => {
	await act(async () => root.unmount());
	container.remove();
});

test("own and Open tasks complete in one tap; someone else's task requires confirmation", async () => {
	await renderBoard([entry("mine"), entry("open"), entry("others")]);
	await click("Complete mine");
	await click("Complete open");
	expect(mockComplete.mock.calls).toEqual([
		[{ householdId: "home", id: "mine" }],
		[{ householdId: "home", id: "open" }],
	]);
	await click("Complete others");
	expect(mockComplete).toHaveBeenCalledTimes(2);
	expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("assigned to Sam");
	await click("Cancel");
	expect(mockComplete).toHaveBeenCalledTimes(2);
	await click("Complete others");
	await act(async () => {
		const confirm = document.querySelector<HTMLButtonElement>('[role="alertdialog"] button:last-child');
		if (!confirm) throw new Error("Missing confirmation");
		confirm.click();
	});
	expect(mockComplete).toHaveBeenLastCalledWith({ householdId: "home", id: "others" });
});

test("pending rows name the completers, have no complete button, and stale completions show the server message and refresh", async () => {
	await renderBoard([
		entry("open", {
			state: "awaitingApproval",
			pendingCompleters: [
				{ name: "Alex", isViewer: false },
				{ name: "Morgan", isViewer: true },
			],
			progress: 1,
		}),
	]);
	expect(container.textContent).toContain("Awaiting approval");
	expect(container.textContent).toContain("Done by Alex, you");
	expect(container.querySelector('button[aria-label="Complete open"]')).toBeNull();
	await act(async () =>
		mockCompletionOptions.onError({
			message: "Task already completed for this cadence",
			data: { code: "BAD_REQUEST" },
		}),
	);
	expect(mockToast).toHaveBeenCalledWith(
		expect.objectContaining({ description: "Task already completed for this cadence" }),
	);
	expect(mockRefresh).toHaveBeenCalledTimes(1);
});

test("rows show only the facts that apply: assignee for others, cadence, dots above one, and the due day", async () => {
	const today = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
	const tomorrow = new Date(today.getTime() + 24 * 60 * 60 * 1000);
	await renderBoard([
		entry("mine", { label: "Bins", dueOn: today.toISOString() }),
		entry("open", { label: "Plants", cadenceTarget: 3, progress: 1, dueOn: tomorrow.toISOString() }),
		entry("others", { label: "Garage", isRecurring: false, cadenceTarget: 10, progress: 4 }),
	]);
	const rows = Array.from(container.querySelectorAll("li"));
	expect(rows.map((row) => row.textContent)).toEqual([
		"BinsWeeklyDue today+33 points",
		"PlantsWeeklyDue tomorrow+33 points",
		expect.stringMatching(/^GarageSamOne-off4\/10\+33 points/),
	]);
	expect(rows[0]?.querySelector(".text-amber-700")?.textContent).toBe("Due today");
	expect(rows[1]?.querySelector(".text-amber-700")).toBeNull();
	expect(rows[0]?.querySelector('[role="img"]')).toBeNull();
	expect(rows[1]?.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("1 of 3 done");
	expect(rows[1]?.querySelectorAll('[role="img"] > span')).toHaveLength(3);
	expect(rows[2]?.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("4 of 10 done");
	expect(container.querySelector("h3")?.textContent).toBe("Yours1");
});

test("the due day turns amber early when more completions remain than days left", async () => {
	const today = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
	const inDays = (days: number) => new Date(today.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
	await renderBoard([
		// Two days left (today and tomorrow) with three to go.
		entry("mine", { id: "behind", label: "Behind", cadenceTarget: 3, progress: 0, dueOn: inDays(1) }),
		// Three days left with three to go: one a day still keeps up.
		entry("mine", { id: "on-pace", label: "On pace", cadenceTarget: 3, progress: 0, dueOn: inDays(2) }),
	]);
	const rows = Array.from(container.querySelectorAll("li"));
	expect(rows[0]?.querySelector(".text-amber-700")?.textContent).toBe("Due tomorrow");
	expect(rows[1]?.querySelector(".text-amber-700")).toBeNull();
});

test("completion toasts offer Undo, which reverts the new log once", async () => {
	await renderBoard([entry("mine")]);
	await act(async () => mockCompletionOptions.onSuccess({ entry: { id: "log-1", status: "APPROVED" } }));
	const toastArgs = mockToast.mock.calls.at(-1)?.[0];
	expect(toastArgs).toMatchObject({ title: "Task completed", variant: "success" });
	toastArgs.action.props.onClick();
	toastArgs.action.props.onClick();
	expect(mockRevert.mock.calls).toEqual([[{ id: "log-1", action: "revert" }]]);
	expect(mockInvalidateLogs).toHaveBeenCalled();
});

test("cards describe themselves with their facts, and pending cards are not buttons", async () => {
	await renderBoard([
		entry("mine", { label: "Bins" }),
		entry("open", {
			label: "Laundry",
			state: "awaitingApproval",
			pendingCompleters: [{ name: "Alex", isViewer: false }],
		}),
	]);
	const card = button("Complete Bins");
	const description = (card.getAttribute("aria-describedby") ?? "")
		.split(" ")
		.map((id) => document.getElementById(id)?.textContent)
		.join(", ");
	expect(description).toBe("Weekly, 3 points");
	expect(container.querySelectorAll("li button")).toHaveLength(1);
	expect(container.querySelectorAll("li")[1]?.textContent).toContain("Done by Alex");
});

test("long others sections start collapsed and done links also work on an empty board", async () => {
	await renderBoard(Array.from({ length: 6 }, (_, index) => entry("others", { id: String(index) })));
	expect(container.querySelector("details")?.open).toBe(false);
	await renderBoard([], 2);
	expect(container.querySelector('a[href*="tab=done"]')?.getAttribute("href")).toBe(
		"/home/tasks?tab=done&userId=all&preset=calendarWeek",
	);
	expect(container.querySelector('a[href*="tab=done"]')?.textContent).toBe("2 done this week →");
	await renderBoard([], 0);
	expect(container.querySelector('a[href*="tab=done"]')).toBeNull();
	expect(container.querySelector("a")?.getAttribute("href")).toBe("/home/tasks?userId=all");
	expect(container.querySelector("a")?.textContent).toBe("All tasks →");
});

test("preset deletion loads usage only when opened by an approver and names assigned and Open tasks", async () => {
	await renderDelete();
	expect(mockUsageQuery).toHaveBeenLastCalledWith({ householdId: "home", id: "preset" }, { enabled: false });
	await click("Delete preset");
	expect(mockUsageQuery).toHaveBeenLastCalledWith({ householdId: "home", id: "preset" }, { enabled: true });
	expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
		"Tasks using it are removed from the list: Bins (Sam), Vacuum lounge (Open)",
	);
	expect(document.querySelector('[role="alertdialog"] h2')?.textContent).toBe(
		"Delete from Quick log and the task list?",
	);
	await click("Delete");
	expect(mockDelete).toHaveBeenCalledTimes(1);
});

test("preset deletion waits for usage, with retry on failure, while doers do not query usage", async () => {
	mockUsage = { ...mockUsage, isFetching: true, isPending: true };
	await renderDelete();
	await click("Delete preset");
	expect(button("Delete").disabled).toBe(true);
	mockUsage = { ...mockUsage, isFetching: false, isPending: false, isError: true };
	await renderDelete();
	expect(button("Delete").disabled).toBe(true);
	await click("Retry");
	expect(mockUsage.refetch).toHaveBeenCalledTimes(1);
	await click("Cancel");
	mockRole = "DOER";
	await renderDelete();
	await click("Delete preset");
	expect(mockUsageQuery).toHaveBeenLastCalledWith({ householdId: "home", id: "preset" }, { enabled: false });
	expect(button("Delete").disabled).toBe(false);
});

test("quick-log deletion keeps its short title when there are no current tasks", async () => {
	mockUsage = { ...mockUsage, data: { tasks: [] } };
	await renderDelete();
	await click("Delete preset");
	expect(document.querySelector('[role="alertdialog"] h2')?.textContent).toBe("Delete from Quick log?");
});

test("a selected member's long To do list is expanded", async () => {
	await act(async () =>
		root.render(
			createElement(AssignedTaskTable, {
				entries: Array.from({ length: 6 }, (_, index) => entry("others", { id: String(index) })),
				householdId: "home",
				timeZone: "UTC",
				dateFormat: "DMY",
				timeFormat: "H24",
				collapseOthers: false,
			}),
		),
	);
	expect(container.querySelector("details")).toBeNull();
	expect(container.querySelectorAll('button[aria-label="Complete others"]')).toHaveLength(6);
});

test("selected member heading keeps completion confirmation relative to the viewer", async () => {
	await act(async () =>
		root.render(
			createElement(AssignedTaskTable, {
				householdId: "home",
				entries: [entry("mine", { assignedToOther: true })],
				mineLabel: "Sam",
				timeZone: "UTC",
				dateFormat: "DMY",
				timeFormat: "H24",
			}),
		),
	);
	expect(container.textContent).toContain("Sam");
	expect(container.textContent).not.toContain("Assigned to");
	expect(container.textContent).not.toContain("Yours");
	await click("Complete mine");
	expect(mockComplete).not.toHaveBeenCalled();
	expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("assigned to Sam");
	await click("Cancel");
});

test("the due text and its amber read one clock, even across midnight", async () => {
	const RealDate = Date;
	// Every bare clock read flips between the last millisecond of Saturday and the first of Sunday.
	const reads = [RealDate.parse("2026-12-05T23:59:59.999Z"), RealDate.parse("2026-12-06T00:00:00.000Z")];
	let calls = 0;
	class FlippingDate extends RealDate {
		constructor(...args: [] | [string | number | Date]) {
			if (args.length === 0) super(reads[calls++ % 2]);
			else super(args[0]);
		}
	}
	globalThis.Date = FlippingDate as DateConstructor;
	try {
		await renderBoard([entry("mine", { label: "Bins", dueOn: "2026-12-06T00:00:00.000Z" })]);
	} finally {
		globalThis.Date = RealDate;
	}
	const row = container.querySelector("li");
	const saysToday = row?.textContent?.includes("Due today") ?? false;
	expect(saysToday || row?.textContent?.includes("Due tomorrow")).toBe(true);
	expect(Boolean(row?.querySelector(".text-amber-700"))).toBe(saysToday);
});
