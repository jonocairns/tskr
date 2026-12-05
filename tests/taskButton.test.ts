/** @jest-environment jsdom */

jest.mock("@/components/task-actions/presetIcons", () => ({ PresetIconGlyph: () => null }));
jest.mock("@/components/task-actions/PresetDeleteDialog", () => ({
	PresetDeleteDialog: ({ children }: { children: unknown }) => children,
}));
jest.mock("@/lib/i18nClient", () => ({
	useTranslation: () => ({
		t: (key: string, options?: Record<string, unknown>) =>
			key.replace(/{{(\w+)}}/g, (_match, name: string) => String(options?.[name] ?? "")),
	}),
}));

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
				color: "teal",
				onClick: jest.fn(),
				...props,
			}),
		),
	);
	return { container, unmount: () => act(async () => root.unmount()) };
};

test("the card shows +N points with no level badge or duration line", async () => {
	const { container, unmount } = await renderButton();
	const card = container.querySelector('[role="button"]');

	expect(card?.textContent).toBe(`Bins+${bucket.points}`);
	expect(container.textContent).not.toContain(bucket.label);
	expect(container.textContent).not.toContain("pts");
	expect(card?.getAttribute("aria-label")).toBe(`Log Bins, ${bucket.points} points`);
	expect(container.querySelector(".bg-task-teal-tile")).not.toBeNull();
	await unmount();
});

test("edit mode replaces the points with edit and delete buttons", async () => {
	const { container, unmount } = await renderButton({ isEditMode: true, canDelete: true });

	expect(container.querySelector('[role="button"]')).toBeNull();
	expect(container.textContent).not.toContain(`+${bucket.points}`);
	expect(container.querySelector('[aria-label="Edit task"]')).not.toBeNull();
	expect(container.querySelector('[aria-label="Delete task"]')).not.toBeNull();
	await unmount();
});
