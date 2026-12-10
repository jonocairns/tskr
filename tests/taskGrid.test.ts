/** @jest-environment jsdom */

jest.mock("@/components/task-actions/presetIcons", () => ({ PresetIconGlyph: () => null }));
jest.mock("@/components/task-actions/PresetDeleteDialog", () => ({
	PresetDeleteDialog: ({ children }: { children: unknown }) => children,
}));
jest.mock("@/lib/i18nClient", () => {
	const resources: Record<string, string> = jest.requireActual("@/locales/en/translation.json");
	return {
		useTranslation: () => ({
			t: (key: string, options?: Record<string, unknown>) => {
				const pluralKey =
					typeof options?.count === "number" ? `${key}_${options.count === 1 ? "one" : "other"}` : undefined;
				const template = (pluralKey && resources[pluralKey]) ?? resources[key] ?? key;
				return template.replace(/{{(\w+)}}/g, (_match, name: string) => String(options?.[name] ?? ""));
			},
		}),
	};
});

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { TaskGrid } from "@/components/task-actions/TaskGrid";
import type { PresetOption } from "@/components/task-actions/types";
import { selectUsualPresets } from "@/components/task-actions/utils";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const makePresets = (count: number): PresetOption[] =>
	Array.from({ length: count }, (_, index) => ({
		id: `task-${index + 1}`,
		label: `Task ${index + 1}`,
		bucket: "QUICK",
		templateKey: null,
		iconKey: null,
		isShared: true,
		sortOrder: index,
	}));

type GridProps = Parameters<typeof TaskGrid>[0];

const renderGrid = async (props: Partial<GridProps> & { presetOptions: PresetOption[] }) => {
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	const render = (next: Partial<GridProps>) =>
		act(async () =>
			root.render(
				createElement(TaskGrid, {
					filteredPresets: props.presetOptions,
					usualPresets: [],
					isFiltering: false,
					expanded: false,
					onExpandedChange: jest.fn(),
					disabled: false,
					onTaskClick: jest.fn(),
					...props,
					...next,
				}),
			),
		);
	await render({});
	return { container, render, unmount: () => act(async () => root.unmount()) };
};

// Tiles hidden on phones carry max-sm:hidden on themselves or an ancestor.
const phoneVisibleTiles = (container: HTMLElement) =>
	Array.from(container.querySelectorAll<HTMLButtonElement>('button[aria-label^="Log "]'))
		.filter((tile) => !tile.closest(".max-sm\\:hidden"))
		.map((tile) => tile.textContent?.replace(/\+\d+$/, ""));
const disclosure = (container: HTMLElement) => container.querySelector<HTMLButtonElement>("button[aria-expanded]");

test("phones show the usual tasks, then reveal every task in saved order", async () => {
	const presets = makePresets(26);
	const usualPresets = selectUsualPresets(presets, ["task-20", "task-3"]);
	const { container, render, unmount } = await renderGrid({ presetOptions: presets, usualPresets });

	expect(usualPresets.map((task) => task.id)).toEqual(["task-3", "task-20"]);
	expect(container.textContent).toContain("Your usual");
	expect(phoneVisibleTiles(container)).toEqual(["Task 3", "Task 20"]);
	expect(disclosure(container)?.textContent).toBe("Show all 26 tasks");
	expect(disclosure(container)?.getAttribute("aria-expanded")).toBe("false");

	await render({ expanded: true });
	// The usual tasks stay put and also appear in the full list.
	expect(phoneVisibleTiles(container)).toEqual(["Task 3", "Task 20", ...presets.map((task) => task.label)]);
	expect(container.textContent).toContain("All tasks");
	expect(disclosure(container)?.textContent).toBe("Show fewer");
	expect(disclosure(container)?.getAttribute("aria-expanded")).toBe("true");
	await unmount();
});

test("without recent logs, phones show the first four tasks in saved order", async () => {
	const presets = makePresets(6);
	const { container, unmount } = await renderGrid({ presetOptions: presets });

	expect(container.textContent).not.toContain("Your usual");
	expect(phoneVisibleTiles(container)).toEqual(["Task 1", "Task 2", "Task 3", "Task 4"]);
	expect(disclosure(container)?.textContent).toBe("Show all 6 tasks");
	await unmount();
});

test("no disclosure or usual section when every task fits", async () => {
	const presets = makePresets(4);
	const { container, unmount } = await renderGrid({ presetOptions: presets, usualPresets: presets.slice(0, 2) });

	expect(container.textContent).not.toContain("Your usual");
	expect(phoneVisibleTiles(container)).toEqual(["Task 1", "Task 2", "Task 3", "Task 4"]);
	expect(disclosure(container)).toBeNull();
	await unmount();
});

test("a search covers every task, even while collapsed", async () => {
	const presets = makePresets(26);
	const filteredPresets = presets.filter((task) => task.label.startsWith("Task 2"));
	const { container, unmount } = await renderGrid({
		presetOptions: presets,
		filteredPresets,
		usualPresets: presets.slice(0, 2),
		isFiltering: true,
	});

	expect(container.textContent).not.toContain("Your usual");
	expect(phoneVisibleTiles(container)).toEqual(filteredPresets.map((task) => task.label));
	expect(disclosure(container)).toBeNull();
	await unmount();
});
