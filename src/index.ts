import { ConfigError, loadConfig, type Config } from "./config.js";
import { startServer } from "./server.js";

let config: Config;
try {
  config = loadConfig(process.env);
} catch (error) {
  if (!(error instanceof ConfigError)) throw error;
  process.stderr.write(`telegraph: refusing to start: ${error.message}\n`);
  process.exit(1);
}

const server = await startServer({ port: config.port, machines: config.machines });
console.log(
  JSON.stringify({ time: new Date().toISOString(), level: "info", msg: "listening", port: Number(server.url.port) }),
);
