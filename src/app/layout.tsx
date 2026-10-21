import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

import { TRPCProvider } from "@/trpc/react";
import { AppearanceProvider } from "@/features/theme/provider";
import { OfflineRuntime } from "@/components/offline-runtime";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [{ media: "(prefers-color-scheme: dark)", color: "#101714" }, { media: "(prefers-color-scheme: light)", color: "#f5f8f5" }],
};

export const metadata: Metadata = {
  title: "Buckets",
  description:
    "Finanzas personales base cero, diseñadas alrededor de la fricción de input.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="es"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <AppearanceProvider>
        <OfflineRuntime />
        <TRPCProvider>
          {children}
        </TRPCProvider>
        </AppearanceProvider>
      </body>
    </html>
  );
}
