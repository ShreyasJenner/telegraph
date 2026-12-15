import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { openStore, StoreError, type Session, type Store } from "../src/store.js";

let dir: string;
let clock: Date;
let store: Store;
let alice: Session;
let bob: Session;
let carol: Session;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "telegraph-"));
  clock = new Date("2026-03-01T12:00:00.000Z");
  const suffixes = ["a111", "b222", "c333"];
  store = openStore({
    suffix: () => suffixes.shift() ?? "z999",
    path: join(dir, "telegraph.db"),
    machines: ["laptop1", "desktop", "laptop2"],
    onlineMinutes: 10,
    now: () => clock,
  });
  alice = store.register("laptop1", "session-alice");
  bob = store.register("laptop1", "session-bob");
  carol = store.register("desktop", "session-carol");
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("sending to a session", () => {
  test("the mail arrives in that session's inbox", () => {
    const [id] = store.send(alice, { to: carol.name, body: "hello" });
    expect(store.inbox(carol)).toEqual([
      { id, from: alice.name, to: carol.name, body: "hello", sentAt: "2026-03-01T12:00:00.000Z" },
    ]);
  });

  test("mail to an offline session waits for it", () => {
    clock = new Date("2026-03-02T12:00:00.000Z");
    const sent = store.send(alice, { to: carol.name, body: "hello" });
    clock = new Date("2026-03-05T12:00:00.000Z");
    expect(store.inbox(carol).map((message) => message.id)).toEqual(sent);
  });

  test("mail sent to a session's old name stays with it after a rename", () => {
    const sent = store.send(alice, { to: carol.name, body: "hello" });
    const renamed = store.rename("desktop", carol.name, "desktop-reviewer");
    expect(store.inbox(renamed).map((message) => message.id)).toEqual(sent);
  });

  test("shows the sender's name as it was when it sent", () => {
    store.send(alice, { to: carol.name, body: "hello" });
    store.rename("laptop1", alice.name, "laptop1-builder");
    expect(store.inbox(carol)[0]?.from).toBe("laptop1-a111");
  });

  test("refuses an unknown name, listing who is there", () => {
    expect(() => store.send(alice, { to: "laptop1-zz99", body: "hello" })).toThrow(
      new StoreError(
        'no session or machine is named "laptop1-zz99". Sessions: desktop-c333, laptop1-a111, laptop1-b222. Machines: desktop, laptop1, laptop2.',
      ),
    );
  });
});

describe("reading the inbox", () => {
  const ids = (messages: { id: number }[]) => messages.map((message) => message.id);

  test("gives unread mail oldest first", () => {
    const first = store.send(alice, { to: carol.name, body: "one" });
    const second = store.send(bob, { to: carol.name, body: "two" });
    expect(ids(store.inbox(carol))).toEqual([...first, ...second]);
  });

  test("marks what it gives as read", () => {
    store.send(alice, { to: carol.name, body: "one" });
    store.inbox(carol);
    expect(store.inbox(carol)).toEqual([]);
  });

  test("a peek leaves the mail unread", () => {
    const sent = store.send(alice, { to: carol.name, body: "one" });
    store.inbox(carol, { peek: true });
    expect(ids(store.inbox(carol))).toEqual(sent);
  });

  test("markRead marks only the given mail, and only the session's own", () => {
    const [first, second] = [...store.send(alice, { to: carol.name, body: "one" }), ...store.send(alice, { to: carol.name, body: "two" })];
    const [bobs] = store.send(alice, { to: bob.name, body: "bob's" });
    store.markRead(carol, [first!, bobs!]);
    expect([ids(store.inbox(carol)), ids(store.inbox(bob))]).toEqual([[second], [bobs]]);
  });

  test("holds only the session's own mail", () => {
    store.send(alice, { to: carol.name, body: "one" });
    expect(store.inbox(bob)).toEqual([]);
  });
});

describe("sending to a machine", () => {
  test("gives every session on it its own copy, marked with the machine", () => {
    const [toAlice, toBob] = store.send(carol, { to: "laptop1", body: "all hands" });
    const copy = { from: carol.name, toMachine: "laptop1", body: "all hands", sentAt: "2026-03-01T12:00:00.000Z" };
    expect([store.inbox(alice), store.inbox(bob)]).toEqual([
      [{ id: toAlice, to: alice.name, ...copy }],
      [{ id: toBob, to: bob.name, ...copy }],
    ]);
  });

  test("leaves out the sender", () => {
    store.send(alice, { to: "laptop1", body: "all hands" });
    expect(store.inbox(alice)).toEqual([]);
  });

  test("refuses a machine with no sessions", () => {
    expect(() => store.send(alice, { to: "laptop2", body: "anyone?" })).toThrow(
      new StoreError('machine "laptop2" has no sessions to send to'),
    );
  });

  test("refuses a machine whose only session is the sender", () => {
    expect(() => store.send(carol, { to: "desktop", body: "anyone?" })).toThrow(
      new StoreError('machine "desktop" has no sessions to send to, other than yours'),
    );
  });
});

describe("replying", () => {
  test("a reply to mail the sender received carries reply_to", () => {
    const [question] = store.send(alice, { to: carol.name, body: "ready?" });
    store.send(carol, { to: alice.name, body: "yes", replyTo: question! });
    expect(store.inbox(alice)[0]?.replyTo).toBe(question);
  });

  test("a reply to mail the sender sent carries reply_to", () => {
    const [question] = store.send(alice, { to: carol.name, body: "ready?" });
    store.send(alice, { to: carol.name, body: "nudge", replyTo: question! });
    expect(store.inbox(carol)[1]?.replyTo).toBe(question);
  });

  test("refuses reply_to naming someone else's mail", () => {
    const [question] = store.send(alice, { to: carol.name, body: "ready?" });
    expect(() => store.send(bob, { to: carol.name, body: "me too", replyTo: question! })).toThrow(
      new StoreError(`reply_to: no message ${question} that you sent or received`),
    );
  });

  test("refuses reply_to naming no message", () => {
    expect(() => store.send(bob, { to: carol.name, body: "me too", replyTo: 999 })).toThrow(
      new StoreError("reply_to: no message 999 that you sent or received"),
    );
  });
});

describe("the body limit", () => {
  test("accepts a body of 16,384 bytes", () => {
    expect(store.send(alice, { to: carol.name, body: "a".repeat(16_384) })).toHaveLength(1);
  });

  test("refuses a body of 16,385 bytes", () => {
    expect(() => store.send(alice, { to: carol.name, body: "a".repeat(16_385) })).toThrow(
      new StoreError("body is 16385 bytes of UTF-8; the most is 16384"),
    );
  });

  test("counts bytes, not characters", () => {
    expect(() => store.send(alice, { to: carol.name, body: "é".repeat(8_193) })).toThrow(
      new StoreError("body is 16386 bytes of UTF-8; the most is 16384"),
    );
  });
});
