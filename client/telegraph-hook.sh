#!/bin/sh
# Telegraph's Claude Code hook: run it as `telegraph-hook.sh session-start` from the SessionStart hook,
# and as `telegraph-hook.sh prompt` from the UserPromptSubmit hook. See README.md alongside it.
#
# It reads the hook's JSON on stdin and sends the server only its session_id: the UserPromptSubmit
# input holds the user's prompt, which never leaves the machine. It prints the server's answer, which
# Claude Code adds to the session's context. Whatever goes wrong (no settings, server down, timeout,
# HTTP error), it prints nothing and exits 0, so it never blocks or breaks a prompt.
#
# Settings: TELEGRAPH_URL, the server's base URL, and TELEGRAPH_TOKEN, this machine's token.

case "$1" in
  session-start | prompt) ;;
  *) exit 0 ;;
esac
[ -n "$TELEGRAPH_URL" ] && [ -n "$TELEGRAPH_TOKEN" ] || exit 0

# Matches the "session_id" key only. Inside a JSON string every quote is escaped, as \", so no text
# in the prompt can read as "session_id" followed by an unescaped quote.
session_id=$(sed -n -E 's/.*"session_id"[[:space:]]*:[[:space:]]*"([A-Za-z0-9_-]{1,128})".*/\1/p' | head -n 1)
[ -n "$session_id" ] || exit 0

# The token goes in through stdin (--header @-), so it never shows in the process list.
answer=$(printf 'Authorization: Bearer %s\n' "$TELEGRAPH_TOKEN" |
  curl --silent --fail --max-time 5 --proto '=http,https' \
    --header @- --header 'Content-Type: application/json' \
    --data "{\"session_id\":\"$session_id\"}" \
    "${TELEGRAPH_URL%/}/v1/hooks/$1" 2>/dev/null)

[ -n "$answer" ] && printf '%s\n' "$answer"
exit 0
