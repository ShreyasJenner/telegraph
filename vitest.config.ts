import { configDefaults, defineConfig } from "vitest/config";

// The Docker test needs a Docker daemon: `npm run test:docker` runs it on its own.
export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, "test/docker.test.ts"],
  },
});
