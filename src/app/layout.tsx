import type { Metadata } from "next";
import { Cinzel, Geist_Mono, Inter } from "next/font/google";
import { AppHeader } from "@/components/nav/AppHeader";
import { LingeringMusicBar } from "@/components/nav/LingeringMusicBar";
import { PageTransition } from "@/components/nav/PageTransition";
import { KeepAwake } from "@/lib/useKeepAwake";
import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

const cinzel = Cinzel({
  variable: "--font-cinzel",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Lyriad",
  description: "Soundboard-verktyg för tabletop-rollspel",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="sv"
      className={`${inter.variable} ${cinzel.variable} ${geistMono.variable} h-full antialiased`}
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
