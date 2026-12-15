import { createHash, timingSafeEqual } from "node:crypto";
import type { Machine } from "./config.js";

/**
 * Returns the name of the machine whose token is in an `Authorization: Bearer <token>` header,
 * or `undefined` if there's no such machine.
 *
 * Constant time: every token is compared, as SHA-256 digests so the lengths match,
 * without stopping at the first match.
 */
export function authenticate(machines: readonly Machine[], authorization: string | undefined): string | undefined {
  const match = /^Bearer (\S+)$/i.exec(authorization ?? "");
  const presented = digest(match?.[1] ?? "");
  let found: string | undefined;
  for (const machine of machines) {
    if (timingSafeEqual(presented, digest(machine.token)) && match) {
      found = machine.name;
    }
  }
  return found;
}

function digest(token: string): Buffer {
  return createHash("sha256").update(token).digest();
}
