import fs from "node:fs";
import path from "node:path";

import {
	appleStartupImages,
	getSplashFileName,
	getSplashMedia,
	splashDevices,
	splashThemes,
} from "@/lib/appleSplashScreens";

const splashDir = path.join(process.cwd(), "public", "splash");

// PNG stores width and height as big-endian integers in the IHDR chunk at bytes 16–23.
const readPngSize = (filePath: string) => {
	const header = fs.readFileSync(filePath).subarray(0, 24);
	return { width: header.readUInt32BE(16), height: header.readUInt32BE(20) };
};

describe("apple splash screens", () => {
	it("lists one light and one dark image per device", () => {
		expect(appleStartupImages).toHaveLength(splashDevices.length * splashThemes.length);
		expect(new Set(appleStartupImages.map((image) => image.media)).size).toBe(appleStartupImages.length);
	});

	it("has a generated image matching each device's exact pixel size", () => {
		for (const device of splashDevices) {
			for (const theme of splashThemes) {
				const filePath = path.join(splashDir, getSplashFileName(device, theme));
				expect(fs.existsSync(filePath)).toBe(true);
				expect(readPngSize(filePath)).toEqual({
					width: device.width * device.ratio,
					height: device.height * device.ratio,
				});
			}
		}
	});

	it("has no stale images left from removed devices", () => {
		const expected = new Set(
			splashDevices.flatMap((device) => splashThemes.map((theme) => getSplashFileName(device, theme))),
		);
		expect(fs.readdirSync(splashDir).filter((file) => !expected.has(file))).toEqual([]);
	});

	it("targets the device, portrait orientation and colour scheme", () => {
		expect(getSplashMedia({ width: 393, height: 852, ratio: 3, models: "" }, "dark")).toBe(
			"(device-width: 393px) and (device-height: 852px) and (-webkit-device-pixel-ratio: 3) and (orientation: portrait) and (prefers-color-scheme: dark)",
		);
	});
});
