import type { Metadata } from "next";
import { Playground } from "@/components/playground/Playground";
import { JsonLd } from "@/components/seo/JsonLd";
import { breadcrumbLd, freeOffer, pageMetadata, personLd } from "@/lib/seo";
import { absoluteUrl, site } from "@/config/site";

const path = "/playground/typescript";
const description =
  "Write TypeScript and TSX online: type errors as you type, types on hover, JavaScript and .d.ts output, and a live React preview. Free, no sign-up.";

export const metadata: Metadata = pageMetadata({
  title: "Online TypeScript playground with React (TSX)",
  description,
  path,
  keywords: [
    "TypeScript playground",
    "online TypeScript compiler",
    "TypeScript editor online",
    "TSX playground",
    "React TypeScript playground",
    "TypeScript to JavaScript",
    "TypeScript type checker online",
  ],
});

const ld = [
  breadcrumbLd([
    { name: "Playground", path: "/playground" },
    { name: "TypeScript", path },
  ]),
  {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: `${site.name} TypeScript Playground`,
    url: absoluteUrl(path),
    description,
    applicationCategory: "DeveloperApplication",
    applicationSubCategory: "Code editor",
    operatingSystem: "Any (runs in the browser)",
    browserRequirements: "Requires JavaScript and a modern browser",
    isAccessibleForFree: true,
    offers: freeOffer,
    author: personLd,
    featureList: [
      "Type checking with the TypeScript compiler while you type",
      "Types on hover, autocomplete and ^? type queries",
      "JavaScript output and .d.ts declaration files",
      "Run TypeScript and see the console",
      "Live React preview for TSX with typed props, state and events",
      "Compiler options as comments, for example // @noUncheckedIndexedAccess: true",
      "Examples for unions, generics, utility types, conditional types and React",
    ],
  },
];

export default function TypeScriptPlaygroundPage() {
  return (
    <>
      <JsonLd data={ld} />
      <h1 className="sr-only">TypeScript playground</h1>
      <Playground initialMode="typescript" />
    </>
  );
}
