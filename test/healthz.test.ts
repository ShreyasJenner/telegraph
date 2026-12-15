import { afterEach, expect, test } from "vitest";
import { startServer, type RunningServer } from "../src/server.js";

let server: RunningServer | undefined;

afterEach(async () => {
  await server?.close();
  server = undefined;
});

test("healthz answers 200 ok without a token", async () => {
  server = await startServer({ port: 0, machines: [{ name: "laptop1", token: "l".repeat(32) }] });

  const response = await fetch(new URL("/healthz", server.url));

  expect(response.status).toBe(200);
  expect(await response.text()).toBe("ok");
});
