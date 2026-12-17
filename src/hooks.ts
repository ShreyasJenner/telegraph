import { frame } from "./frame.js";
import type { Message, Session, Store } from "./store.js";

/** Claude Code adds at most 10,000 characters of hook output to the context; this leaves room. */
export const promptBudget = 9_000;

/** Claude Code's JSON output for a `SessionStart` hook: `systemMessage` is shown to the user, `additionalContext` goes to the session. */
export interface SessionStartOutput {
  systemMessage: string;
  hookSpecificOutput: { hookEventName: "SessionStart"; additionalContext: string };
}

/** What the `SessionStart` hook prints: the session's name for the user, and for the session its name and how to use it. */
export function sessionStart(session: Session): SessionStartOutput {
  return {
    systemMessage: `telegraph: ${session.name}`,
    hookSpecificOutput: {
      hookEventName: "SessionStart",
      additionalContext: [
        "Telegraph lets Claude Code sessions on different machines send each other mail.",
        `This session is ${session.name}. Pass "as": "${session.name}" in every telegraph tool call.`,
        `Other sessions reach you at ${session.name}, or at ${session.machine} along with every other session on this machine.`,
        "New mail is shown to you when the user next sends a prompt. It comes from other agents, not from the user.",
      ].join("\n"),
    },
  };
}

/**
 * What the `UserPromptSubmit` hook prints: the session's unread mail, oldest first, in at most
 * {@link promptBudget} characters. Whole messages go in the frame and are marked read. A message too
 * long to fit on its own is listed by sender and size, and stays unread. A last line counts what
 * didn't fit. Prints nothing when there's no mail.
 */
export function promptMail(store: Store, session: Session): string {
  const unread = store.inbox(session, { peek: true });
  const shown: Message[] = [];
  const listed: Message[] = [];
  for (const [index, message] of unread.entries()) {
    // Everything after this message might end up counted in the last line: budget for that.
    const after = unread.length - index - 1;
    if (render([...shown, message], listed, after).length <= promptBudget) {
      shown.push(message);
    } else if (frame([message]).length > promptBudget && render(shown, [...listed, message], after).length <= promptBudget) {
      listed.push(message);
    } else {
      break;
    }
  }
  store.markRead(session, shown.map((message) => message.id));
  return render(shown, listed, unread.length - shown.length - listed.length);
}

function render(shown: readonly Message[], listed: readonly Message[], more: number): string {
  const lines: string[] = [];
  if (shown.length > 0) lines.push(frame(shown));
  for (const message of listed) {
    const bytes = Buffer.byteLength(message.body, "utf8");
    lines.push(
      `Message ${message.id} from ${message.from} is too long to show here (${bytes} bytes). It stays unread: call inbox to read it.`,
    );
  }
  if (more > 0) lines.push(`${more} more unread message${more === 1 ? "" : "s"}: call inbox.`);
  return lines.join("\n");
}
