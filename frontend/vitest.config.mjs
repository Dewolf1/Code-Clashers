import { defineConfig } from "vitest/config";
import { transformWithEsbuild } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

export default defineConfig({
  plugins: [{
    name: "jsx-in-next-js-files",
    enforce: "pre",
    transform(code, id) {
      if (/\/src\/.*\.js$/.test(id)) return transformWithEsbuild(code, id, {loader:"jsx",jsx:"automatic"});
    },
  }, react()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: { setupFiles: ["./tests/setup.js"], environment: "jsdom", include: ["tests/**/*.test.jsx"] },
});
