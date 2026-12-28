import type { Metadata } from "next";
import { absoluteUrl, site } from "@/config/site";

/**
 * Per-page metadata with a canonical URL and matching Open Graph / Twitter fields.
 * Images come from each route's opengraph-image.tsx; Twitter falls back to those.
 */
export function pageMetadata({
  title,
  description,
  path,
  type = "website",
  noindex = false,
  imageAlt,
  keywords,
}: {
  /** page title without the site suffix (the root layout adds " | Learning Lab") */
  title: string;
  description: string;
  path: string;
  type?: "website" | "article";
  noindex?: boolean;
  /**
   * Alt text for this page's generated share image (route's opengraph-image.tsx, prerendered).
   * Set it to reference the image explicitly with a page-specific alt; omit it to let
   * Next.js pick up the file-based image and its static alt.
   */
  imageAlt?: string;
  /** page-specific keywords; without them the page gets the site-wide list from the root layout */
  keywords?: string[];
}): Metadata {
  const full = `${title} | ${site.name}`;
  const images = imageAlt
    ? [{ url: `${path === "/" ? "" : path}/opengraph-image`, width: 1200, height: 630, type: "image/png", alt: imageAlt }]
    : undefined;
  return {
    title,
    description,
    ...(keywords?.length ? { keywords } : {}),
    alternates: { canonical: path },
    openGraph: {
      type,
      siteName: site.name,
      locale: site.locale,
      url: path,
      title: full,
      description,
      ...(images ? { images } : {}),
    },
    twitter: { card: "summary_large_image", title: full, description, ...(images ? { images } : {}) },
    ...(noindex ? { robots: { index: false, follow: true } } : {}),
  };
}

/* ---------------- JSON-LD (schema.org) ---------------- */

type Json = Record<string, unknown>;

export const personLd: Json = {
  "@type": "Person",
  "@id": `${site.author.url}/#person`,
  name: site.author.name,
  url: site.author.url,
  jobTitle: site.author.jobTitle,
};

export const providerLd: Json = {
  "@type": "Organization",
  "@id": `${site.url}/#org`,
  name: site.name,
  url: site.url,
  logo: absoluteUrl("/brand/icon-512.png"),
  founder: { "@id": personLd["@id"] },
};

export function websiteLd(): Json {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        "@id": `${site.url}/#website`,
        name: site.name,
        alternateName: "Learning Lab by Abhay Darji",
        url: site.url,
        description: site.description,
        inLanguage: "en",
        publisher: { "@id": providerLd["@id"] },
        author: { "@id": personLd["@id"] },
        potentialAction: {
          "@type": "SearchAction",
          target: { "@type": "EntryPoint", urlTemplate: `${site.url}/?q={search_term_string}` },
          "query-input": "required name=search_term_string",
        },
      },
      providerLd,
      personLd,
    ],
  };
}

export function breadcrumbLd(items: { name: string; path: string }[]): Json {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [{ name: "Home", path: "/" }, ...items].map((it, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: it.name,
      item: absoluteUrl(it.path),
    })),
  };
}

export const freeOffer: Json = { "@type": "Offer", price: "0", priceCurrency: "USD", category: "Free" };

/** schema.org duration, e.g. 95 → "PT1H35M" */
export function isoDuration(minutes: number) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `PT${h ? `${h}H` : ""}${m || !h ? `${m}M` : ""}`;
}

/** Plain text for structured data: strips tags and collapses whitespace. */
export function plain(html: string, max = 600) {
  const text = html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}
