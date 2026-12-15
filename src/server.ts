import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { toNodeHandler, type NodeIncomingMessageLike } from "@modelcontextprotocol/node";
import { authenticate } from "./auth.js";
import type { Machine } from "./config.js";
import { createMcp } from "./mcp.js";
import type { Store } from "./store.js";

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
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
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
    response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    response.end("not found");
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
