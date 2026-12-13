import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /**
   * The editor is entirely client-side — no route handlers, no server actions,
   * no middleware, and no server image optimisation. Exporting it as static
   * files is therefore not a compromise: it is what the app already is, and it
   * keeps the local-first promise honest by making the build deployable to any
   * static host (or opened from a file share) rather than to one vendor.
   */
  output: "export",

  /**
   * Sub-path for hosts that serve the site below the domain root — GitHub Pages
   * project sites live at `user.github.io/<repo>/`, so every asset URL needs
   * that prefix or the page loads with no styles and no scripts.
   *
   * Opt-in via the environment, set only by the Pages workflow. Local dev and
   * Vercel stay at the root, where a prefix would break them.
   */
  basePath: process.env.NEXT_PUBLIC_BASE_PATH || undefined,

  /**
   * Workspace packages ship raw TypeScript rather than a build step — one less
   * thing to run, and edits to a package are reflected instantly in dev.
   * Next must therefore compile them itself.
   */
  transpilePackages: [
    "@mooney/types",
    "@mooney/utils",
    "@mooney/timeline-engine",
    "@mooney/media-engine",
    "@mooney/animation-engine",
    "@mooney/render-engine",
    "@mooney/project-io",
    "@mooney/playback-engine",
    "@mooney/history-engine",
    "@mooney/mask-engine",
    "@mooney/caption-engine",
    "@mooney/color-engine",
    "@mooney/ui",
  ],
};

export default nextConfig;
