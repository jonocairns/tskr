"use client";

import { useId, useState } from "react";
import { Input } from "@/components/ui/Input";
import { useTranslation } from "@/lib/i18nClient";
import type { ReminderInput } from "@/lib/taskReminders";

const selectClass = "min-h-11 w-full max-w-80 rounded-md border border-input bg-background px-2 sm:min-h-9";

export const TaskReminderFields = ({
	initial,
	scope,
	members,
	isOpenTask,
	requireRecipient,
	canInherit,
	onChange,
	onModeChange,
	bare = false,
	recipientLabel,
}: {
	initial: ReminderInput;
	scope: "occurrence" | "series" | "flexible";
	members: Array<{ id: string; user: { name: string | null; email: string | null } }>;
	isOpenTask: boolean;
	requireRecipient: boolean;
	canInherit: boolean;
	onChange: () => void;
	onModeChange?: (mode: ReminderInput["mode"]) => void;
	// Inside a task details block, which supplies its own heading and spacing.
	bare?: boolean;
	recipientLabel?: string;
}) => {
	const { t } = useTranslation();
	const fieldId = useId();
	const [mode, setMode] = useState(initial.mode);

	return (
		<div className={bare ? "grid gap-2" : "grid gap-2 border-t pt-2"} onChange={onChange}>
			<label className="grid gap-1 text-sm">
				{t("Remind me")}
				<select
					name="reminderMode"
					value={mode}
					onChange={(event) => {
						const next = event.target.value as ReminderInput["mode"];
						setMode(next);
						onModeChange?.(next);
					}}
					className={selectClass}
				>
					{canInherit ? <option value="INHERIT">{t("Use series reminder")}</option> : null}
					<option value="OFF">{t("Off")}</option>
					{scope !== "series" ? <option value="EXPLICIT">{t("At a date and time")}</option> : null}
					{scope !== "flexible" ? <option value="DEADLINE">{t("Before the deadline")}</option> : null}
					{scope === "flexible" ? <option value="CYCLE">{t("During each cycle")}</option> : null}
				</select>
			</label>
			{mode === "EXPLICIT" ? (
				<label htmlFor={`${fieldId}-local`} className="grid gap-1 text-sm">
					{t("Reminder date and time")}
					<Input
						id={`${fieldId}-local`}
						name="reminderLocal"
						type="datetime-local"
						required
						defaultValue={initial.mode === "EXPLICIT" ? initial.local : ""}
					/>
				</label>
			) : null}
			{mode === "DEADLINE" ? (
				<label htmlFor={`${fieldId}-minutes`} className="grid gap-1 text-sm">
					{t("Minutes before deadline")}
					<Input
						id={`${fieldId}-minutes`}
						name="reminderMinutes"
						type="number"
						min={1}
						max={525600}
						required
						defaultValue={initial.mode === "DEADLINE" ? initial.minutes : 60}
					/>
				</label>
			) : null}
			{mode === "CYCLE" ? (
				<div className="grid grid-cols-2 gap-2">
					<label htmlFor={`${fieldId}-day`} className="grid gap-1 text-sm">
						{t("Day of cycle")}
						<Input
							id={`${fieldId}-day`}
							name="reminderDay"
							type="number"
							min={1}
							max={366}
							required
							defaultValue={initial.mode === "CYCLE" ? initial.day : 1}
						/>
					</label>
					<label htmlFor={`${fieldId}-time`} className="grid gap-1 text-sm">
						{t("Reminder time")}
						<Input
							id={`${fieldId}-time`}
							name="reminderTime"
							type="time"
							required
							defaultValue={initial.mode === "CYCLE" ? initial.time : "18:00"}
						/>
					</label>
				</div>
			) : null}
			{isOpenTask && mode !== "OFF" && mode !== "INHERIT" ? (
				<label className="grid gap-1 text-sm">
					{recipientLabel ?? t("Remind")}
					<select
						name="reminderRecipient"
						className={selectClass}
						required={requireRecipient}
						defaultValue={"openRecipientMemberId" in initial ? (initial.openRecipientMemberId ?? "") : ""}
					>
						<option value="">{t("Choose a member")}</option>
						{members.map((member) => (
							<option key={member.id} value={member.id}>
								{member.user.name ?? member.user.email ?? t("Unknown")}
							</option>
						))}
					</select>
				</label>
			) : null}
		</div>
	);
};
