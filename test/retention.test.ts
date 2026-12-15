import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { startRetention } from "../src/retention.js";
import { openStore, StoreError, type Session, type Store } from "../src/store.js";

const limits = { readDays: 7, unreadDays: 30, sessionDays: 30 };
const start = Date.parse("2026-03-01T12:00:00.000Z");
const day = 86_400_000;

let dir: string;
let clock: Date;
let store: Store;
let alice: Session;
let carol: Session;

/** Moves the clock to `days` after the start. */
function at(days: number): void {
  clock = new Date(start + days * day);
}

/** Marks sessions seen now, so the session limit leaves them be. */
function keepAlive(...sessions: Session[]): void {
  for (const session of sessions) store.register(session.machine, session.id);
}

/** Whether `session` can still reply_to message `id`, which it sent or received. */
function canReplyTo(session: Session, id: number): boolean {
  try {
    store.send(session, { to: session.name, body: "re", replyTo: id });
    return true;
  } catch (error) {
    if (error instanceof StoreError) return false;
    throw error;
  }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "telegraph-"));
  at(0);
  store = openStore({ path: join(dir, "telegraph.db"), machines: ["laptop1", "desktop"], onlineMinutes: 10, now: () => clock });
  alice = store.register("laptop1", "session-alice");
  carol = store.register("desktop", "session-carol");
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("the read limit", () => {
  test("keeps a message read exactly TELEGRAPH_READ_DAYS ago", () => {
    const [id] = store.send(alice, { to: carol.name, body: "hello" });
    store.inbox(carol);
    at(7);
    keepAlive(alice, carol);
    store.purge(limits);
    expect(canReplyTo(carol, id!)).toBe(true);
  });

  test("deletes a message read longer ago", () => {
    const [id] = store.send(alice, { to: carol.name, body: "hello" });
    store.inbox(carol);
    at(7.001);
    keepAlive(alice, carol);
    store.purge(limits);
    expect(canReplyTo(carol, id!)).toBe(false);
  });

  test("counts from when the message was read, not sent", () => {
    const [id] = store.send(alice, { to: carol.name, body: "hello" });
    at(20);
    keepAlive(alice, carol);
    store.inbox(carol);
    at(21);
    store.purge(limits);
    expect(canReplyTo(carol, id!)).toBe(true);
  });
});

describe("the unread limit", () => {
  const unread = (session: Session) => store.inbox(session, { peek: true }).map((message) => message.id);

  test("keeps a message sent exactly TELEGRAPH_UNREAD_DAYS ago", () => {
    const sent = store.send(alice, { to: carol.name, body: "hello" });
    at(30);
    keepAlive(alice, carol);
    store.purge(limits);
    expect(unread(carol)).toEqual(sent);
  });

  test("deletes an unread message sent longer ago", () => {
    store.send(alice, { to: carol.name, body: "hello" });
    at(30.001);
    keepAlive(alice, carol);
    store.purge(limits);
    expect(unread(carol)).toEqual([]);
  });
});

describe("the session limit", () => {
  const names = () => store.listSessions().map((session) => session.name);

  test("keeps a session seen exactly TELEGRAPH_SESSION_DAYS ago", () => {
    at(30);
    keepAlive(alice);
    store.purge(limits);
    expect(names()).toEqual([carol.name, alice.name]);
  });

  test("drops a session not seen for longer", () => {
    at(30.001);
    keepAlive(alice);
    store.purge(limits);
    expect(names()).toEqual([alice.name]);
  });

  test("drops the dropped session's mail with it", () => {
    at(10);
    const [id] = store.send(alice, { to: carol.name, body: "still there?" });
    at(30.001);
    keepAlive(alice);
    store.purge(limits);
    expect(canReplyTo(alice, id!)).toBe(false);
  });

  test("leaves mail the dropped session sent with its recipients", () => {
    const sent = store.send(carol, { to: alice.name, body: "bye" });
    at(30.001);
    keepAlive(alice);
    store.purge({ ...limits, unreadDays: 60 });
    expect(store.inbox(alice, { peek: true }).map((message) => message.id)).toEqual(sent);
  });
});

describe("the retention schedule", () => {
  const hour = 3_600_000;
  const names = () => store.listSessions().map((session) => session.name);

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("purges at startup", () => {
    at(31);
    keepAlive(alice);
    const retention = startRetention(store, limits);
    retention.stop();
    expect(names()).toEqual([alice.name]);
  });

  test("purges again every hour", () => {
    const retention = startRetention(store, limits);
    at(31);
    keepAlive(alice);
    vi.advanceTimersByTime(hour);
    retention.stop();
    expect(names()).toEqual([alice.name]);
  });

  test("waits the full hour before purging again", () => {
    const retention = startRetention(store, limits);
    at(31);
    keepAlive(alice);
    vi.advanceTimersByTime(hour - 1);
    retention.stop();
    expect(names()).toEqual([carol.name, alice.name]);
  });

  test("purges no more once stopped", () => {
    const retention = startRetention(store, limits);
    retention.stop();
    at(31);
    keepAlive(alice);
    vi.advanceTimersByTime(hour);
    expect(names()).toEqual([carol.name, alice.name]);
  });
});
