import { ClipboardListIcon } from "lucide-react";
import { DynamicIcon, type IconName, iconNames } from "lucide-react/dynamic";

import { normalizePresetIconKey, type PresetIconKey } from "@/lib/presetIcons";

export type PresetIconOption = {
	key: IconName;
	label: string;
	searchValue: string;
};

const iconNameSet = new Set<string>(iconNames);

const splitIconName = (value: string) => {
	return value
		.split("-")
		.filter(Boolean)
		.map((segment) => `${segment.charAt(0).toUpperCase()}${segment.slice(1)}`)
		.join(" ");
};

// Lucide numbers its variants ("trash-2", "clock-3"); the glyph already shows which one, so labels drop a single
// trailing digit after a word. Meaningful numbers ("arrow-down-0-1", "clock-10") stay.
const getBaseIconName = (value: string) => value.replace(/([a-z])-\d$/, "$1");

// A friendly, sentence-case label: "trash-2" reads "Trash", "square-chevron-right" reads "Square chevron right".
const humaniseIconName = (value: string) => {
	const words = getBaseIconName(value).split("-").join(" ");
	return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
};

// Household words people search for that Lucide's names don't contain.
const ICON_SEARCH_ALIASES: Record<string, string> = {
	trash: "bin rubbish garbage waste",
	"washing-machine": "laundry",
	shirt: "laundry clothes",
	utensils: "cutlery dishes",
	"utensils-crossed": "cutlery dishes",
	"cooking-pot": "cook dinner",
	"spray-can": "cleaning",
	sprout: "garden plant",
	"paw-print": "pet dog cat",
	dog: "pet",
	cat: "pet",
	toilet: "bathroom",
	bath: "bathroom",
	bed: "bedroom",
	"bed-double": "bedroom",
	"bed-single": "bedroom",
};

const toKebabCase = (value: string) => {
	return value
		.replace(/([a-z0-9])([A-Z])/g, "$1-$2")
		.replace(/([A-Za-z])([0-9])/g, "$1-$2")
		.replace(/([0-9])([A-Za-z])/g, "$1-$2")
		.replace(/[_\s]+/g, "-")
		.toLowerCase();
};

const presetIconOptionsInternal: PresetIconOption[] = [...iconNames]
	.sort((a, b) => a.localeCompare(b))
	.map((name) => {
		const label = humaniseIconName(name);
		const aliases = ICON_SEARCH_ALIASES[getBaseIconName(name)] ?? "";
		return {
			key: name,
			label,
			// Keeps the raw name ("trash 2", "trash2") searchable alongside the friendly label.
			searchValue: `${label} ${splitIconName(name)} ${name} ${name.replace(/-/g, "")} ${aliases}`.toLowerCase(),
		};
	});

const presetIconLabelByKey = new Map(presetIconOptionsInternal.map((option) => [option.key, option.label]));

export const PRESET_ICON_OPTIONS = presetIconOptionsInternal;

export const resolvePresetIconKey = (iconKey?: string | null): IconName | null => {
	const normalized = normalizePresetIconKey(iconKey);
	if (!normalized) {
		return null;
	}

	if (iconNameSet.has(normalized)) {
		return normalized as IconName;
	}

	const kebab = toKebabCase(normalized);
	if (iconNameSet.has(kebab)) {
		return kebab as IconName;
	}

	return null;
};

export const getPresetIconLabel = (iconKey?: string | null): string => {
	const resolved = resolvePresetIconKey(iconKey);
	if (!resolved) {
		return "General";
	}
	return presetIconLabelByKey.get(resolved) ?? humaniseIconName(resolved);
};

type PresetIconGlyphProps = {
	iconKey?: PresetIconKey | null;
	className?: string;
	ariaHidden?: boolean;
};

export const PresetIconGlyph = ({ iconKey, className, ariaHidden = true }: PresetIconGlyphProps) => {
	const resolved = resolvePresetIconKey(iconKey) ?? "clipboard-list";

	return (
		<DynamicIcon
			name={resolved}
			className={className}
			aria-hidden={ariaHidden}
			fallback={() => <ClipboardListIcon className={className} aria-hidden={ariaHidden} />}
		/>
	);
};
