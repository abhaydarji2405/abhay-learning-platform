import type { MetadataRoute } from "next";
import { site } from "@/config/site";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: `${site.name} by ${site.author.name}`,
    short_name: site.shortName,
    description: site.description,
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#08090c",
    theme_color: "#08090c",
    categories: ["education", "developer", "productivity"],
    lang: "en",
    icons: [
      { src: "/brand/favicon.svg", sizes: "any", type: "image/svg+xml" },
      { src: "/brand/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/brand/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/brand/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Playground", url: "/playground", description: "Write and run code" },
      { name: "TypeScript playground", url: "/playground/typescript", description: "Write TypeScript with live type checking" },
      { name: "Python playground", url: "/playground/python", description: "Write and run Python" },
      { name: "Review cards", url: "/review", description: "Practice questions due today" },
      { name: "My progress", url: "/progress" },
    ],
  };
}
