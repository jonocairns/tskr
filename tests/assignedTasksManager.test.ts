/** @jest-environment jsdom */

jest.mock("@/components/task-actions/presetIcons", () => ({ PresetIconGlyph: () => null }));
jest.mock("next/navigation", () => ({ useRouter: () => ({ refresh: jest.fn() }) }));
jest.mock("@/hooks/useToast", () => ({ useToast: () => ({ toast: jest.fn() }) }));
jest.mock("@/lib/i18nClient", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock("@/lib/trpc/react", () => ({
	trpc: {
		assignedTasks: {
			update: {
				useMutation: (options: typeof mockUpdateOptions) => {
					mockUpdateOptions = options;
					return { mutate: jest.fn(), isPending: mockUpdatePending };
				},
			},
			delete: {
				useMutation: (options: typeof mockDeleteOptions) => {
					mockDeleteOptions = options;
					return { mutate: jest.fn(), isPending: false };
				},
			},
		},
	},
}));

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { AssignedTasksManager } from "@/components/AssignedTasksManager";

type UpdateResult = {
	assignedTask: {
		assignedToId: string | null;
		cadenceTarget: number;
		cadenceIntervalMinutes: number;
		isRecurring: boolean;
	};
};
let mockUpdateOptions: { onSuccess: (result: UpdateResult, variables: { id: string }) => void };
let mockUpdatePending = false;
type DeleteContext = { removedTask?: unknown };
let mockDeleteOptions: {
	onMutate: (variables: { id: string }) => Promise<DeleteContext>;
	onError: (error: Error, variables: { id: string }, context: DeleteContext | undefined) => void;
};

afterEach(() => {
	mockUpdatePending = false;
});

const nextFrame = () => act(async () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
const pressEscape = () =>
	act(async () => {
		(document.activeElement ?? document.body).dispatchEvent(
			new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
		);
	});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

Object.defineProperty(globalThis, "ResizeObserver", {
	configurable: true,
	value: class {
		observe = () => undefined;
		unobserve = () => undefined;
		disconnect = () => undefined;
	},
});

const makeTask = (id: string, cadenceTarget: number, assigneeId: string | null = null) => ({
	id,
	presetId: `preset-${id}`,
	presetLabel: `Task ${id}`,
	iconKey: null,
	points: 3,
	assigneeId,
	assigneeName: assigneeId === "approver" ? "Alex" : null,
	assigneeEmail: assigneeId === "member" ? "sam@example.com" : null,
	cadenceTarget,
	cadenceIntervalMinutes: 10080,
	isRecurring: true,
	assignedAt: new Date(2026, 0, id === "a" ? 2 : 1).toISOString(),
	progress: { completed: 0, target: cadenceTarget, isRecurring: true },
	cycleState: "open" as const,
});

// React tracks input values itself, so set through the native setter before dispatching.
const typeInto = (input: HTMLInputElement, value: string) => {
	Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
	input.dispatchEvent(new Event("input", { bubbles: true }));
};

const setup = () => {
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	const render = async (tasks: ReturnType<typeof makeTask>[]) =>
		act(async () =>
			root.render(
				createElement(AssignedTasksManager, {
					householdId: "home",
					currentUserId: "approver",
					initialTasks: tasks,
					members: [
						{ id: "approver", name: "Alex", email: null },
						{ id: "member", name: null, email: "sam@example.com" },
					],
				}),
			),
		);
	// The sheet is portalled to the body, outside the container.
	const card = (id: string) => container.querySelector<HTMLButtonElement>(`[data-task-id="${id}"]`);
	const target = () => document.querySelector<HTMLInputElement>("#edit-target");
	const dialog = (role = "dialog") => document.querySelector(`[role=${role}]`);
	const buttonNamed = (name: string) =>
		Array.from(document.querySelectorAll("button")).find((button) => button.textContent === name);
	const groupLabels = () =>
		Array.from(container.querySelectorAll("section h3")).map((heading) => heading.firstChild?.textContent);
	const open = async (id: string) => act(async () => card(id)?.click());
	const cleanup = async () => {
		await act(async () => root.unmount());
		container.remove();
	};
	return { render, card, target, dialog, buttonNamed, groupLabels, open, cleanup };
};

test("groups tasks as Yours, Open, then other members", async () => {
	const { render, groupLabels, card, cleanup } = setup();
	try {
		await render([makeTask("a", 1, "member"), makeTask("b", 1), makeTask("c", 1, "approver")]);
		expect(groupLabels()).toEqual(["Yours", "Open", "sam@example.com"]);
		expect(card("a")?.getAttribute("aria-label")).toBe("Edit {{task}}");
	} finally {
		await cleanup();
	}
});

test("a server refresh while editing keeps the unsaved draft", async () => {
	const { render, open, target, cleanup } = setup();
	try {
		await render([makeTask("a", 1), makeTask("b", 1)]);
		await open("a");
		await act(async () => typeInto(target() as HTMLInputElement, "3"));
		expect(target()?.value).toBe("3");

		// A refresh (e.g. after another save) brings server-side changes for other tasks.
		await render([makeTask("a", 1), makeTask("b", 2)]);
		expect(target()?.value).toBe("3");
	} finally {
		await cleanup();
	}
});

test("the per-period field can be cleared while retyping and clamps to 1 on blur", async () => {
	const { render, open, target, cleanup } = setup();
	try {
		await render([makeTask("a", 2)]);
		await open("a");
		const input = target() as HTMLInputElement;
		await act(async () => typeInto(input, ""));
		expect(target()?.value).toBe("");
		await act(async () => {
			input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
		});
		expect(target()?.value).toBe("1");
	} finally {
		await cleanup();
	}
});

test("cancelling with unsaved changes asks before discarding them", async () => {
	const { render, open, target, dialog, buttonNamed, cleanup } = setup();
	try {
		await render([makeTask("a", 1)]);
		await open("a");
		await act(async () => buttonNamed("Cancel")?.click());
		// Nothing changed, so the sheet just closes.
		expect(dialog()).toBeNull();

		await open("a");
		await act(async () => typeInto(target() as HTMLInputElement, "4"));
		await act(async () => buttonNamed("Cancel")?.click());
		expect(dialog("alertdialog")?.textContent).toContain("Discard changes?");
		await act(async () => buttonNamed("Keep editing")?.click());
		expect(dialog("alertdialog")).toBeNull();
		expect(target()?.value).toBe("4");

		await act(async () => buttonNamed("Cancel")?.click());
		await act(async () => buttonNamed("Discard")?.click());
		expect(dialog()).toBeNull();
	} finally {
		await cleanup();
	}
});

test("saving closes the sheet and moves the task to its new assignee's group", async () => {
	const { render, open, dialog, groupLabels, cleanup } = setup();
	const result = {
		assignedTask: { assignedToId: "approver", cadenceTarget: 1, cadenceIntervalMinutes: 10080, isRecurring: true },
	};
	try {
		await render([makeTask("a", 1)]);
		expect(groupLabels()).toEqual(["Open"]);
		await open("a");
		await act(async () => mockUpdateOptions.onSuccess(result, { id: "a" }));
		expect(dialog()).toBeNull();
		expect(groupLabels()).toEqual(["Yours"]);
	} finally {
		await cleanup();
	}
});

test("a refresh that changes the open task doesn't count as an unsaved change", async () => {
	const { render, open, dialog, buttonNamed, cleanup } = setup();
	try {
		await render([makeTask("a", 1)]);
		await open("a");
		// Someone else changes the task while its sheet is open.
		await render([makeTask("a", 2)]);
		await act(async () => buttonNamed("Cancel")?.click());
		expect(dialog("alertdialog")).toBeNull();
		expect(dialog()).toBeNull();
	} finally {
		await cleanup();
	}
});

test("a save finishing for another task leaves the open sheet alone", async () => {
	const { render, open, target, dialog, cleanup } = setup();
	const result = {
		assignedTask: { assignedToId: null, cadenceTarget: 1, cadenceIntervalMinutes: 10080, isRecurring: true },
	};
	try {
		await render([makeTask("a", 1), makeTask("b", 1)]);
		await open("b");
		await act(async () => typeInto(target() as HTMLInputElement, "5"));
		await act(async () => mockUpdateOptions.onSuccess(result, { id: "a" }));
		expect(dialog()).not.toBeNull();
		expect(target()?.value).toBe("5");
	} finally {
		await cleanup();
	}
});

test("the sheet can't be closed while a save is in progress", async () => {
	const { render, open, target, dialog, buttonNamed, cleanup } = setup();
	try {
		await render([makeTask("a", 1)]);
		await open("a");
		await act(async () => typeInto(target() as HTMLInputElement, "3"));
		mockUpdatePending = true;
		await render([makeTask("a", 1)]);
		expect(buttonNamed("Cancel")?.disabled).toBe(true);
		await pressEscape();
		expect(dialog("alertdialog")).toBeNull();
		expect(dialog()).not.toBeNull();
	} finally {
		await cleanup();
	}
});

test("Keep editing returns focus to where it was in the sheet", async () => {
	const { render, open, target, dialog, buttonNamed, cleanup } = setup();
	try {
		await render([makeTask("a", 1)]);
		await open("a");
		const input = target() as HTMLInputElement;
		await act(async () => typeInto(input, "3"));
		await act(async () => input.focus());
		await pressEscape();
		expect(dialog("alertdialog")?.textContent).toContain("Discard changes?");
		await act(async () => buttonNamed("Keep editing")?.click());
		await nextFrame();
		await nextFrame();
		expect(document.activeElement).toBe(target());
	} finally {
		await cleanup();
	}
});

test("a failed removal puts back only the removed task", async () => {
	const { render, card, cleanup } = setup();
	try {
		await render([makeTask("a", 1), makeTask("b", 1)]);
		let context: DeleteContext | undefined;
		await act(async () => {
			context = await mockDeleteOptions.onMutate({ id: "a" });
		});
		expect(card("a")).toBeNull();
		// A refresh lands before the removal fails, and must not be undone by the rollback.
		await render([makeTask("b", 1, "member")]);
		await act(async () => mockDeleteOptions.onError(new Error("nope"), { id: "a" }, context));
		expect(card("a")).not.toBeNull();
		expect(card("b")?.closest("section")?.querySelector("h3")?.firstChild?.textContent).toBe("sam@example.com");
	} finally {
		await cleanup();
	}
});
