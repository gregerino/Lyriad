import type { MetadataRoute } from "next";

/** Served at /manifest.webmanifest, which src/proxy.ts leaves open to visitors without a session. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Lyriad",
    short_name: "Lyriad",
    description: "Soundboard-verktyg för tabletop-rollspel",
    lang: "sv",
    start_url: "/",
    display: "standalone",
    background_color: "#1e120c",
    theme_color: "#1e120c",
    icons: [
      { src: "/appikon/lyriad-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/appikon/lyriad-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    ],
  };
}
