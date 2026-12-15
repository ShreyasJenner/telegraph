import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "vitest";

// Run by `npm run test:docker`, not `npm test`: it needs a Docker daemon, and building takes a while.

const root = fileURLToPath(new URL("..", import.meta.url));
const image = "telegraph:test";
const machines = `laptop1:${"l".repeat(32)},desktop:${"d".repeat(40)}`;

const docker = (...args: string[]): string =>
  execFileSync("docker", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();

let container: string;
let url: string;

beforeAll(() => {
  docker("build", "--tag", image, ".");
  container = docker("run", "--detach", "--publish", "127.0.0.1::8080", "--env", `TELEGRAPH_MACHINES=${machines}`, image);
  url = `http://${docker("port", container, "8080/tcp").split("\n")[0]}`;
}, 600_000);

afterAll(() => {
  if (container) docker("rm", "--force", "--volumes", container);
});

/** Polls until the server in the container answers, since it takes a moment to start. */
async function healthz(): Promise<Response> {
  const deadline = Date.now() + 20_000;
  for (;;) {
    try {
      return await fetch(`${url}/healthz`);
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
}

test("the container answers /healthz", async () => {
  const response = await healthz();

  expect({ status: response.status, body: await response.text() }).toEqual({ status: 200, body: "ok" });
}, 30_000);

test("the server runs as a non-root user, with its database on the /data volume", async () => {
  await healthz();

  const uid = docker("exec", container, "sh", "-c", "grep '^Uid:' /proc/1/status").split(/\s+/)[1];
  const mounts = JSON.parse(docker("inspect", "--format", "{{json .Mounts}}", container)) as { Destination: string }[];
  expect({
    root: uid === "0",
    volume: mounts.map((mount) => mount.Destination),
    data: docker("exec", container, "ls", "/data"),
  }).toEqual({ root: false, volume: ["/data"], data: expect.stringContaining("telegraph.db") });
}, 30_000);

// This stops the container the other tests share, so it stays last.
test("docker stop stops the server at once, with status 0", async () => {
  await healthz();

  const started = Date.now();
  docker("stop", "--time", "10", container);
  const seconds = (Date.now() - started) / 1000;

  expect({ quick: seconds < 5, status: docker("inspect", "--format", "{{.State.ExitCode}}", container) }).toEqual({
    quick: true,
    status: "0",
  });
}, 30_000);
