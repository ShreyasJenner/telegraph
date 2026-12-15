import { ConfigError, loadConfig, type Config } from "./config.js";
import { startRetention } from "./retention.js";
import { startServer } from "./server.js";
import { openStore } from "./store.js";

let config: Config;
try {
  config = loadConfig(process.env);
} catch (error) {
  if (!(error instanceof ConfigError)) throw error;
  process.stderr.write(`telegraph: refusing to start: ${error.message}\n`);
  process.exit(1);
}

const store = openStore({
  path: config.db,
  machines: config.machines.map((machine) => machine.name),
  onlineMinutes: config.onlineMinutes,
});
const retention = startRetention(store, config);

const server = await startServer({
  port: config.port,
  machines: config.machines,
  store,
  log: (line) => process.stdout.write(`${line}\n`),
});
console.log(
  JSON.stringify({ time: new Date().toISOString(), level: "info", msg: "listening", port: Number(server.url.port) }),
);

// Node running as a container's first process gets no default handling for these, so
// without this `docker stop` would wait out its grace period and then kill the server.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, async () => {
    retention.stop();
    await server.close();
    store.close();
    process.exit(0);
  });
}
