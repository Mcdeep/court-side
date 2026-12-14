/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import { devtools } from "@tanstack/devtools-vite";

import { tanstackStart } from "@tanstack/react-start/plugin/vite";

import viteReact from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import netlify from "@netlify/vite-plugin-tanstack-start";
import { playwright } from "@vitest/browser-playwright";

const config = defineConfig({
  resolve: { tsconfigPaths: true },
  optimizeDeps: {
    include: [
      "@clerk/react",
      "@clerk/react/internal",
      "@clerk/shared/error",
      "@clerk/shared/getEnvVariable",
      "@clerk/shared/getToken",
      "@clerk/shared/htmlSafeJson",
      "@clerk/shared/underscore",
      "@tanstack/router-core",
      "@tanstack/router-core/isServer",
      "@tanstack/router-core/ssr/client",
      "seroval",
    ],
  },
  plugins: [devtools(), netlify(), tailwindcss(), tanstackStart(), viteReact()],
  test: {
    passWithNoTests: true,
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          // Playwright specs in e2e/ run via `npm run test:e2e`, not vitest.
          // .claude/worktrees holds full repo copies made by Claude Code agents.
          exclude: [
            "e2e/**",
            "node_modules/**",
            ".claude/worktrees/**",
            "**/*.browser.test.{ts,tsx}",
          ],
        },
      },
      {
        // Layout tests that need real CSS and rendering, in headless Chromium.
        // Only the plugins a component needs: the app/server plugins don't
        // apply to a bare component render.
        plugins: [tailwindcss(), viteReact()],
        resolve: { tsconfigPaths: true },
        test: {
          name: "browser",
          include: ["src/**/*.browser.test.{ts,tsx}"],
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(),
            instances: [{ browser: "chromium" }],
          },
        },
      },
    ],
  },
});

export default config;
