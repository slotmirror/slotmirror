import { defineConfig } from "vitest/config";

// Property tests in warn mode: the default config skips them, and CI runs them in their own job.
export default defineConfig({
  test: {
    name: "property",
    environment: "node",
    include: ["**/*.property.node.test.{ts,tsx}"],
    exclude: ["**/node_modules/**", "waitlist/**", "website/**"],
    testTimeout: 30_000,
  },
});
