import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { startServer, type RunningServer } from "../src/server.js";
import { openStore, type Store } from "../src/store.js";

export const laptopToken = "l".repeat(32);
export const desktopToken = "d".repeat(40);
export const machines = [
  { name: "laptop1", token: laptopToken },
  { name: "desktop", token: desktopToken },
];

export interface Harness {
  server: RunningServer;
  /** The server's store, for setting up sessions. */
  store: Store;
  /** The server's request log so far, one parsed JSON line per entry. */
  logs(): Record<string, unknown>[];
  /** Every line the server has logged so far, as written. */
  rawLogs(): string;
  /** Sets the server's clock. */
  setClock(time: string): void;
  close(): Promise<void>;
}

/**
 * Starts the real server on port 0 with a temporary database. New sessions get the 4-character
 * suffixes given, in order, so their names are known.
 */
export async function startHarness(suffixes: string[] = []): Promise<Harness> {
  const dir = mkdtempSync(join(tmpdir(), "telegraph-"));
  let clock = new Date("2026-03-01T12:00:00.000Z");
  const store = openStore({
    path: join(dir, "telegraph.db"),
    machines: machines.map((machine) => machine.name),
    onlineMinutes: 10,
    now: () => clock,
    suffix: () => suffixes.shift() ?? "z999",
  });
  const lines: string[] = [];
  const server = await startServer({ port: 0, machines, store, log: (line) => lines.push(line) });
  return {
    server,
    store,
    logs: () => lines.map((line) => JSON.parse(line) as Record<string, unknown>),
    rawLogs: () => lines.join("\n"),
    setClock(time) {
      clock = new Date(time);
    },
    async close() {
      await server.close();
      store.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export type Era = "legacy" | { pin: string };

/** An MCP client connected to the server's `/mcp` with a machine's token. */
export async function connect(server: RunningServer, token: string, era: Era): Promise<Client> {
  const client = new Client({ name: "telegraph-test", version: "0.0.0" }, { versionNegotiation: { mode: era } });
  const transport = new StreamableHTTPClientTransport(new URL("/mcp", server.url), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  return client;
}
