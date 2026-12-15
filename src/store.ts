import { randomInt } from "node:crypto";
import Database from "better-sqlite3";

export interface StoreOptions {
  /** SQLite file. */
  path: string;
  /** A session seen within this many minutes is online. */
  onlineMinutes: number;
  /** The clock. Defaults to the system's. */
  now?: () => Date;
  /** Makes the 4 characters after `<machine>-` in a new session's name. Defaults to random `[a-z0-9]`. */
  suffix?: () => string;
}

export interface Session {
  /** Claude Code's `session_id`. */
  id: string;
  machine: string;
  name: string;
}

/** A request the store refuses. The message is meant for the model that made it. */
export class StoreError extends Error {
  override name = "StoreError";
}

export interface SessionListing {
  name: string;
  machine: string;
  online: boolean;
  /** UTC, ISO 8601. */
  lastSeen: string;
}

export interface Store {
  /** Registers a session by Claude Code's `session_id`, or recognises a known one, and marks it seen. */
  register(machine: string, sessionId: string): Session;
  /** Resolves a tool call's `as` to a session of the caller's machine, and marks it seen. */
  actAs(machine: string, name: string): Session;
  /** Renames the session `as` names. The new name must start with `<machine>-`, be `[a-z0-9-]{3,32}`, and be free. */
  rename(machine: string, as: string, name: string): Session;
  /** Every session, by name. */
  listSessions(): SessionListing[];
  close(): void;
}

export function openStore(options: StoreOptions): Store {
  const now = options.now ?? (() => new Date());
  const suffix = options.suffix ?? randomSuffix;
  const db = new Database(options.path);
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      machine TEXT NOT NULL,
      name TEXT NOT NULL UNIQUE,
      last_seen TEXT NOT NULL
    ) STRICT;
  `);

  const insert = db.prepare<[string, string, string, string]>(
    "INSERT INTO sessions (id, machine, name, last_seen) VALUES (?, ?, ?, ?)",
  );
  const byId = db.prepare<[string], Session>("SELECT id, machine, name FROM sessions WHERE id = ?");
  const byName = db.prepare<[string], Session>("SELECT id, machine, name FROM sessions WHERE name = ?");
  const markSeen = db.prepare<[string, string]>("UPDATE sessions SET last_seen = ? WHERE id = ?");
  const all = db.prepare<[], { name: string; machine: string; last_seen: string }>(
    "SELECT name, machine, last_seen FROM sessions ORDER BY name",
  );
  const setName = db.prepare<[string, string]>("UPDATE sessions SET name = ? WHERE id = ?");

  function actAs(machine: string, name: string): Session {
    const session = byName.get(name);
    if (session?.machine !== machine) {
      throw new StoreError(`as: "${name}" isn't a session on this machine. Pass the name the SessionStart hook gave you.`);
    }
    markSeen.run(now().toISOString(), session.id);
    return session;
  }

  return {
    register(machine, sessionId) {
      const known = byId.get(sessionId);
      if (known) {
        if (known.machine !== machine) throw new StoreError("this session belongs to another machine");
        markSeen.run(now().toISOString(), sessionId);
        return known;
      }
      let name: string;
      do name = `${machine}-${suffix()}`;
      while (byName.get(name));
      insert.run(sessionId, machine, name, now().toISOString());
      return { id: sessionId, machine, name };
    },
    actAs,
    rename(machine, as, name) {
      const session = actAs(machine, as);
      if (!name.startsWith(`${machine}-`)) throw new StoreError(`name must start with "${machine}-"`);
      if (!/^[a-z0-9-]{3,32}$/.test(name)) throw new StoreError("name must be 3 to 32 characters of a-z, 0-9 and -");
      const holder = byName.get(name);
      if (holder && holder.id !== session.id) throw new StoreError(`name "${name}" is taken`);
      setName.run(name, session.id);
      return { ...session, name };
    },
    listSessions() {
      const onlineSince = now().getTime() - options.onlineMinutes * 60_000;
      return all.all().map((row) => ({
        name: row.name,
        machine: row.machine,
        online: Date.parse(row.last_seen) >= onlineSince,
        lastSeen: row.last_seen,
      }));
    },
    close() {
      db.close();
    },
  };
}

const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";

function randomSuffix(): string {
  let chars = "";
  for (let i = 0; i < 4; i++) chars += alphabet[randomInt(alphabet.length)];
  return chars;
}
