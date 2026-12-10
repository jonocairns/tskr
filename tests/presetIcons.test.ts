// Lucide's dynamic entry is ESM-only, so stand in a few real icon names.
jest.mock("lucide-react/dynamic", () => ({
	DynamicIcon: () => null,
	iconNames: ["arrow-down-0-1", "clock-10", "clock-3", "square-chevron-right", "trash", "trash-2", "washing-machine"],
}));

import { getPresetIconLabel, PRESET_ICON_OPTIONS } from "@/components/task-actions/presetIcons";

const optionFor = (key: string) => PRESET_ICON_OPTIONS.find((option) => option.key === key);

test("labels drop a variant number and read in sentence case", () => {
	expect(getPresetIconLabel("trash-2")).toBe("Trash");
	expect(getPresetIconLabel("clock-3")).toBe("Clock");
	expect(getPresetIconLabel("square-chevron-right")).toBe("Square chevron right");
	// Legacy camelCase keys resolve to the same friendly label.
	expect(getPresetIconLabel("trash2")).toBe("Trash");
	expect(getPresetIconLabel(null)).toBe("General");
});

test("numbers that carry meaning stay in the label", () => {
	expect(getPresetIconLabel("arrow-down-0-1")).toBe("Arrow down 0 1");
	expect(getPresetIconLabel("clock-10")).toBe("Clock 10");
});

test("search still finds raw names and household words", () => {
	const trash2 = optionFor("trash-2")?.searchValue ?? "";
	expect(trash2).toContain("trash 2");
	expect(trash2).toContain("trash2");
	expect(trash2).toContain("bin");
	expect(optionFor("washing-machine")?.searchValue).toContain("laundry");
});
