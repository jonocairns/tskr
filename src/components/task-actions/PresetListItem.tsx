import { PencilIcon, Trash2Icon } from "lucide-react";
import type { SyntheticEvent } from "react";
import { PresetColorPicker } from "@/components/task-actions/PresetColorPicker";
import { PresetColorTile } from "@/components/task-actions/PresetColorTile";
import { PresetDeleteDialog } from "@/components/task-actions/PresetDeleteDialog";
import { PresetIconPicker } from "@/components/task-actions/PresetIconPicker";
import type { PresetSummary } from "@/components/task-actions/types";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/Select";
import { useTranslation } from "@/lib/i18nClient";
import type { DurationKey } from "@/lib/points";
import { DURATION_BUCKETS } from "@/lib/points";
import type { PresetColorKey } from "@/lib/presetColors";
import type { PresetIconKey } from "@/lib/presetIcons";

type Props = {
	preset: PresetSummary;
	displayLabel: string;
	bucket?: (typeof DURATION_BUCKETS)[number];
	isEditing: boolean;
	editLabel: string;
	onEditLabelChange: (value: string) => void;
	editBucket: DurationKey;
	onEditBucketChange: (bucket: DurationKey) => void;
	editApprovalOverride: "DEFAULT" | "REQUIRE" | "SKIP";
	onEditApprovalOverrideChange: (value: "DEFAULT" | "REQUIRE" | "SKIP") => void;
	editIsShared: boolean;
	onEditIsSharedChange: (value: boolean) => void;
	editIconKey: PresetIconKey | null;
	onEditIconKeyChange: (value: PresetIconKey | null) => void;
	editColor: PresetColorKey | null;
	onEditColorChange: (value: PresetColorKey | null) => void;
	canUpdatePreset: boolean;
	onUpdatePreset: (event: SyntheticEvent<HTMLFormElement>, presetId: string) => void;
	onCancelEdit: () => void;
	onStartEdit: (preset: PresetSummary) => void;
	onDeletePreset: (presetId: string, label: string) => void;
	canDelete: boolean;
	canEditApprovalOverride: boolean;
	canManagePresets: boolean;
	disabled: boolean;
};

export function PresetListItem({
	preset,
	displayLabel,
	bucket,
	isEditing,
	editLabel,
	onEditLabelChange,
	editBucket,
	onEditBucketChange,
	editApprovalOverride,
	onEditApprovalOverrideChange,
	editIsShared,
	onEditIsSharedChange,
	editIconKey,
	onEditIconKeyChange,
	editColor,
	onEditColorChange,
	canUpdatePreset,
	onUpdatePreset,
	onCancelEdit,
	onStartEdit,
	onDeletePreset,
	canDelete,
	canEditApprovalOverride,
	canManagePresets,
	disabled,
}: Props) {
	const { t } = useTranslation();
	if (isEditing) {
		return (
			<form className="space-y-3 rounded-lg border p-3" onSubmit={(event) => onUpdatePreset(event, preset.id)}>
				<div className="space-y-2">
					<Label htmlFor={`preset-edit-${preset.id}`}>Name</Label>
					<Input
						id={`preset-edit-${preset.id}`}
						value={editLabel}
						onChange={(e) => onEditLabelChange(e.target.value)}
						disabled={disabled}
					/>
				</div>
				<div className="space-y-2">
					<Label htmlFor={`preset-bucket-${preset.id}`}>Bucket</Label>
					<Select
						value={editBucket}
						onValueChange={(value: DurationKey) => onEditBucketChange(value)}
						disabled={disabled}
					>
						<SelectTrigger id={`preset-bucket-${preset.id}`}>
							<SelectValue placeholder="Pick a bucket" />
						</SelectTrigger>
						<SelectContent>
							{DURATION_BUCKETS.map((item) => (
								<SelectItem key={item.key} value={item.key}>
									{item.label} ({item.points} pts)
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</div>
				<div className="space-y-2">
					<Label htmlFor={`preset-icon-${preset.id}`}>Icon</Label>
					<PresetIconPicker
						id={`preset-icon-${preset.id}`}
						value={editIconKey}
						onChange={onEditIconKeyChange}
						disabled={disabled}
						presetId={preset.id}
						color={editColor}
					/>
				</div>
				<div className="space-y-2">
					<p id={`preset-color-${preset.id}`} className="text-sm font-medium">
						{t("Color")}
					</p>
					<PresetColorPicker
						value={editColor}
						onChange={onEditColorChange}
						presetId={preset.id}
						disabled={disabled}
						labelledBy={`preset-color-${preset.id}`}
					/>
				</div>
				{canManagePresets ? (
					<div className="space-y-2">
						<label className="flex items-center gap-2">
							<input
								type="checkbox"
								checked={editIsShared}
								onChange={(e) => onEditIsSharedChange(e.target.checked)}
								disabled={disabled}
								className="h-4 w-4"
							/>
							<span className="text-sm">Share with household</span>
						</label>
					</div>
				) : null}
				{canEditApprovalOverride ? (
					<div className="space-y-2">
						<Label htmlFor={`preset-approval-${preset.id}`}>Approval override</Label>
						<Select
							value={editApprovalOverride}
							onValueChange={(value: "DEFAULT" | "REQUIRE" | "SKIP") => onEditApprovalOverrideChange(value)}
							disabled={disabled}
						>
							<SelectTrigger id={`preset-approval-${preset.id}`}>
								<SelectValue placeholder="Use completer's default" />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="DEFAULT">Use completer's default</SelectItem>
								<SelectItem value="REQUIRE">Require approval</SelectItem>
								<SelectItem value="SKIP">Skip approval</SelectItem>
							</SelectContent>
						</Select>
					</div>
				) : null}
				<div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
					<Button type="submit" className="w-full" disabled={disabled || !canUpdatePreset}>
						Save
					</Button>
					<Button
						type="button"
						variant="outline"
						className="w-full border-muted-foreground/40 hover:border-muted-foreground/60"
						onClick={onCancelEdit}
						disabled={disabled}
					>
						Cancel
					</Button>
				</div>
			</form>
		);
	}

	return (
		<div className="flex items-center justify-between gap-3 rounded-lg border p-3">
			<div className="space-y-1">
				<div className="flex items-center gap-2">
					<PresetColorTile id={preset.id} iconKey={preset.iconKey} color={preset.color} size="sm" />
					<p className="text-sm font-medium">{displayLabel}</p>
					{!preset.isShared ? (
						<span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">Personal</span>
					) : null}
				</div>
				<p className="text-xs text-muted-foreground">
					{bucket?.label ?? preset.bucket} · {bucket?.points ?? 0} pts
				</p>
				{preset.approvalOverride ? (
					<p className="text-xs text-muted-foreground">
						Approval {preset.approvalOverride === "REQUIRE" ? "required" : "skipped"}
					</p>
				) : null}
			</div>
			<div className="flex items-center gap-1">
				<Button
					type="button"
					variant="ghost"
					size="icon"
					onClick={() => onStartEdit(preset)}
					disabled={disabled}
					aria-label="Edit task"
					className="h-9 w-9"
				>
					<PencilIcon className="h-5 w-5" />
				</Button>
				{canDelete ? (
					<PresetDeleteDialog
						presetId={preset.id}
						label={displayLabel}
						onDelete={() => onDeletePreset(preset.id, preset.label)}
					>
						<Button
							type="button"
							variant="ghost"
							size="icon"
							disabled={disabled}
							aria-label={t("Delete task")}
							className="h-9 w-9"
						>
							<Trash2Icon className="h-5 w-5 text-destructive" />
						</Button>
					</PresetDeleteDialog>
				) : null}
			</div>
		</div>
	);
}
