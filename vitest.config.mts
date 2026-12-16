import { defineConfig } from "vitest/config";

/**
 * Root config so Vitest never walks up out of the repo and picks up a stray
 * vite.config.ts from the home directory. Packages and apps inherit it when
 * they run `vitest run` without a config of their own.
 */
export default defineConfig({
  test: {
    environment: "node",
    include: ["**/__tests__/**/*.test.ts?(x)", "**/*.test.ts?(x)"],
    exclude: ["**/node_modules/**", "**/dist/**", "**/.next/**", "**/.turbo/**"],
  },
});
