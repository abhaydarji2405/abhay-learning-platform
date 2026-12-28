import type { Metadata } from "next";
import { Playground } from "@/components/playground/Playground";
import { JsonLd } from "@/components/seo/JsonLd";
import { breadcrumbLd, freeOffer, pageMetadata, personLd } from "@/lib/seo";
import { absoluteUrl, site } from "@/config/site";

const path = "/playground/python";
const description =
  "Write and run Python online: real Python 3.14 in your browser with classes, asyncio, SQLite and clear error messages. Nothing to install. Free, no sign-up.";

export const metadata: Metadata = pageMetadata({
  title: "Online Python playground: run Python in the browser",
  description,
  path,
  keywords: [
    "Python playground",
    "run Python online",
    "online Python compiler",
    "Python editor online",
    "Python in the browser",
    "Python interpreter online",
    "practise Python online",
  ],
});

const ld = [
  breadcrumbLd([
    { name: "Playground", path: "/playground" },
    { name: "Python", path },
  ]),
  {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: `${site.name} Python Playground`,
    url: absoluteUrl(path),
    description,
    applicationCategory: "DeveloperApplication",
    applicationSubCategory: "Code editor",
    operatingSystem: "Any (runs in the browser)",
    browserRequirements: "Requires JavaScript, WebAssembly and a modern browser",
    isAccessibleForFree: true,
    offers: freeOffer,
    author: personLd,
    featureList: [
      "Run Python 3.14 in the browser, without a server",
      "The standard library, including asyncio, dataclasses, sqlite3 and unittest",
      "Error messages that point to your own lines",
      "Examples for classes, generators, decorators, async code and databases",
      "Share your code with a link",
    ],
  },
];

export default function PythonPlaygroundPage() {
  return (
    <>
      <JsonLd data={ld} />
      <h1 className="sr-only">Python playground</h1>
      <Playground initialMode="python" />
    </>
  );
}
