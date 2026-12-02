import type confettiFn from "canvas-confetti";

let loader: Promise<typeof confettiFn> | null = null;
let sideBurst: ReturnType<typeof setTimeout> | undefined;
// Bumped by clearConfetti so a celebration still waiting on the module never starts.
let generation = 0;

// Loaded on demand so the dashboard bundle only pays for it once someone can claim.
const loadConfetti = () => {
	loader ??= import("canvas-confetti").then((module) => module.default);
	loader.catch(() => {
		loader = null;
	});
	return loader;
};

// canvas-confetti reads this once when it loads, so check it fresh before every burst.
const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export const preloadConfetti = () => {
	loadConfetti().catch(() => {});
};

// Bursts from the pressed control, then from both lower corners. Purely decorative, so failures are ignored.
export const celebrate = async (origin: DOMRect | null) => {
	const started = generation;
	try {
		const confetti = await loadConfetti();
		if (started !== generation || prefersReducedMotion()) return;
		const shared = { disableForReducedMotion: true, ticks: 220 };
		confetti({
			...shared,
			particleCount: 90,
			spread: 75,
			startVelocity: 42,
			origin: origin
				? {
						x: (origin.left + origin.width / 2) / window.innerWidth,
						y: (origin.top + origin.height / 2) / window.innerHeight,
					}
				: { x: 0.5, y: 0.6 },
		});
		clearTimeout(sideBurst);
		sideBurst = setTimeout(() => {
			if (prefersReducedMotion()) return;
			confetti({ ...shared, particleCount: 45, angle: 60, spread: 55, origin: { x: 0, y: 0.8 } });
			confetti({ ...shared, particleCount: 45, angle: 120, spread: 55, origin: { x: 1, y: 0.8 } });
		}, 200);
	} catch {}
};

// Stops any celebration in flight, e.g. when the claim it celebrated is undone.
export const clearConfetti = () => {
	generation += 1;
	clearTimeout(sideBurst);
	loader?.then((confetti) => confetti.reset()).catch(() => {});
};
