import { getPointsSummaryMetrics, isAllowanceBound } from "@/lib/pointsSummary";

type Input = {
	points: number;
	threshold: number;
	/** Claims the allowance still permits, or null when no claim limit applies. */
	claimsRemaining: number | null;
};

export const getRewardBadgeState = ({ points, threshold, claimsRemaining }: Input) => {
	const { progress, rewardsAvailable, carryoverPoints, nextRewardProgress, canClaim } = getPointsSummaryMetrics({
		points,
		threshold,
	});
	// Settings reject non-positive thresholds; never present one as claimable or paused.
	if (!canClaim || threshold <= 0) return { kind: "progress" as const, meterPoints: points, progress, full: false };
	// Like the dashboard meter, a claimable balance measures progress towards the reward after it,
	// unless the allowance is what stops further claims: then the badge shows the balance on a full ring.
	const next = isAllowanceBound({ rewardsAvailable, claimsRemaining })
		? { meterPoints: points, progress: 100, full: true }
		: { meterPoints: carryoverPoints, progress: nextRewardProgress, full: false };
	const count = Math.min(rewardsAvailable, claimsRemaining ?? Number.POSITIVE_INFINITY);
	// "count" differs by state: ready counts rewards claimable now; paused counts rewards the points already cover.
	return count > 0
		? { kind: "ready" as const, count, ...next }
		: { kind: "limited" as const, count: rewardsAvailable, ...next };
};
