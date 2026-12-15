import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { Session } from "../src/store.js";
import { desktopToken, laptopToken, startHarness, type Harness } from "./harness.js";

let harness: Harness;
let alice: Session;
let bob: Session;
let carol: Session;

beforeEach(async () => {
  harness = await startHarness(["a111", "b222", "c333"]);
  alice = harness.store.register("laptop1", "session-alice");
  bob = harness.store.register("laptop1", "session-bob");
  carol = harness.store.register("desktop", "session-carol");
});

afterEach(async () => {
  await harness.close();
});

/** Waits for mail as `session_id` with a machine's token, and returns the status, text and seconds taken. */
async function wait(token: string, query: Record<string, string>) {
  const url = new URL("/v1/wait", harness.server.url);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  const started = performance.now();
  const response = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
  const text = await response.text();
  return { status: response.status, text, seconds: (performance.now() - started) / 1000 };
}

describe("waiting for mail", () => {
  test("answers at once when mail is already unread", async () => {
    harness.store.send(alice, { to: carol.name, body: "one" });
    harness.store.send(alice, { to: carol.name, body: "two" });
    const { status, text } = await wait(desktopToken, { session_id: "session-carol" });
    expect({ status, text }).toEqual({ status: 200, text: "mail: 2 from laptop1-a111\n" });
  });

  test("names each sender, oldest unread first", async () => {
    harness.store.send(bob, { to: carol.name, body: "one" });
    harness.store.send(alice, { to: carol.name, body: "two" });
    harness.store.send(bob, { to: carol.name, body: "three" });
    expect((await wait(desktopToken, { session_id: "session-carol" })).text).toBe("mail: 3 from laptop1-b222, laptop1-a111\n");
  });

  test("answers as soon as new mail arrives", async () => {
    const waiting = wait(desktopToken, { session_id: "session-carol", timeout: "60" });
    setTimeout(() => harness.store.send(alice, { to: carol.name, body: "hello" }), 200);
    const { text, seconds } = await waiting;
    expect({ text, quick: seconds < 5 }).toEqual({ text: "mail: 1 from laptop1-a111\n", quick: true });
  });

  test("answers none when the timeout passes without mail", async () => {
    const { text, seconds } = await wait(desktopToken, { session_id: "session-carol", timeout: "1" });
    expect({ text, waited: seconds >= 0.9 }).toEqual({ text: "none\n", waited: true });
  });

  test("marks nothing read", async () => {
    const sent = harness.store.send(alice, { to: carol.name, body: "hello" });
    await wait(desktopToken, { session_id: "session-carol" });
    expect(harness.store.inbox(carol, { peek: true }).map((message) => message.id)).toEqual(sent);
  });
});

describe("a wait request", () => {
  test.each(["-1", "301", "1.5", "soon", ""])("is refused with 400 for timeout=%s", async (timeout) => {
    expect((await wait(desktopToken, { session_id: "session-carol", timeout })).status).toBe(400);
  });

  test("accepts timeout=0, which only checks", async () => {
    expect((await wait(desktopToken, { session_id: "session-carol", timeout: "0" })).text).toBe("none\n");
  });

  test.each([["missing", {}], ["malformed", { session_id: "a b" }]])("is refused with 400 when session_id is %s", async (_case, query) => {
    expect((await wait(desktopToken, query)).status).toBe(400);
  });

  test("is refused with 403 for another machine's session", async () => {
    expect((await wait(laptopToken, { session_id: "session-carol", timeout: "0" })).status).toBe(403);
  });

  test("registers an unknown session_id", async () => {
    await wait(desktopToken, { session_id: "session-late", timeout: "0" });
    expect(harness.store.listSessions().map((session) => session.name)).toContain("desktop-z999");
  });

  test("counts as seeing the session", async () => {
    harness.setClock("2026-03-01T13:00:00.000Z");
    await wait(desktopToken, { session_id: "session-carol", timeout: "0" });
    expect(harness.store.listSessions().find((session) => session.name === carol.name)?.lastSeen).toBe("2026-03-01T13:00:00.000Z");
  });
});
