// Generates the iOS launch images listed in src/lib/appleSplashScreens.json: the tskr glyph from public/icon.svg,
// centred on the app's light or dark background. Run with `pnpm splash:generate` and commit public/splash.
const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");

const config = require("../src/lib/appleSplashScreens.json");

const root = path.join(__dirname, "..");
const outputDir = path.join(root, "public", "splash");
const iconSvg = fs.readFileSync(path.join(root, "public", "icon.svg"), "utf8");

// The icon's second path is the white "t" glyph; the first is its black tile.
const glyphPath = [...iconSvg.matchAll(/<path\b[^>]*\bd="([^"]+)"/g)][1]?.[1];
if (!glyphPath) {
	throw new Error("Could not find the glyph path in public/icon.svg");
}

// Glyph size in CSS pixels, scaled by each device's pixel ratio.
const GLYPH_SIZE = 112;

const buildGlyphSvg = (size, color) =>
	Buffer.from(
		`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 420 412">` +
			`<g transform="translate(0,412) scale(0.1,-0.1)" fill="${color}"><path d="${glyphPath}"/></g></svg>`,
	);

const fileName = (device, theme) =>
	`apple-splash-${theme}-${device.width * device.ratio}x${device.height * device.ratio}.png`;

const main = async () => {
	fs.rmSync(outputDir, { recursive: true, force: true });
	fs.mkdirSync(outputDir, { recursive: true });

	for (const device of config.devices) {
		const width = device.width * device.ratio;
		const height = device.height * device.ratio;
		const glyphSize = GLYPH_SIZE * device.ratio;

		for (const [theme, colors] of Object.entries(config.themes)) {
			const glyph = await sharp(buildGlyphSvg(glyphSize, colors.foreground)).png().toBuffer();
			await sharp({ create: { width, height, channels: 3, background: colors.background } })
				.composite([{ input: glyph, gravity: "center" }])
				.png({ compressionLevel: 9, palette: true })
				.toFile(path.join(outputDir, fileName(device, theme)));
		}
	}

	console.log(`Wrote ${config.devices.length * Object.keys(config.themes).length} images to public/splash`);
};

main().catch((error) => {
	console.error(error);
	process.exit(1);
});
