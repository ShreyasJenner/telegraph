import { randomInt } from "node:crypto";
import Database from "better-sqlite3";

export interface StoreOptions {
  /** SQLite file. */
  path: string;
  /** The configured machines' names. */
  machines: readonly string[];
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

export interface Message {
  id: number;
  /** The sender's name when it sent. */
  from: string;
  /** The recipient's name when it was sent. */
  to: string;
  /** Set when the mail was sent to a whole machine: that machine's name. */
  toMachine?: string;
  body: string;
  /** The id of the message this answers. */
  replyTo?: number;
  /** UTC, ISO 8601. */
  sentAt: string;
}

export interface Draft {
  /** A session name or a machine name. */
  to: string;
  body: string;
  /** The id of a message the sender sent or received. */
  replyTo?: number;
}

/** How long the store keeps things, from `docs/design.md`, "Messages". */
export interface RetentionLimits {
  /** Read messages are deleted this many days after they were read. */
  readDays: number;
  /** Unread messages are deleted this many days after they were sent. */
  unreadDays: number;
  /** Sessions not seen for this many days are dropped, with their mail. */
  sessionDays: number;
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
  /** Sends mail from a session, and returns the new messages' ids. */
  send(from: Session, draft: Draft): number[];
  /** Calls `listener` whenever mail for the session is sent, until the returned function is called. */
  watch(session: Session, listener: () => void): () => void;
  /** A session's unread mail, oldest first. Marks it read, unless `peek` is set. */
  inbox(session: Session, options?: { peek?: boolean }): Message[];
  /** Marks some of a session's mail read. Ids that aren't the session's are ignored. */
  markRead(session: Session, ids: readonly number[]): void;
  /** Deletes what's past the limits. Anything exactly at a limit stays. */
  purge(limits: RetentionLimits): void;
  close(): void;
}

/** The most a message body can hold, in bytes of UTF-8. */
export const maxBodyBytes = 16_384;

export function openStore(options: StoreOptions): Store {
  const now = options.now ?? (() => new Date());
  const suffix = options.suffix ?? randomSuffix;
  const db = new Database(options.path);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      machine TEXT NOT NULL,
      name TEXT NOT NULL UNIQUE,
      last_seen TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      from_session TEXT NOT NULL,
      from_name TEXT NOT NULL,
      to_session TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
      to_name TEXT NOT NULL,
      to_machine TEXT,
      body TEXT NOT NULL,
      reply_to INTEGER,
      sent_at TEXT NOT NULL,
      read_at TEXT
    ) STRICT;
    CREATE INDEX IF NOT EXISTS messages_unread ON messages (to_session, id) WHERE read_at IS NULL;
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
  const byMachine = db.prepare<[string], Session>("SELECT id, machine, name FROM sessions WHERE machine = ? ORDER BY name");
  const insertMessage = db.prepare<[string, string, string, string, string | null, string, number | null, string]>(
    `INSERT INTO messages (from_session, from_name, to_session, to_name, to_machine, body, reply_to, sent_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const sentOrReceived = db
    .prepare<[number, string, string], 1>("SELECT 1 FROM messages WHERE id = ? AND (from_session = ? OR to_session = ?)")
    .pluck();
  const unread = db.prepare<[string], MessageRow>(
    `SELECT id, from_name, to_name, to_machine, body, reply_to, sent_at FROM messages
     WHERE to_session = ? AND read_at IS NULL ORDER BY id`,
  );
  const markRead = db.prepare<[string, number]>("UPDATE messages SET read_at = ? WHERE id = ?");
  const markReadFor = db.prepare<[string, number, string]>(
    "UPDATE messages SET read_at = ? WHERE id = ? AND to_session = ? AND read_at IS NULL",
  );
  const purgeRead = db.prepare<[string]>("DELETE FROM messages WHERE read_at IS NOT NULL AND read_at < ?");
  const purgeUnread = db.prepare<[string]>("DELETE FROM messages WHERE read_at IS NULL AND sent_at < ?");
  const purgeSessions = db.prepare<[string]>("DELETE FROM sessions WHERE last_seen < ?");
  const setName = db.prepare<[string, string]>("UPDATE sessions SET name = ? WHERE id = ?");

  function actAs(machine: string, name: string): Session {
    const session = byName.get(name);
    if (session?.machine !== machine) {
      throw new StoreError(`as: "${name}" isn't a session on this machine. Pass the name the SessionStart hook gave you.`);
    }
    markSeen.run(now().toISOString(), session.id);
    return session;
  }

  function sessionNamed(name: string): Session {
    const session = byName.get(name);
    if (!session) {
      const sessions = all.all().map((row) => row.name).join(", ");
      const machines = [...options.machines].sort().join(", ");
      throw new StoreError(`no session or machine is named "${name}". Sessions: ${sessions}. Machines: ${machines}.`);
    }
    return session;
  }

  /** Every session on a machine but the sender. */
  function sessionsOn(machine: string, sender: Session): Session[] {
    const sessions = byMachine.all(machine);
    if (sessions.length === 0) throw new StoreError(`machine "${machine}" has no sessions to send to`);
    const others = sessions.filter((session) => session.id !== sender.id);
    if (others.length === 0) throw new StoreError(`machine "${machine}" has no sessions to send to, other than yours`);
    return others;
  }

  /** Listeners for new mail, by recipient session id. */
  const watchers = new Map<string, Set<() => void>>();

  /** Sends inside one transaction, and returns each new message's id with its recipient's session id. */
  const sendInTransaction = db.transaction((from: Session, draft: Draft) => {
    const bytes = Buffer.byteLength(draft.body, "utf8");
    if (bytes > maxBodyBytes) throw new StoreError(`body is ${bytes} bytes of UTF-8; the most is ${maxBodyBytes}`);
    const toMachine = options.machines.includes(draft.to) ? draft.to : null;
    const recipients = toMachine === null ? [sessionNamed(draft.to)] : sessionsOn(toMachine, from);
    const replyTo = draft.replyTo ?? null;
    if (replyTo !== null && !sentOrReceived.get(replyTo, from.id, from.id)) {
      throw new StoreError(`reply_to: no message ${replyTo} that you sent or received`);
    }
    const sentAt = now().toISOString();
    return recipients.map((to) => ({
      to: to.id,
      id: Number(
        insertMessage.run(from.id, from.name, to.id, to.name, toMachine, draft.body, replyTo, sentAt).lastInsertRowid,
      ),
    }));
  });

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
    send(from, draft) {
      const sent = sendInTransaction(from, draft);
      for (const { to } of sent) for (const listener of [...(watchers.get(to) ?? [])]) listener();
      return sent.map(({ id }) => id);
    },
    watch(session, listener) {
      const listeners = watchers.get(session.id) ?? new Set();
      watchers.set(session.id, listeners.add(listener));
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) watchers.delete(session.id);
      };
    },
    inbox: db.transaction((session: Session, { peek = false }: { peek?: boolean } = {}) => {
      const messages = unread.all(session.id).map(toMessage);
      if (!peek) {
        const readAt = now().toISOString();
        for (const message of messages) markRead.run(readAt, message.id);
      }
      return messages;
    }),
    markRead: db.transaction((session: Session, ids: readonly number[]) => {
      const readAt = now().toISOString();
      for (const id of ids) markReadFor.run(readAt, id, session.id);
    }),
    purge(limits) {
      const daysAgo = (days: number) => new Date(now().getTime() - days * 86_400_000).toISOString();
      purgeRead.run(daysAgo(limits.readDays));
      purgeUnread.run(daysAgo(limits.unreadDays));
      purgeSessions.run(daysAgo(limits.sessionDays));
    },
    close() {
      db.close();
    },
  };
}

interface MessageRow {
  id: number;
  from_name: string;
  to_name: string;
  to_machine: string | null;
  body: string;
  reply_to: number | null;
  sent_at: string;
}

function toMessage(row: MessageRow): Message {
  return {
    id: row.id,
    from: row.from_name,
    to: row.to_name,
    ...(row.to_machine === null ? {} : { toMachine: row.to_machine }),
    body: row.body,
    ...(row.reply_to === null ? {} : { replyTo: row.reply_to }),
    sentAt: row.sent_at,
  };
}

const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";

function randomSuffix(): string {
  let chars = "";
  for (let i = 0; i < 4; i++) chars += alphabet[randomInt(alphabet.length)];
  return chars;
}
