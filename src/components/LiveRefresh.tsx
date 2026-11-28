"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

type Props = {
	householdId: string;
	enabled?: boolean;
	debounceMs?: number;
	taskTimingRefreshAt?: string | null;
};

export const LiveRefresh = ({ householdId, enabled = true, debounceMs = 300, taskTimingRefreshAt }: Props) => {
	const router = useRouter();
	const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => {
		if (!enabled) {
			return undefined;
		}

		const streamUrl = `/api/stream?householdId=${encodeURIComponent(householdId)}`;
		const source = new EventSource(streamUrl);

		const scheduleRefresh = () => {
			if (refreshTimerRef.current) {
				return;
			}

			refreshTimerRef.current = setTimeout(() => {
				refreshTimerRef.current = null;
				router.refresh();
			}, debounceMs);
		};

		source.addEventListener("dashboard", scheduleRefresh);

		return () => {
			source.close();
			if (refreshTimerRef.current) {
				clearTimeout(refreshTimerRef.current);
				refreshTimerRef.current = null;
			}
		};
	}, [debounceMs, enabled, router, householdId]);

	useEffect(() => {
		if (!enabled || !taskTimingRefreshAt) return;
		// Cap the delay so long calendar schedules stay within the browser timer range.
		const boundary = new Date(taskTimingRefreshAt).getTime();
		let timer: ReturnType<typeof setTimeout>;
		const scheduleBoundary = () => {
			const remaining = boundary - Date.now();
			timer = setTimeout(
				remaining > 86400000 ? scheduleBoundary : () => router.refresh(),
				Math.min(Math.max(0, remaining) + 50, 86400000),
			);
		};
		scheduleBoundary();
		return () => clearTimeout(timer);
	}, [enabled, router, taskTimingRefreshAt]);

	return null;
};
