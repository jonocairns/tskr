import { getRewardBadgeState } from "../src/lib/rewardBadge";

describe("getRewardBadgeState", () => {
	test("shows progress below the threshold", () => {
		expect(getRewardBadgeState({ points: 38, threshold: 50, claimsRemaining: null })).toEqual({
			kind: "progress",
			meterPoints: 38,
			progress: 76,
			full: false,
		});
	});

	test("clamps progress for a negative balance", () => {
		expect(getRewardBadgeState({ points: -10, threshold: 50, claimsRemaining: null })).toEqual({
			kind: "progress",
			meterPoints: -10,
			progress: 0,
			full: false,
		});
	});

	test("is ready at the threshold and starts the next reward from zero", () => {
		expect(getRewardBadgeState({ points: 50, threshold: 50, claimsRemaining: null })).toEqual({
			kind: "ready",
			count: 1,
			meterPoints: 0,
			progress: 0,
			full: false,
		});
	});

	test("counts towards the next reward once one is ready", () => {
		expect(getRewardBadgeState({ points: 63, threshold: 50, claimsRemaining: null })).toEqual({
			kind: "ready",
			count: 1,
			meterPoints: 13,
			progress: 26,
			full: false,
		});
	});

	test("counts banked rewards", () => {
		expect(getRewardBadgeState({ points: 108, threshold: 50, claimsRemaining: null })).toEqual({
			kind: "ready",
			count: 2,
			meterPoints: 8,
			progress: 16,
			full: false,
		});
	});

	test("caps ready rewards at the remaining allowance and shows the balance on a full ring", () => {
		expect(getRewardBadgeState({ points: 160, threshold: 50, claimsRemaining: 1 })).toEqual({
			kind: "ready",
			count: 1,
			meterPoints: 160,
			progress: 100,
			full: true,
		});
	});

	test("is allowance-bound when the points cover exactly the claims left", () => {
		expect(getRewardBadgeState({ points: 108, threshold: 50, claimsRemaining: 2 })).toEqual({
			kind: "ready",
			count: 2,
			meterPoints: 108,
			progress: 100,
			full: true,
		});
	});

	test("keeps counting towards another reward while the allowance has room for it", () => {
		expect(getRewardBadgeState({ points: 108, threshold: 50, claimsRemaining: 3 })).toEqual({
			kind: "ready",
			count: 2,
			meterPoints: 8,
			progress: 16,
			full: false,
		});
	});

	test("does not let a larger allowance invent rewards", () => {
		expect(getRewardBadgeState({ points: 60, threshold: 50, claimsRemaining: 5 })).toMatchObject({
			kind: "ready",
			count: 1,
			full: false,
		});
	});

	test("is paused when no claims remain, showing the balance on a full ring", () => {
		expect(getRewardBadgeState({ points: 55, threshold: 50, claimsRemaining: 0 })).toEqual({
			kind: "limited",
			count: 1,
			meterPoints: 55,
			progress: 100,
			full: true,
		});
	});

	test("pauses with several rewards banked, counting them", () => {
		expect(getRewardBadgeState({ points: 160, threshold: 50, claimsRemaining: 0 })).toEqual({
			kind: "limited",
			count: 3,
			meterPoints: 160,
			progress: 100,
			full: true,
		});
	});

	test("keeps the ready count to claimable rewards while more are banked", () => {
		expect(getRewardBadgeState({ points: 160, threshold: 50, claimsRemaining: 2 })).toMatchObject({
			kind: "ready",
			count: 2,
		});
	});

	test("starts the next reward from zero at an exact multiple", () => {
		expect(getRewardBadgeState({ points: 100, threshold: 50, claimsRemaining: null })).toEqual({
			kind: "ready",
			count: 2,
			meterPoints: 0,
			progress: 0,
			full: false,
		});
	});

	test("reports rounded carryover progress for the ring to cap", () => {
		expect(getRewardBadgeState({ points: 999, threshold: 500, claimsRemaining: null })).toEqual({
			kind: "ready",
			count: 1,
			meterPoints: 499,
			progress: 100,
			full: false,
		});
	});

	test("never treats a non-positive threshold as claimable", () => {
		expect(getRewardBadgeState({ points: 10, threshold: 0, claimsRemaining: 0 })).toMatchObject({ kind: "progress" });
	});

	test("ignores an exhausted allowance below the threshold", () => {
		expect(getRewardBadgeState({ points: 20, threshold: 50, claimsRemaining: 0 })).toMatchObject({
			kind: "progress",
		});
	});
});
