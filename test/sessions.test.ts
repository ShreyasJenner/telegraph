import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { openStore, StoreError, type Store, type StoreOptions } from "../src/store.js";

let dir: string;
let path: string;
let clock: Date;
let store: Store;

function open(options: Partial<StoreOptions> = {}): Store {
  return openStore({ path, machines: ["laptop1", "desktop"], onlineMinutes: 10, now: () => clock, ...options });
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "telegraph-"));
  path = join(dir, "telegraph.db");
  clock = new Date("2026-03-01T12:00:00.000Z");
  store = open();
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("registering a session", () => {
  test("names a new session after its machine, with 4 random characters", () => {
    expect(store.register("laptop1", "session-a").name).toMatch(/^laptop1-[a-z0-9]{4}$/);
  });

  test("a resumed session keeps its name", () => {
    const first = store.register("laptop1", "session-a").name;
    expect(store.register("laptop1", "session-a").name).toBe(first);
  });

  test("a session keeps its name when the server restarts", () => {
    const first = store.register("laptop1", "session-a").name;
    store.close();
    store = open();
    expect(store.register("laptop1", "session-a").name).toBe(first);
  });

  test("a new session_id, as after /clear, gets a new name", () => {
    const first = store.register("laptop1", "session-a").name;
    expect(store.register("laptop1", "session-b").name).not.toBe(first);
  });

  test("draws again when the random name is taken", () => {
    store.close();
    const suffixes = ["ab12", "ab12", "cd34"];
    store = open({ suffix: () => suffixes.shift() ?? "zz99" });
    store.register("laptop1", "session-a");
    expect(store.register("laptop1", "session-b").name).toBe("laptop1-cd34");
  });

  test("refuses a session_id that another machine registered", () => {
    store.register("laptop1", "session-a");
    expect(() => store.register("desktop", "session-a")).toThrow(
      new StoreError("this session belongs to another machine"),
    );
  });
});

function minutesLater(minutes: number): void {
  clock = new Date(clock.getTime() + minutes * 60_000);
}

describe("listing sessions", () => {
  test("lists every machine's sessions, by name, with when each was last seen", () => {
    const names = { a: store.register("laptop1", "session-a").name, b: store.register("desktop", "session-b").name };
    expect(store.listSessions()).toEqual([
      { name: names.b, machine: "desktop", online: true, lastSeen: "2026-03-01T12:00:00.000Z" },
      { name: names.a, machine: "laptop1", online: true, lastSeen: "2026-03-01T12:00:00.000Z" },
    ]);
  });

  test("a session seen exactly TELEGRAPH_ONLINE_MINUTES ago is still online", () => {
    store.register("laptop1", "session-a");
    minutesLater(10);
    expect(store.listSessions()[0]?.online).toBe(true);
  });

  test("a session not seen for longer is offline", () => {
    store.register("laptop1", "session-a");
    minutesLater(10.001);
    expect(store.listSessions()[0]?.online).toBe(false);
  });

  test("registering a known session again counts as seeing it", () => {
    store.register("laptop1", "session-a");
    minutesLater(30);
    store.register("laptop1", "session-a");
    expect(store.listSessions()[0]).toMatchObject({ online: true, lastSeen: "2026-03-01T12:30:00.000Z" });
  });
});


describe("acting as a session", () => {
  test("resolves a session of the caller's machine and counts as seeing it", () => {
    const session = store.register("laptop1", "session-a");
    minutesLater(30);
    expect(store.actAs("laptop1", session.name)).toEqual(session);
    expect(store.listSessions()[0]).toMatchObject({ online: true, lastSeen: "2026-03-01T12:30:00.000Z" });
  });

  test("refuses a session of another machine", () => {
    const session = store.register("desktop", "session-a");
    expect(() => store.actAs("laptop1", session.name)).toThrow(
      new StoreError(`as: "${session.name}" isn't a session on this machine. Pass the name the SessionStart hook gave you.`),
    );
  });

  test("refuses an unknown name", () => {
    expect(() => store.actAs("laptop1", "laptop1-zz99")).toThrow(
      new StoreError('as: "laptop1-zz99" isn\'t a session on this machine. Pass the name the SessionStart hook gave you.'),
    );
  });
});

describe("renaming a session", () => {
  test("the session answers to its new name, and not its old one", () => {
    const old = store.register("laptop1", "session-a").name;
    store.rename("laptop1", old, "laptop1-builder");
    expect(store.listSessions().map((session) => session.name)).toEqual(["laptop1-builder"]);
  });

  test("a resumed session keeps its new name", () => {
    const old = store.register("laptop1", "session-a").name;
    store.rename("laptop1", old, "laptop1-builder");
    expect(store.register("laptop1", "session-a").name).toBe("laptop1-builder");
  });

  test("accepts a 32-character name", () => {
    const old = store.register("laptop1", "session-a").name;
    const name = `laptop1-${"b".repeat(24)}`;
    expect(store.rename("laptop1", old, name).name).toBe(name);
  });

  test("accepts the session's own name", () => {
    const old = store.register("laptop1", "session-a").name;
    expect(store.rename("laptop1", old, old).name).toBe(old);
  });

  test("refuses a name that doesn't start with the machine's", () => {
    const old = store.register("laptop1", "session-a").name;
    expect(() => store.rename("laptop1", old, "desktop-builder")).toThrow(
      new StoreError('name must start with "laptop1-"'),
    );
  });

  test.each([
    ["a capital", "laptop1-Builder"],
    ["an underscore", "laptop1-the_builder"],
    ["more than 32 characters", `laptop1-${"b".repeat(25)}`],
  ])("refuses a name with %s", (_case, name) => {
    const old = store.register("laptop1", "session-a").name;
    expect(() => store.rename("laptop1", old, name)).toThrow(
      new StoreError("name must be 3 to 32 characters of a-z, 0-9 and -"),
    );
  });

  test("refuses a name another session has", () => {
    const old = store.register("laptop1", "session-a").name;
    const other = store.register("laptop1", "session-b").name;
    expect(() => store.rename("laptop1", old, other)).toThrow(new StoreError(`name "${other}" is taken`));
  });

  test("refuses to rename another machine's session", () => {
    const theirs = store.register("desktop", "session-a").name;
    expect(() => store.rename("laptop1", theirs, "laptop1-builder")).toThrow(StoreError);
  });
});
