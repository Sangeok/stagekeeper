import type { Metadata } from "next";
import localFont from "next/font/local";
import { connection } from "next/server";
import { Toaster } from "sonner";
import { UsageObserver } from "@/fsd/shared/ui/usage-observer";
import { localUsageEnabled } from "@/server/measurement/api.server";
import { siteUrl } from "@/server/public-url";
import "./globals.css";

const sans = localFont({
  src: "./_fonts/schibsted-grotesk-normal.ttf",
  variable: "--font-schibsted",
  weight: "400 900",
  style: "normal",
  display: "swap",
});

const mono = localFont({
  src: "./_fonts/fragment-mono-regular.ttf",
  variable: "--font-fragment",
  weight: "400",
  style: "normal",
  display: "swap",
  adjustFontFallback: false,
});

export const metadata: Metadata = {
  metadataBase: siteUrl(),
  title: "Stagekeeper",
  description: "Agent development pipeline with records linked to your repository.",
  openGraph: { siteName: "Stagekeeper", type: "website" },
  robots: { index: false, follow: false },
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const usageOrigin = localUsageEnabled() ? process.env.ADMIN_SERVICE_ORIGIN : undefined;
  if (usageOrigin) await connection();
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col bg-ground text-ink">
        {children}
        {usageOrigin ? <UsageObserver origin={usageOrigin} /> : null}
        <Toaster theme="system" />
      </body>
    </html>
  );
}
