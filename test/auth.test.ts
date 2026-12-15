import { afterEach, describe, expect, test } from "vitest";
import { authenticate } from "../src/auth.js";
import { startServer, type RunningServer } from "../src/server.js";

const laptopToken = "l".repeat(32);
const desktopToken = "d".repeat(40);
const machines = [
  { name: "laptop1", token: laptopToken },
  { name: "desktop", token: desktopToken },
];

describe("authenticate", () => {
  test("resolves a bearer token to its machine", () => {
    expect(authenticate(machines, `Bearer ${desktopToken}`)).toBe("desktop");
  });

  test("accepts the scheme in any case", () => {
    expect(authenticate(machines, `bearer ${laptopToken}`)).toBe("laptop1");
  });

  test.each([
    ["no header", undefined],
    ["an empty header", ""],
    ["an unknown token", `Bearer ${"x".repeat(32)}`],
    ["the start of a real token", `Bearer ${desktopToken.slice(0, 32)}`],
    ["a real token with more after it", `Bearer ${laptopToken}x`],
    ["another scheme", `Basic ${laptopToken}`],
    ["a bare token", laptopToken],
    ["no token", "Bearer "],
  ])("resolves no machine from %s", (_case, header) => {
    expect(authenticate(machines, header)).toBeUndefined();
  });
});

describe("every endpoint but /healthz", () => {
  let server: RunningServer | undefined;

  afterEach(async () => {
    await server?.close();
    server = undefined;
  });

  async function get(path: string, authorization?: string): Promise<number> {
    server ??= await startServer({ port: 0, machines });
    const headers: Record<string, string> = authorization ? { authorization } : {};
    const response = await fetch(new URL(path, server.url), { headers });
    return response.status;
  }

  test("answers 401 without a token", async () => {
    expect(await get("/nowhere")).toBe(401);
  });

  test("answers 401 with a wrong token", async () => {
    expect(await get("/nowhere", `Bearer ${"x".repeat(32)}`)).toBe(401);
  });

  test("lets a valid token through to routing", async () => {
    expect(await get("/nowhere", `Bearer ${laptopToken}`)).toBe(404);
  });
});
