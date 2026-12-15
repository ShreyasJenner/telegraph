import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { toNodeHandler, type NodeIncomingMessageLike } from "@modelcontextprotocol/node";
import { authenticate } from "./auth.js";
import type { Machine } from "./config.js";
import { promptMail, sessionStart } from "./hooks.js";
import { createMcp } from "./mcp.js";
import { StoreError, type Store } from "./store.js";
import { maxWaitSeconds, waitForMail } from "./wait.js";

export interface ServerOptions {
  port: number;
  machines: readonly Machine[];
  store: Store;
}

export interface RunningServer {
  /** Base URL the server is listening on, such as `http://127.0.0.1:8080/`. */
  url: URL;
  close(): Promise<void>;
}

export async function startServer(options: ServerOptions): Promise<RunningServer> {
  const mcpHandler = createMcp(options.store);
  const mcp = toNodeHandler(mcpHandler);

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const path = url.pathname;
    if (request.method === "GET" && path === "/healthz") {
      response.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
      response.end("ok");
      return;
    }
    const machine = authenticate(options.machines, request.headers.authorization);
    if (machine === undefined) {
      response.writeHead(401, { "content-type": "text/plain; charset=utf-8" });
      response.end("unauthorized");
      return;
    }
    if (path === "/mcp") {
      // The SDK types `method` as `method?: string`, which Node's `string | undefined` doesn't satisfy
      // under `exactOptionalPropertyTypes`; the shapes agree at run time.
      const mcpRequest = request as NodeIncomingMessageLike;
      // The adapter passes `req.auth` to the tools as `authInfo`. The token stays out of it.
      mcpRequest.auth = { token: "", clientId: machine, scopes: [] };
      void mcp(mcpRequest, response);
      return;
    }
    if (request.method === "POST" && path === "/v1/hooks/session-start") {
      void hookRequest(request, response, (sessionId) => sessionStart(options.store.register(machine, sessionId)));
      return;
    }
    if (request.method === "POST" && path === "/v1/hooks/prompt") {
      void hookRequest(request, response, (sessionId) =>
        promptMail(options.store, options.store.register(machine, sessionId)),
      );
      return;
    }
    if (request.method === "GET" && path === "/v1/wait") {
      void waitRequest(options.store, machine, url.searchParams, response);
      return;
    }
    text(response, 404, "not found");
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, () => {
      server.off("error", reject);
      resolve();
    });
  });

  const { port } = server.address() as AddressInfo;

  return {
    url: new URL(`http://127.0.0.1:${port}/`),
    close: async () => {
      await mcpHandler.close();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      });
    },
  };
}

function text(response: ServerResponse, status: number, body: string): void {
  response.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
  response.end(body);
}

const sessionIdPattern = /^[A-Za-z0-9_-]{1,128}$/;
const sessionIdRule = "session_id must be 1 to 128 characters of A-Z, a-z, 0-9, _ and -";

/** Answers `GET /v1/wait?session_id=…&timeout=…` with one line once there's mail or the timeout passes. */
async function waitRequest(store: Store, machine: string, query: URLSearchParams, response: ServerResponse): Promise<void> {
  const sessionId = query.get("session_id") ?? "";
  if (!sessionIdPattern.test(sessionId)) return text(response, 400, sessionIdRule);
  const timeout = query.get("timeout") ?? "120";
  if (!/^\d+$/.test(timeout) || Number(timeout) > maxWaitSeconds) {
    return text(response, 400, `timeout must be a whole number of seconds from 0 to ${maxWaitSeconds}`);
  }
  try {
    const session = store.register(machine, sessionId);
    const gone = new AbortController();
    response.on("close", () => gone.abort());
    const line = await waitForMail(store, session, Number(timeout), gone.signal);
    if (!response.destroyed) text(response, 200, `${line}\n`);
  } catch (error) {
    if (error instanceof StoreError) return text(response, 403, error.message);
    text(response, 500, "internal error");
  }
}

/** The most a hook request's body can hold, in bytes. The hook script sends only a `session_id`. */
const maxHookBodyBytes = 16_384;

/**
 * Reads a hook's `{"session_id": …}` and answers with the text `answer` makes for it: `400` for a
 * malformed request, `413` for an oversized one, `403` when the store refuses the session.
 */
async function hookRequest(
  request: IncomingMessage,
  response: ServerResponse,
  answer: (sessionId: string) => string,
): Promise<void> {
  try {
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of request as AsyncIterable<Buffer>) {
      bytes += chunk.length;
      if (bytes <= maxHookBodyBytes) chunks.push(chunk);
    }
    if (bytes > maxHookBodyBytes) return text(response, 413, `the body is over ${maxHookBodyBytes} bytes`);

    let body: unknown;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      return text(response, 400, "the body must be JSON");
    }
    const sessionId = (body as { session_id?: unknown } | null)?.session_id;
    if (typeof sessionId !== "string" || !sessionIdPattern.test(sessionId)) return text(response, 400, sessionIdRule);
    text(response, 200, answer(sessionId));
  } catch (error) {
    if (error instanceof StoreError) return text(response, 403, error.message);
    text(response, 500, "internal error");
  }
}
