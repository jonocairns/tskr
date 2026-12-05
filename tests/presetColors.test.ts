import { getAutoPresetColor, normalizePresetColor, PRESET_COLOR_KEYS, resolvePresetColor } from "@/lib/presetColors";
import { presetColorSchema } from "@/lib/presetInput";

test("the automatic colour is a stable palette key for the same ID", () => {
	const ids = Array.from({ length: 200 }, (_, index) => `cm${index.toString(36)}preset`);
	for (const id of ids) {
		expect(PRESET_COLOR_KEYS).toContain(getAutoPresetColor(id));
		expect(resolvePresetColor({ id })).toBe(resolvePresetColor({ id, color: null }));
		expect(resolvePresetColor({ id })).toBe(getAutoPresetColor(id));
	}
	// Spread across the palette so a household's tasks don't all share one colour.
	expect(new Set(ids.map(getAutoPresetColor)).size).toBe(PRESET_COLOR_KEYS.length);
	expect(getAutoPresetColor("cmexamplepresetid")).toBe(getAutoPresetColor("cmexamplepresetid"));
});

test("a stored colour overrides the automatic one", () => {
	const id = "preset-1";
	const other = PRESET_COLOR_KEYS.find((key) => key !== getAutoPresetColor(id));
	expect(resolvePresetColor({ id, color: other })).toBe(other);
});

test("unknown or legacy stored values fall back to the automatic colour without throwing", () => {
	const id = "preset-1";
	for (const color of ["red", "", "SKY", "#ff0000", "hsl(0 0% 0%)", undefined, null]) {
		expect(resolvePresetColor({ id, color })).toBe(getAutoPresetColor(id));
		expect(normalizePresetColor(color)).toBeNull();
	}
	expect(getAutoPresetColor("")).toBeDefined();
});

test("the colour schema accepts palette keys and null, and rejects anything else", () => {
	for (const key of PRESET_COLOR_KEYS) expect(presetColorSchema.parse(key)).toBe(key);
	expect(presetColorSchema.parse(null)).toBeNull();
	expect(presetColorSchema.parse(undefined)).toBeUndefined();
	for (const value of ["red", "emerald", "amber", "Sky", "#0ea5e9", 3]) {
		expect(presetColorSchema.safeParse(value).success).toBe(false);
	}
});
