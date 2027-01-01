import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { AppHeader } from "@/components/nav/AppHeader";
import { LingeringMusicBar } from "@/components/nav/LingeringMusicBar";
import { PageTransition } from "@/components/nav/PageTransition";
import { KeepAwake } from "@/lib/useKeepAwake";
import "./globals.css";

// Shipped with the app rather than fetched; licences sit next to the files.
const sourceSans = localFont({
  variable: "--font-source-sans",
  src: [
    { path: "../fonts/source-sans-3-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "../fonts/source-sans-3-latin-600-normal.woff2", weight: "600", style: "normal" },
  ],
});

const cinzel = localFont({
  variable: "--font-cinzel",
  src: "../fonts/cinzel-latin-600-normal.woff2",
  weight: "600",
});

const ebGaramond = localFont({
  variable: "--font-eb-garamond",
  src: "../fonts/eb-garamond-latin-500-normal.woff2",
  weight: "500",
  preload: false,
});

export const metadata: Metadata = {
  title: "Lyriad",
  description: "Soundboard-verktyg för tabletop-rollspel",
  // favicon.ico and the manifest are linked by their own files in this folder.
  icons: {
    icon: [
      { url: "/appikon/lyriad-32.png", sizes: "32x32", type: "image/png" },
      { url: "/appikon/lyriad-16.png", sizes: "16x16", type: "image/png" },
    ],
    apple: [{ url: "/appikon/lyriad-180.png", sizes: "180x180", type: "image/png" }],
  },
  appleWebApp: { title: "Lyriad" },
};

export const viewport: Viewport = {
  themeColor: "#1e120c",
  colorScheme: "dark",
  // Lets the player paint to the edges and pad itself by the safe areas.
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="sv"
      className={`${sourceSans.variable} ${cinzel.variable} ${ebGaramond.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-background text-foreground">
        <KeepAwake />
        <AppHeader />
        <LingeringMusicBar />
        <PageTransition>{children}</PageTransition>
      </body>
    </html>
  );
}
