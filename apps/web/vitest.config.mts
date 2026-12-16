import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    include: ["src/**/*.test.{ts,tsx}"],
    // Browser-only tests run with vitest.browser.config.mts (npm run test:browser).
    exclude: [...configDefaults.exclude, "src/**/*.browser.test.{ts,tsx}"],
  },
});
