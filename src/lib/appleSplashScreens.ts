import splash from "./appleSplashScreens.json";

// iOS ignores the manifest's background_color and shows black (in dark mode) while a home-screen app launches,
// unless a startup image exactly matches the device's screen. Regenerate the PNGs with `pnpm splash:generate`
// after changing appleSplashScreens.json.
export type SplashTheme = keyof typeof splash.themes;
export type SplashDevice = (typeof splash.devices)[number];

export const splashThemes = Object.keys(splash.themes) as SplashTheme[];
export const splashDevices = splash.devices;

export const getSplashFileName = (device: SplashDevice, theme: SplashTheme) =>
	`apple-splash-${theme}-${device.width * device.ratio}x${device.height * device.ratio}.png`;

export const getSplashMedia = (device: SplashDevice, theme: SplashTheme) =>
	[
		`(device-width: ${device.width}px)`,
		`(device-height: ${device.height}px)`,
		`(-webkit-device-pixel-ratio: ${device.ratio})`,
		"(orientation: portrait)",
		`(prefers-color-scheme: ${theme})`,
	].join(" and ");

export const appleStartupImages = splashDevices.flatMap((device) =>
	splashThemes.map((theme) => ({
		url: `/splash/${getSplashFileName(device, theme)}`,
		media: getSplashMedia(device, theme),
	})),
);
