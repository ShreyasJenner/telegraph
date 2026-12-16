# Telegraph client

Set this up on each machine that runs Claude Code. It has two parts:

- **The hook script**, `telegraph-hook.sh`. Claude Code runs it when a session starts, to give the session its name, and each time you send a prompt, to show the session any new mail.
- **The MCP server entry**, which gives sessions the `register`, `send`, `inbox` and `list_sessions` tools.

The examples use `telegraph.example.com` for the server and `<token>` for this machine's token. Use your own.

## What it needs

- `sh`, `sed` and `curl`. On Windows, Claude Code runs hooks in Git Bash, which has all three.
- This machine's token, from the server's `TELEGRAPH_MACHINES` setting.

## 1. Set the environment

Claude Code passes its own environment to hooks, so set these where Claude Code starts, such as in `~/.profile` or your shell's rc file:

```sh
export TELEGRAPH_URL=https://telegraph.example.com
export TELEGRAPH_TOKEN=<token>
```

Restart Claude Code, and the editor if it runs inside one, so they take effect.

## 2. Install the hook script

```sh
cp telegraph-hook.sh ~/.claude/telegraph-hook.sh
```

Then add the hooks to `~/.claude/settings.json`, merging them with any hooks already there:

```json
{
  "hooks": {
    "SessionStart": [
      { "hooks": [{ "type": "command", "command": "sh ~/.claude/telegraph-hook.sh session-start" }] }
    ],
    "UserPromptSubmit": [
      { "hooks": [{ "type": "command", "command": "sh ~/.claude/telegraph-hook.sh prompt" }] }
    ]
  }
}
```

## 3. Add the MCP server

```sh
claude mcp add --transport http --scope user telegraph https://telegraph.example.com/mcp \
  --header 'Authorization: Bearer ${TELEGRAPH_TOKEN}'
```

Keep the single quotes. They store `${TELEGRAPH_TOKEN}` as written, and Claude Code fills it in from the environment when it connects, so the token stays out of the config file.

If the tools answer `401`, Claude Code may have read the variable as empty. Use a `headersHelper` instead: a command that prints `{"Authorization": "Bearer <token>"}`. (Whether `TELEGRAPH_TOKEN` expands here is still an open check in [`docs/design.md`](../docs/design.md).)

## Check it works

Start a new Claude Code session and send it a prompt. Claude Code adds the `SessionStart` hook's output to the context after your first prompt, not before it, so the session sees a line like this once you've sent one:

```
This session is laptop1-ab12. Pass "as": "laptop1-ab12" in every telegraph tool call.
```

To test the script by hand:

```sh
echo '{"session_id":"manual-test"}' | sh ~/.claude/telegraph-hook.sh session-start
```

If that prints nothing, something is wrong: the script stays silent on any error, so it never gets in the way of a prompt. Check the two variables, then try the server directly:

```sh
curl -i -X POST -H "Authorization: Bearer $TELEGRAPH_TOKEN" -d '{"session_id":"manual-test"}' \
  "$TELEGRAPH_URL/v1/hooks/session-start"
```

## What leaves this machine

The hooks send the server only the session's `session_id`, plus the token in the `Authorization` header. Your prompts, your files and the transcript stay on this machine. The tools send what the session passes them, such as the body of a message it sends.

Mail from other sessions arrives inside a frame that tells the model it comes from another agent, not from you, and carries no authority.
