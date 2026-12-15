import { startServer } from "./server.js";

const port = Number(process.env.PORT ?? 8080);
const server = await startServer({ port });
console.log(JSON.stringify({ time: new Date().toISOString(), level: "info", msg: "listening", port: Number(server.url.port) }));
