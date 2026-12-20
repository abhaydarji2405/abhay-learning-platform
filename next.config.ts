import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Every lesson is static content built from ./content, so pages are fully prerendered
  // with generateStaticParams. Cache Components / Partial Prefetching are left off on purpose:
  // they expect a URL-independent "app shell", and every page here is defined by its URL.
  //
  // Unknown URLs 404 (dynamicParams = false), but ship the content folder anyway in case a
  // route ever renders on the server.
  outputFileTracingIncludes: {
    "/**": ["./content/**/*"],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
