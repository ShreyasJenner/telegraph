import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { Client } from "@modelcontextprotocol/client";
import { connect, desktopToken, laptopToken, startHarness, type Era, type Harness } from "./harness.js";

let harness: Harness;
const clients: Client[] = [];

beforeEach(async () => {
  harness = await startHarness(["a111", "b222", "c333"]);
});

afterEach(async () => {
  for (const client of clients.splice(0)) await client.close();
  await harness.close();
});

async function hook(name: string, token: string, body: unknown) {
  const response = await fetch(new URL(`/v1/hooks/${name}`, harness.server.url), {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return response.text();
}

describe("the request log", () => {
  test("has one JSON line per request, with the machine and session", async () => {
    await hook("session-start", laptopToken, { session_id: "session-alice" });
    const logs = harness.logs();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toEqual({
      time: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/),
      level: "info",
      method: "POST",
      path: "/v1/hooks/session-start",
      status: 200,
      duration_ms: expect.any(Number),
      machine: "laptop1",
      session: "laptop1-a111",
    });
  });
});

describe("the request log", () => {
  test("names the session a wait is for, and leaves the query out of the path", async () => {
    const url = new URL("/v1/wait?session_id=session-alice&timeout=0", harness.server.url);
    await (await fetch(url, { headers: { authorization: `Bearer ${laptopToken}` } })).text();
    expect(harness.logs()).toEqual([
      expect.objectContaining({ method: "GET", path: "/v1/wait", status: 200, machine: "laptop1", session: "laptop1-a111" }),
    ]);
  });

  test("logs a refused request with its status and no machine", async () => {
    await hook("session-start", "x".repeat(32), { session_id: "session-alice" });
    expect(harness.logs()).toEqual([expect.objectContaining({ path: "/v1/hooks/session-start", status: 401 })]);
    expect(harness.logs()[0]).not.toHaveProperty("machine");
  });

  test("holds no message body and no token", async () => {
    const marker = "MARKER-7f3a9c";
    harness.store.register("laptop1", "session-alice");
    harness.store.register("desktop", "session-carol");
    const laptop = await connect(harness.server, laptopToken, "legacy");
    clients.push(laptop);
    await laptop.callTool({ name: "send", arguments: { as: "laptop1-a111", to: "desktop", body: `hello ${marker}` } });
    // The prompt hook hands the body back in its response, and a wrong token is sent once.
    expect(await hook("prompt", desktopToken, { session_id: "session-carol" })).toContain(marker);
    await hook("prompt", `${desktopToken}x`, { session_id: "session-carol" });

    const raw = harness.rawLogs();
    expect(raw).toContain("/v1/hooks/prompt");
    for (const secret of [marker, laptopToken, desktopToken, "Bearer"]) expect(raw).not.toContain(secret);
  });
});

describe.each<[string, Era]>([
  ["the 2025 handshake", "legacy"],
  ["2026-07-28", { pin: "2026-07-28" }],
])("over %s, the request log", (_era, era) => {
  test("names the session a tool call acts as", async () => {
    harness.store.register("laptop1", "session-alice");
    const client = await connect(harness.server, laptopToken, era);
    clients.push(client);
    await client.callTool({ name: "list_sessions", arguments: { as: "laptop1-a111" } });
    expect(harness.logs().filter((entry) => entry.session !== undefined)).toEqual([
      expect.objectContaining({ method: "POST", path: "/mcp", status: 200, machine: "laptop1", session: "laptop1-a111" }),
    ]);
  });
});
