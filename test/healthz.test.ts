import { afterEach, expect, test } from "vitest";
import { startHarness, type Harness } from "./harness.js";

let harness: Harness | undefined;

afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

test("healthz answers 200 ok without a token", async () => {
  harness = await startHarness();

  const response = await fetch(new URL("/healthz", harness.server.url));

  expect(response.status).toBe(200);
  expect(await response.text()).toBe("ok");
});
