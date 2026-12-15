import type { Session, Store } from "./store.js";

/** The longest a wait may last, in seconds. */
export const maxWaitSeconds = 300;

/**
 * Waits until the session has unread mail, or `timeoutSeconds` pass, or `signal` aborts. Answers one
 * line, `mail: 2 from laptop1-ab12` or `none`, and marks nothing read.
 */
export function waitForMail(store: Store, session: Session, timeoutSeconds: number, signal: AbortSignal): Promise<string> {
  const check = (): string | undefined => {
    const unread = store.inbox(session, { peek: true });
    if (unread.length === 0) return undefined;
    const senders = [...new Set(unread.map((message) => message.from))];
    return `mail: ${unread.length} from ${senders.join(", ")}`;
  };

  return new Promise((resolve) => {
    const now = check();
    if (now !== undefined) return resolve(now);

    const finish = (line: string) => {
      clearTimeout(timer);
      unwatch();
      signal.removeEventListener("abort", abort);
      resolve(line);
    };
    const abort = () => finish("none");
    const unwatch = store.watch(session, () => {
      const line = check();
      if (line !== undefined) finish(line);
    });
    const timer = setTimeout(() => finish("none"), timeoutSeconds * 1000);
    signal.addEventListener("abort", abort);
  });
}
