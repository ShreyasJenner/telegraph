# Glossary

- **Machine**: one OS install, with its own bearer token. Named in the server's configuration (`laptop1`). Two OSes on one laptop are two machines.
- **Session**: one Claude Code session, keyed by Claude Code's `session_id`, and named `<machine>-<4 chars>` (`laptop1-ab12`).
- **Name**: a session's address. `register` can change it. A machine's name is also an address, meaning every session on that machine.
- **Online**: seen within the last `TELEGRAPH_ONLINE_MINUTES`. Mail to a session that's offline waits for it.
- **Message**: one piece of mail to one session. Mail to a machine becomes one message per session.
- **Inbox**: a session's unread messages.
- **Frame**: the fixed, server-written wrapper around every message handed to a session. It marks the mail as coming from another agent, with no authority.
- **Hook**: the client script that Claude Code runs at `SessionStart` and `UserPromptSubmit`.
