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

input=$(cat)

# Matches the "session_id" key only. Inside a JSON string every quote is escaped, as \", so no text
# in the prompt can read as "session_id" followed by an unescaped quote.
session_id=$(printf '%s\n' "$input" | sed -n -E 's/.*"session_id"[[:space:]]*:[[:space:]]*"([A-Za-z0-9_-]{1,128})".*/\1/p' | head -n 1)
[ -n "$session_id" ] || exit 0

# The token goes in through stdin (--header @-), so it never shows in the process list.
answer=$(printf 'Authorization: Bearer %s\n' "$TELEGRAPH_TOKEN" |
  curl --silent --fail --max-time 5 --proto '=http,https' \
    --header @- --header 'Content-Type: application/json' \
    --data "{\"session_id\":\"$session_id\"}" \
    "${TELEGRAPH_URL%/}/v1/hooks/$1" 2>/dev/null)

[ -n "$answer" ] && printf '%s\n' "$answer"

# After a session-start, keeps this machine's own record of the name: one line per start in
# ~/.claude/telegraph/names.log, with its session_id and folder, so the user can look a name up. The
# folder comes from the hook's input and stays on the machine. Backslash escapes are dropped from it,
# so no escaped newline can split the line.
log_name() {
  [ "$1" = session-start ] && [ -n "$HOME" ] || return 0
  name=$(printf '%s\n' "$answer" | sed -n -E 's/.*"systemMessage":"telegraph: ([a-z0-9-]{3,32})".*/\1/p' | head -n 1)
  [ -n "$name" ] || return 0
  cwd=$(printf '%s\n' "$input" | sed -n -E 's/.*"cwd"[[:space:]]*:[[:space:]]*"(([^"\\]|\\.)*)".*/\1/p' | head -n 1 | sed 's/\\\(.\)/\1/g')
  log=$HOME/.claude/telegraph/names.log
  mkdir -p "${log%/*}" && printf '%s %s %s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$name" "$session_id" "$cwd" >>"$log" || return 0
  # Only the last 1000 lines are kept. $lines is unquoted, since some wc pad the count with spaces.
  lines=$(wc -l <"$log")
  if [ $lines -gt 1000 ]; then
    tail -n 1000 "$log" >"$log.$$" && mv "$log.$$" "$log"
    rm -f "$log.$$"
  fi
}
log_name "$1" 2>/dev/null

# On a prompt, puts the session's name before a title the user gave it (with /rename, say), as
# "<name> - <title>", through Claude Code's sessionTitle. A session with no title of the user's gets
# its name alone, since hooks never see Claude Code's generated titles and the VS Code extension
# doesn't show the session-start systemMessage. The name comes from names.log and the title from the
# hook's input, so neither goes to the server. The title is copied with its JSON escapes, so
# the output stays valid JSON. Mail and a title can't both be printed, so with mail to show, the
# title waits for a later prompt.
title() {
  [ "$1" = prompt ] && [ -z "$answer" ] && [ -n "$HOME" ] || return 0
  current=$(printf '%s\n' "$input" | sed -n -E 's/.*"session_title"[[:space:]]*:[[:space:]]*"(([^"\\]|\\.)*)".*/\1/p' | head -n 1)
  name=$(grep -F " $session_id " "$HOME/.claude/telegraph/names.log" | tail -n 1 | cut -d ' ' -f 2)
  case $name in '' | *[!a-z0-9-]*) return 0 ;; esac
  case $current in "$name" | "$name - "*) return 0 ;; esac
  new=$name
  [ -n "$current" ] && new="$name - $current"
  printf '{"hookSpecificOutput":{"hookEventName":"UserPromptSubmit","sessionTitle":"%s"}}\n' "$new"
}
title "$1" 2>/dev/null
exit 0
