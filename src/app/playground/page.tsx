import type { Metadata } from "next";
import { Playground } from "@/components/playground/Playground";
import { JsonLd } from "@/components/seo/JsonLd";
import { breadcrumbLd, freeOffer, pageMetadata, personLd } from "@/lib/seo";
import { absoluteUrl, site } from "@/config/site";

const description =
  "Write and run JavaScript, TypeScript with live type checking, Python, React, HTML/CSS and SQL on real PostgreSQL, right in the browser. Free, no sign-up.";

export const metadata: Metadata = pageMetadata({ title: "Online JavaScript, TypeScript, Python, React & SQL playground", description, path: "/playground" });

const ld = [
  breadcrumbLd([{ name: "Playground", path: "/playground" }]),
  {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: `${site.name} Playground`,
    url: absoluteUrl("/playground"),
    description,
    applicationCategory: "DeveloperApplication",
    applicationSubCategory: "Code editor",
    operatingSystem: "Any (runs in the browser)",
    browserRequirements: "Requires JavaScript and a modern browser",
    isAccessibleForFree: true,
    offers: freeOffer,
    author: personLd,
    featureList: [
      "Run JavaScript and TypeScript",
      "Run Python 3.14 with its standard library",
      "TypeScript type checking, hover types and JavaScript output",
      "Live React preview with Redux Toolkit, React Router, Zustand and TanStack Query",
      "HTML/CSS preview",
      "SQL on PostgreSQL in the browser with a sample database",
      "Console output",
      "Starter templates",
    ],
  },
];

export default function PlaygroundPage() {
  return (
    <>
      <JsonLd data={ld} />
      <h1 className="sr-only">Code playground</h1>
      <Playground />
    </>
  );
}
