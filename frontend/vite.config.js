import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");

function repoEnvExample() {
  const id = "virtual:repo-env-example";
  const resolved = "\0" + id;
  const file = path.join(repoRoot, ".env.example");
  return {
    name: "repo-env-example",
    resolveId: (source) => (source === id ? resolved : null),
    load(source) {
      if (source !== resolved) return null;
      this.addWatchFile(file);
      const text = fs.existsSync(file) ? fs.readFileSync(file, "utf-8") : "";
      return `export default ${JSON.stringify(text)}`;
    },
  };
}

export default defineConfig({
  plugins: [react(), repoEnvExample()],
  server: {
    port: 5173,
    fs: { allow: [repoRoot] },
  },
});
