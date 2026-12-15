import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

const entry = fileURLToPath(new URL("../dist/index.js", import.meta.url));

test("the server refuses to start on bad config, saying why", () => {
  const result = spawnSync(process.execPath, [entry], {
    env: { PATH: process.env.PATH, TELEGRAPH_MACHINES: "laptop1:tooshort" },
    encoding: "utf8",
    timeout: 10_000,
  });

  expect({ status: result.status, stderr: result.stderr }).toEqual({
    status: 1,
    stderr:
      "telegraph: refusing to start: TELEGRAPH_MACHINES entry 1 (laptop1): the token must be at least 32 characters, with no whitespace\n",
  });
});
