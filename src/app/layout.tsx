import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

import { TRPCProvider } from "@/trpc/react";
import { OfflineRuntime } from "@/components/offline-runtime";
import { OfflineSyncRuntime } from "@/components/offline-sync-runtime";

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
  themeColor: "#11101A",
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
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <OfflineRuntime />
        <TRPCProvider>
          <OfflineSyncRuntime />
          {children}
        </TRPCProvider>
      </body>
    </html>
  );
}
