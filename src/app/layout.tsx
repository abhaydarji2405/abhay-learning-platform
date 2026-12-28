import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono, Space_Grotesk } from "next/font/google";
import { site } from "@/config/site";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { SiteFooter } from "@/components/layout/SiteFooter";
import { CommandPalette } from "@/components/layout/CommandPalette";
import { PointerEffects } from "@/components/layout/PointerEffects";
import { getTracks } from "@/lib/content/loader";
import { domainMoveScript } from "@/lib/domainMove";
import { websiteLd } from "@/lib/seo";
import { JsonLd } from "@/components/seo/JsonLd";
import { Analytics } from "@/components/seo/Analytics";
import "./globals.css";

// Same type system as abhaydarji.com
const inter = Inter({ variable: "--font-inter", subsets: ["latin"], weight: ["400", "500", "600"] });
const spaceGrotesk = Space_Grotesk({ variable: "--font-space-grotesk", subsets: ["latin"], weight: ["400", "500", "600", "700"] });
const jetbrains = JetBrains_Mono({ variable: "--font-jetbrains", subsets: ["latin"], weight: ["400", "500"] });

export const metadata: Metadata = {
  metadataBase: new URL(site.url),
  title: { default: site.homeTitle, template: `%s | ${site.name}` },
  description: site.description,
  applicationName: site.name,
  keywords: site.keywords,
  authors: [{ name: site.author.name, url: site.author.url }],
  creator: site.author.name,
  publisher: site.author.name,
  category: "education",
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1, "max-video-preview": -1 },
  },
  openGraph: {
    type: "website",
    siteName: site.name,
    locale: site.locale,
    title: site.homeTitle,
    description: site.description,
  },
  twitter: { card: "summary_large_image", title: site.homeTitle, description: site.description },
  icons: {
    icon: [
      { url: "/brand/favicon.svg", type: "image/svg+xml" },
      { url: "/brand/icon-192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: [{ url: "/brand/icon-180.png", sizes: "180x180", type: "image/png" }],
  },
  manifest: "/manifest.webmanifest",
  formatDetection: { telephone: false, email: false, address: false },
  appleWebApp: { capable: true, title: site.shortName, statusBarStyle: "black-translucent" },
  other: {
    "twitter:label1": "Runs",
    "twitter:data1": "Entirely in your browser",
    "twitter:label2": "Price",
    "twitter:data2": "Free",
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#08090c" },
    { media: "(prefers-color-scheme: light)", color: "#f6f6f1" },
  ],
  colorScheme: "dark light",
};

const themeScript = `(function(){try{var t=localStorage.getItem("theme");if(t!=="light"&&t!=="dark"){t=matchMedia("(prefers-color-scheme: light)").matches?"light":"dark"}document.documentElement.setAttribute("data-theme",t)}catch(e){}})()`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  const tracks = getTracks().map((t) => ({
    slug: t.slug,
    title: t.title,
    href: t.href,
    tagline: t.tagline,
    accent: t.accent,
    accentInk: t.accentInk,
    glyph: t.glyph,
    courses: t.courseList.map((c) => ({ title: c.title, href: c.href, volume: c.volume, level: c.level, chapters: c.chapters.length })),
  }));
  return (
    <html
      lang="en"
      data-theme="dark"
      data-scroll-behavior="smooth"
      suppressHydrationWarning
      className={`${inter.variable} ${spaceGrotesk.variable} ${jetbrains.variable} antialiased`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: domainMoveScript(site.url) }} />
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <link rel="sitemap" type="application/xml" href="/sitemap.xml" />
        <JsonLd data={websiteLd()} />
      </head>
      <body className="min-h-dvh flex flex-col">
        <div className="ambient" aria-hidden>
          <div className="glow a" />
          <div className="glow b" />
        </div>
        <PointerEffects />
        <SiteHeader tracks={tracks} />
        <main className="flex-1">{children}</main>
        <SiteFooter />
        <CommandPalette tracks={tracks} />
        <Analytics />
      </body>
    </html>
  );
}
