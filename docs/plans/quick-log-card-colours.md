# Quick log cards: compact layout and task colours

> **Decision, 5 December 2026: task colours were dropped.** Only the compact layout shipped (requirement 4, plus the raised background). Icon tiles use one neutral tint (`bg-muted`, glyph in the foreground colour).
>
> Why: households have 20 to 30 tasks, and people can only tell about 10 to 12 hues apart as small tiles. So colour can't identify a task. The icon and name already do that. Hashed colours repeat and look like groups that don't exist, and choosing a colour for every task is tedious. If Quick log needs grouping, design task groups (a name plus a colour, perhaps with section headings or a filter) as their own feature. Requirements 1–3 and 5 below are kept for that discussion and were not built.

## Why

In dark mode the Quick log cards are hard to read. Every card is the same grey, and the level pill (Tiny, Heavy and so on) repeats the points and the duration, because all three come from one `bucket`. A first fix gave the cards a raised background (see "Already done"). Each card still looks the same, though, and the pill adds clutter.

The new card is a single line: an icon tile in the task's colour, the task name, and the points as "+N". The colour identifies the task, like an app icon. It doesn't measure anything, so there is no scale to learn. People pick it themselves, or the app assigns one.

Mockup: `/tmp/claude-1000/-home-jonoc-tskr/2423022f-c284-4e1e-b1bb-e86d503b8114/scratchpad/hybrid.html`. It covers desktop, phone and edit mode, in light and dark. The scratchpad may have been cleared. If so, the spec below is enough.

## Already done (uncommitted in the working tree)

- `src/app/globals.css` adds `--color-raised` and `--color-raised-border`:
  - light: white and `hsl(35 14% 80%)`
  - dark: `hsl(240 5% 9.5%)` and `hsl(240 4% 20%)`
- `src/components/task-actions/TaskButton.tsx` uses `border-raised-border bg-raised` on the card.

Keep both changes. They are part of this work.

## Requirements

### 1. Colour palette

- Use eight colours: sky, blue, indigo, violet, purple, fuchsia, teal and cyan.
- Leave out red (it reads as an error), emerald/green (rewards) and amber/yellow (urgency on To do).
- Define the palette once, in a shared module such as `src/lib/presetColors.ts`, with stable string keys (`"sky"`, `"blue"` and so on). Store and validate keys, never raw hex or HSL values.
- Each colour has two shades:
  - a tile background: the hue at about 15% alpha in light mode and about 22% in dark mode;
  - a glyph colour: about shade 600 in light mode and about 400 in dark mode.
- Prefer CSS variables or Tailwind tokens in `globals.css`, so dark mode works through the `.dark` class like every other token.
- The glyph must reach at least 3:1 contrast against its tile in both themes. Check every colour.

### 2. Automatic default, with an optional override

- Add a nullable `color String?` column to `PresetTask`, as an additive Prisma migration. Existing rows stay `null`.
- Add `resolvePresetColor(preset)`. It returns `preset.color` when that is a valid key. Otherwise it picks a palette key from a deterministic hash of `preset.id`, so the colour survives a rename and is the same on every device and after every render.
- An unknown or legacy stored value falls back to the hashed colour. It must never throw.
- No existing task appears grey after upgrading. Every task resolves to a colour.

### 3. Picking a colour in the task form

- In the Quick log task form (`PresetActionsDrawer.tsx`, next to the icon picker), add a row of eight swatches plus an "Automatic" choice. Automatic stores `null`, and its swatch previews the hashed colour for an existing task.
- The swatches work as a radio group: each one has an accessible name (for example "Sky"), a visible selected state that doesn't rely on colour alone (such as a ring and a check), and a touch target of at least 44px on phones.
- Persist the colour through the existing preset create and update paths. That includes `presets` router create and update, `usePresetMutations`, and `assignedTasks.createWithPreset`, which writes a shared preset and its task in one transaction.
- Add `presetColorSchema` to `src/lib/presetInput.ts`: a nullish enum of the palette keys. Reuse it everywhere rather than redefining it, as AGENTS.md requires.
- Only users who can edit a preset can change its colour. This follows the existing edit permissions.

### 4. Quick log card layout (`TaskButton.tsx`)

- **The card is one line, about 56px tall:** an icon tile, the task name, and "+N" points on the right.
  - Remove the level `Badge`.
  - Remove the `"{{points}} pts · {{window}}"` meta line.
  - Remove the fixed `w-[5.75rem]` right column when not in edit mode.
- **Icon tile:** about 36px, rounded, with the task colour's tint as background and the glyph in the task colour. Keep using `PresetIconGlyph`.
- **Name:** one line, truncated with an ellipsis, `font-semibold`.
- **Points:** "+N" in `tabular-nums`, semibold, in the foreground colour, not green. Add it as an i18n string such as `"+{{points}}"`.
- **Accessibility:** the tile's accessible name includes the points, for example `aria-label` "Log Bins, 3 points" (i18n). The duration window moves out of the visible text. Keep it in the accessible name, or drop it.
- **Edit mode:** the edit and delete icon buttons take the place of "+N". Keep the existing behaviour, permissions and `PresetDeleteDialog`.
- **Hover, focus and disabled:** keep the current behaviour.
- **"Log one-off task" / "Add to quick log" tile (`TaskGrid.tsx`):** keep it dashed and neutral, and match the new single-line height so the grid stays even.
- **Grid:** keep the existing grid (`sm:grid-cols-2 xl:grid-cols-3`, one column on phones), the user-defined order (`PresetTaskOrder`) and the name filter. Check whether `auto-rows-fr` and `min-h-20` still make sense at the new height.

### 5. Other places that show a preset icon

- Use the colour wherever the preset's icon tile appears in the Quick log management UI, such as `PresetListItem` and the icon picker preview, so the colour you picked is what you see.
- Don't change the To do table, the dashboard board or History in this work.

## Out of scope (follow-ups)

- An "already done today" badge on the tile (a check, or ×2) showing a task someone logged today.
- A tap animation: flash the card in its colour and float "+N" towards the points badge, skipped for reduced motion.
- The To do table simplification (proposal E3: icon facts line, avatar in the facts line, amber "Ends tomorrow", dots only when the target is more than 1, a quieter Complete button) and the Badge cleanup.

## Constraints and checks

- Follow AGENTS.md:
  - implicit return types and `const` arrow functions;
  - UI copy uses "task" and "Quick log", never chore, preset or assignment;
  - check the generated SQLite migration for unrelated table rebuilds and keep it to `PresetTask`;
  - follow the upgrade-test fixture rules if a fixture touches `PresetTask`.
- Tests:
  - `resolvePresetColor` gives the same colour for the same ID, honours an override and falls back on an invalid key;
  - schema validation rejects unknown keys;
  - create and update persist the colour, including `createWithPreset`;
  - the card renders "+N" and no level badge.
- Run `pnpm check`.
- Validate in a headless Playwright browser:
  - screenshot Quick log in light and dark mode, on desktop and at a 390px phone width, and in edit mode;
  - pick a colour in the form and confirm it shows on the card;
  - use a throwaway database and `storageState`, as described in the e2e notes in AGENTS.md;
  - don't commit throwaway specs.
- Use a branch and a Conventional Commit title, for example `feat(quick-log): compact cards with task colours`. Open a PR when it's done and verified.
