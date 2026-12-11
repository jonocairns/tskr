import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { headers } from "next/headers";
import { getServerSession } from "next-auth";

import { Providers } from "@/components/Providers";
import { appleStartupImages } from "@/lib/appleSplashScreens";
import { authOptions } from "@/lib/auth";
import { getCspNonce } from "@/lib/cspNonce";
import "./globals.css";

const geistSans = Geist({
	variable: "--font-geist-sans",
	subsets: ["latin"],
});

const geistMono = Geist_Mono({
	variable: "--font-geist-mono",
	subsets: ["latin"],
});

const devIcons: Metadata["icons"] = {
	icon: [{ url: "/favicon-dev.svg", type: "image/svg+xml" }],
	apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
};

const prodIcons: Metadata["icons"] = {
	icon: [
		{ url: "/favicon.png", sizes: "32x32", type: "image/png" },
		{ url: "/icon-192.png", sizes: "192x192", type: "image/png" },
		{ url: "/icon-512.png", sizes: "512x512", type: "image/png" },
	],
	apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
};

export const metadata: Metadata = {
	title: "tskr",
	description: "Track and reward tasks with time-based points.",
	manifest: "/manifest.json",
	appleWebApp: {
		capable: true,
		title: "tskr",
		statusBarStyle: "default",
		startupImage: appleStartupImages,
	},
	// Next emits only the standard mobile-web-app-capable for `capable`; iOS still needs Apple's tag
	// before it will use the startup images.
	other: { "apple-mobile-web-app-capable": "yes" },
	icons: process.env.NODE_ENV === "development" ? devIcons : prodIcons,
};

export const viewport = {
	themeColor: "#f8fafc",
};

export default async function RootLayout({
	children,
}: Readonly<{
	children: React.ReactNode;
}>) {
	const session = await getServerSession(authOptions);
	const headerList = await headers();
	const cspHeader = headerList.get("content-security-policy") ?? headerList.get("content-security-policy-report-only");
	const nonce = getCspNonce(cspHeader);

	return (
		<html lang="en" suppressHydrationWarning>
			<body className={`${geistSans.variable} ${geistMono.variable} min-h-screen bg-background font-sans antialiased`}>
				<Providers session={session} nonce={nonce}>
					{children}
				</Providers>
			</body>
		</html>
	);
}
