// Packages available in the React / web preview. Everything else is fetched from esm.sh on demand.
// Shared packages are marked "external" so every library uses the same React, Redux, etc.

const CDN = "https://esm.sh";

const VERSIONS: Record<string, string> = {
  react: "19.3.1",
  "react-dom": "19.3.1",
  redux: "5.0.1",
  "react-redux": "9.3.1",
  "@reduxjs/toolkit": "2.16.0",
  immer: "11",
  reselect: "5",
  "redux-thunk": "3",
  "react-router": "7.18.8",
  "react-router-dom": "7.18.8",
  zustand: "5.1.0",
  "@tanstack/react-query": "5.108.9",
  "@tanstack/query-core": "5.108.9",
};

const SUBPATHS: Record<string, string[]> = {
  react: ["", "/jsx-runtime", "/jsx-dev-runtime"],
  "react-dom": ["", "/client", "/server"],
  "@reduxjs/toolkit": ["", "/query", "/query/react", "/react"],
  "react-router": ["", "/dom"],
  zustand: ["", "/middleware", "/shallow", "/vanilla", "/react/shallow", "/traditional"],
};

const EXTERNAL = Object.keys(VERSIONS).join(",");

export function cdnUrl(spec: string, opts: { external?: boolean } = {}) {
  // a package root must not mark itself external (it would import itself);
  // subpaths keep their own package external so they share the root instance
  const pkg = packageName(spec);
  const self = pkg.replace(/@[^@/]+$/, "");
  const isRoot = spec === pkg;
  const ext = EXTERNAL.split(",")
    .filter((p) => !(isRoot && p === self))
    .join(",");
  const q = opts.external === false ? "dev" : `external=${ext}&dev`;
  return `${CDN}/${spec}?${q}`;
}

export function packageName(spec: string) {
  const parts = spec.split("/");
  return spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

export function buildImportMap() {
  const imports: Record<string, string> = {};
  for (const [name, version] of Object.entries(VERSIONS)) {
    for (const sub of SUBPATHS[name] ?? [""]) {
      imports[name + sub] = cdnUrl(`${name}@${version}${sub}`);
    }
  }
  return { imports };
}

export const IMPORT_MAP = buildImportMap();

/** URL for a bare import that is not in the import map (React preview). */
export function resolveBare(spec: string) {
  if (IMPORT_MAP.imports[spec]) return spec;
  const name = packageName(spec);
  const version = VERSIONS[name];
  const rest = spec.slice(name.length);
  return cdnUrl(`${name}${version ? "@" + version : ""}${rest}`);
}

/** URL for a bare import inside the plain-JS worker (no import maps there, so bundle deps). */
export function resolveBareForWorker(spec: string) {
  const name = packageName(spec);
  const version = VERSIONS[name];
  const rest = spec.slice(name.length);
  return `${CDN}/${name}${version ? "@" + version : ""}${rest}`;
}

export const AVAILABLE_PACKAGES = Object.keys(VERSIONS).filter((p) => !p.startsWith("@tanstack/query-core"));
