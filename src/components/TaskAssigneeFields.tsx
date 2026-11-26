"use client";

import { ArrowDownIcon, ArrowUpIcon, XIcon } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { useTranslation } from "@/lib/i18nClient";

type Member = { id: string; userId: string; user: { name: string | null; email: string | null } };

const selectClassName = "h-9 rounded-md border border-input bg-background px-2";

export const SeriesAssigneeField = ({
	members,
	defaultAssigneeId,
	rotation,
	onChange,
}: {
	members: Member[];
	defaultAssigneeId: string | null;
	rotation: string[] | null;
	onChange: (rotation: string[] | null) => void;
}) => {
	const { t } = useTranslation();
	const nameOf = (member: Member) => member.user.name ?? member.user.email ?? t("Unknown");
	const current = members.find((member) => member.userId === defaultAssigneeId);
	const available = members.filter((member) => !rotation?.includes(member.id));
	const move = (index: number, direction: number) => {
		if (!rotation) return;
		const next = [...rotation];
		[next[index], next[index + direction]] = [next[index + direction], next[index]];
		onChange(next);
	};

	return (
		<div className="grid gap-2">
			<label className="grid gap-1 text-sm">
				{t("Assign to")}
				<select
					className={selectClassName}
					value={rotation ? "rotation" : "fixed"}
					onChange={(event) => onChange(event.target.value === "rotation" ? [] : null)}
				>
					<option value="fixed">
						{t("Same each time ({{name}})", { name: current ? nameOf(current) : t("Open") })}
					</option>
					{rotation || members.length >= 2 ? <option value="rotation">{t("Rotate assignees")}</option> : null}
				</select>
			</label>
			{rotation ? (
				<>
					{rotation.length > 0 ? (
						<ol className="list-decimal space-y-1 pl-6 text-sm">
							{rotation.map((id, index) => {
								const member = members.find((item) => item.id === id);
								const name = member ? nameOf(member) : t("Former member");
								return (
									<li key={id}>
										<div className="flex items-center gap-1">
											<span className="min-w-0 flex-1 truncate">{name}</span>
											<Button
												type="button"
												size="icon"
												variant="ghost"
												className="size-8"
												aria-label={t("Move {{name}} up", { name })}
												disabled={index === 0}
												onClick={() => move(index, -1)}
											>
												<ArrowUpIcon aria-hidden="true" />
											</Button>
											<Button
												type="button"
												size="icon"
												variant="ghost"
												className="size-8"
												aria-label={t("Move {{name}} down", { name })}
												disabled={index === rotation.length - 1}
												onClick={() => move(index, 1)}
											>
												<ArrowDownIcon aria-hidden="true" />
											</Button>
											<Button
												type="button"
												size="icon"
												variant="ghost"
												className="size-8"
												aria-label={t("Remove {{name}} from rotation", { name })}
												onClick={() => onChange(rotation.filter((item) => item !== id))}
											>
												<XIcon aria-hidden="true" />
											</Button>
										</div>
									</li>
								);
							})}
						</ol>
					) : null}
					{available.length ? (
						<select
							aria-label={t("Add someone to the rotation")}
							className={selectClassName}
							value=""
							onChange={(event) => onChange([...rotation, event.target.value])}
						>
							<option value="" disabled>
								{t("Add someone to the rotation")}
							</option>
							{available.map((member) => (
								<option key={member.id} value={member.id}>
									{nameOf(member)}
								</option>
							))}
						</select>
					) : null}
					{rotation.length < 2 ? (
						<p className="text-sm text-muted-foreground">{t("Choose at least two people.")}</p>
					) : null}
				</>
			) : null}
		</div>
	);
};

const FOLLOW_SERIES = "series";
const OPEN = "open";
type AssigneeOverride = { memberId: string | null } | null;

export const OccurrenceAssigneeField = ({
	members,
	assigneeId,
	initialOverride,
	value,
	onChange,
}: {
	members: Member[];
	assigneeId: string | null;
	initialOverride: AssigneeOverride;
	value: AssigneeOverride;
	onChange: (override: AssigneeOverride) => void;
}) => {
	const { t } = useTranslation();
	const nameOf = (member: Member) => member.user.name ?? member.user.email ?? t("Unknown");
	const current = members.find((member) => member.userId === assigneeId);
	const former = initialOverride?.memberId && !members.some((member) => member.id === initialOverride.memberId);
	return (
		<label className="grid gap-1 text-sm">
			{t("Assign to")}
			<select
				className={selectClassName}
				value={value ? (value.memberId ?? OPEN) : FOLLOW_SERIES}
				onChange={(event) => {
					const id = event.target.value;
					onChange(id === FOLLOW_SERIES ? null : { memberId: id === OPEN ? null : id });
				}}
			>
				<option value={FOLLOW_SERIES}>
					{initialOverride
						? t("Follow series")
						: t("Follow series ({{name}})", { name: current ? nameOf(current) : t("Open") })}
				</option>
				<option value={OPEN}>{t("Open")}</option>
				{former ? (
					<option value={initialOverride?.memberId ?? ""} disabled>
						{t("Former member")}
					</option>
				) : null}
				{members.map((member) => (
					<option key={member.id} value={member.id}>
						{nameOf(member)}
					</option>
				))}
			</select>
		</label>
	);
};
