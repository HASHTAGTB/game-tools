import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileApi } from "./server/api.ts";
import { gitProxy } from "./server/gitProxy.ts";
import { play } from "./server/play.ts";
import { pyodide } from "./server/pyodide.ts";

export default defineConfig(({ mode }) => {
  // the GitHub App for "Sign in with GitHub" on localhost (.env.local; see proxy/README.md)
  const env = loadEnv(mode, process.cwd(), "GITHUB_");
  const app =
    env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET
      ? { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET }
      : null;
  return {
    // GitHub Pages serves the site from /<repo>/; the workflow passes that in as BASE
    base: process.env.BASE || "/",
    plugins: [react(), tailwindcss(), fileApi(), gitProxy(app), pyodide(), play()],
    resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
    server: {
      port: 7871,
      strictPort: true,
      watch: { ignored: ["**/characters/**", "**/.game-tools/**", "**/config.json"] },
    },
    preview: { port: 7871, strictPort: true },
  };
});
