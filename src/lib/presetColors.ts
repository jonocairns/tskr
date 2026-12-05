// Quick log task colours identify a task, like an app icon; they never measure anything.
// Red (errors), emerald/green (rewards) and amber/yellow (urgency) are deliberately absent.
export const PRESET_COLOR_KEYS = ["sky", "blue", "indigo", "violet", "purple", "fuchsia", "teal", "cyan"] as const;

export type PresetColorKey = (typeof PRESET_COLOR_KEYS)[number];

// Literal class names so Tailwind can see them; the tokens live in globals.css and switch with `.dark`.
export const PRESET_COLOR_CLASSES: Record<PresetColorKey, { tile: string; glyph: string; swatch: string }> = {
	sky: { tile: "bg-task-sky-tile", glyph: "text-task-sky-glyph", swatch: "bg-task-sky-glyph" },
	blue: { tile: "bg-task-blue-tile", glyph: "text-task-blue-glyph", swatch: "bg-task-blue-glyph" },
	indigo: { tile: "bg-task-indigo-tile", glyph: "text-task-indigo-glyph", swatch: "bg-task-indigo-glyph" },
	violet: { tile: "bg-task-violet-tile", glyph: "text-task-violet-glyph", swatch: "bg-task-violet-glyph" },
	purple: { tile: "bg-task-purple-tile", glyph: "text-task-purple-glyph", swatch: "bg-task-purple-glyph" },
	fuchsia: { tile: "bg-task-fuchsia-tile", glyph: "text-task-fuchsia-glyph", swatch: "bg-task-fuchsia-glyph" },
	teal: { tile: "bg-task-teal-tile", glyph: "text-task-teal-glyph", swatch: "bg-task-teal-glyph" },
	cyan: { tile: "bg-task-cyan-tile", glyph: "text-task-cyan-glyph", swatch: "bg-task-cyan-glyph" },
};

export const isPresetColorKey = (value: unknown): value is PresetColorKey =>
	typeof value === "string" && (PRESET_COLOR_KEYS as readonly string[]).includes(value);

export const normalizePresetColor = (value?: string | null) => (isPresetColorKey(value) ? value : null);

// FNV-1a: stable across devices and renders, so an automatic colour survives renames.
const hashString = (value: string) => {
	let hash = 0x811c9dc5;
	for (let index = 0; index < value.length; index += 1) {
		hash ^= value.charCodeAt(index);
		hash = Math.imul(hash, 0x01000193);
	}
	return hash >>> 0;
};

export const getAutoPresetColor = (presetId: string) =>
	PRESET_COLOR_KEYS[hashString(presetId) % PRESET_COLOR_KEYS.length];

export const resolvePresetColor = (preset: { id: string; color?: string | null }) =>
	normalizePresetColor(preset.color) ?? getAutoPresetColor(preset.id);
