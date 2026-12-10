/** @jest-environment jsdom */

jest.mock("@/components/task-actions/presetIcons", () => ({ PresetIconGlyph: () => null }));
jest.mock("@/components/task-actions/PresetDeleteDialog", () => ({
	PresetDeleteDialog: ({ children }: { children: unknown }) => children,
}));
// Resolve plural keys from the English resource, as i18next does, so labels match what the app shows.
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
import { TaskButton } from "@/components/task-actions/TaskButton";
import { DURATION_BUCKETS } from "@/lib/points";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bucket = DURATION_BUCKETS[0];

const renderButton = async (props: Partial<Parameters<typeof TaskButton>[0]> = {}) => {
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	await act(async () =>
		root.render(
			createElement(TaskButton, {
				id: "preset-1",
				label: "Bins",
				bucket: bucket.key,
				iconKey: null,
				onClick: jest.fn(),
				...props,
			}),
		),
	);
	return { container, unmount: () => act(async () => root.unmount()) };
};

test("the tile is a native button that shows +N points with no level badge or duration line", async () => {
	const { container, unmount } = await renderButton();
	const card = container.querySelector("button");

	expect(card?.getAttribute("type")).toBe("button");
	expect(card?.textContent).toBe(`Bins+${bucket.points}`);
	expect(container.textContent).not.toContain(bucket.label);
	expect(container.textContent).not.toContain("pts");
	expect(card?.getAttribute("aria-label")).toBe("Log Bins, 1 point");
	await unmount();
});

test("the accessible name uses the plural for more than one point", async () => {
	const routine = DURATION_BUCKETS.find((entry) => entry.key === "ROUTINE");
	const { container, unmount } = await renderButton({ bucket: "ROUTINE" });

	expect(container.querySelector("button")?.getAttribute("aria-label")).toBe(`Log Bins, ${routine?.points} points`);
	await unmount();
});

test("edit mode replaces the points with edit and delete buttons", async () => {
	const { container, unmount } = await renderButton({ isEditMode: true, canDelete: true });

	expect(container.querySelector('[aria-label^="Log "]')).toBeNull();
	expect(container.textContent).not.toContain(`+${bucket.points}`);
	expect(container.querySelector('[aria-label="Edit task"]')).not.toBeNull();
	expect(container.querySelector('[aria-label="Delete task"]')).not.toBeNull();
	await unmount();
});

test("a pending log keeps the tile focusable but ignores presses", async () => {
	const onClick = jest.fn();
	const { container, unmount } = await renderButton({ disabled: true, onClick });
	const card = container.querySelector("button");

	expect(card?.disabled).toBe(false);
	expect(card?.getAttribute("aria-disabled")).toBe("true");
	await act(async () => card?.click());
	expect(onClick).not.toHaveBeenCalled();
	await unmount();
});

test("pressing a tile logs its task once", async () => {
	const onClick = jest.fn();
	const { container, unmount } = await renderButton({ onClick });

	await act(async () => container.querySelector("button")?.click());
	expect(onClick).toHaveBeenCalledTimes(1);
	expect(onClick).toHaveBeenCalledWith("preset-1");
	await unmount();
});
