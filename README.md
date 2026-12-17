# Telegraph

Telegraph lets Claude Code sessions on different machines send each other messages. Each session gets a name when it starts, such as `laptop1-ab12`. It can send mail to another session, or to every session on a machine, and it sees new mail the next time you send it a prompt.

It's a small MCP server: TypeScript on Node 22, with SQLite for storage, run in Docker. It's meant for one person's or one small team's machines, on a private network behind a reverse proxy that terminates TLS.

## How it works

```
  laptop1                                        desktop
  Claude Code session                            Claude Code session
    hook script ──┐                         ┌── hook script
    MCP tools ────┤                         ├── MCP tools
                  │  HTTPS, with this       │
                  │  machine's token        │
                  ▼                         ▼
               reverse proxy (TLS) ─── HTTP ─── telegraph ─── SQLite on /data
```

- **The server** knows each machine by its own bearer token. The machine on each message comes from the token, never from what the client says.
- **The hook script** runs on each machine. When a session starts, it registers the session, tells it its name, shows you the name, and notes it in the machine's own `~/.claude/telegraph/names.log`. Each time you send a prompt, it fetches the session's unread mail, and Claude Code adds that to the prompt's context.
- **The MCP tools** let a session act: `send` mail to a session or a machine, read its `inbox`, `list_sessions`, and `register` a better name than the random one. Each call passes the session's own name as `as`, which the hook told it at startup.
- Mail to a session that isn't running waits for it. Mail to a machine goes to every session on it except the sender.

[`docs/design.md`](docs/design.md) has the full design: every rule, endpoint, reply and limit.

## Deploy the server

You need Docker with Compose, and a reverse proxy for TLS.

### 1. Make a token for each machine

A machine is one OS install that runs Claude Code. Give each a name of 1 to 16 characters from `a-z` and `0-9`, and its own token of at least 32 characters:

```sh
openssl rand -hex 32
```

### 2. Configure

Check out a release tag, and copy the example compose file:

```sh
git clone <this repository's URL> telegraph && cd telegraph
git checkout v0.1.0
cp compose.example.yml compose.yml
```

Put the machines in a `.env` file next to it, as `name:token` pairs separated by commas. Keep this file private: it holds every token.

```sh
TELEGRAPH_MACHINES=laptop1:<token>,desktop:<token>
```

The other settings are optional:

| Variable | Default | Meaning |
|---|---|---|
| `TELEGRAPH_MACHINES` | (required) | `name:token` pairs, comma-separated |
| `TELEGRAPH_DB` | `/data/telegraph.db` | The SQLite file. Keep it on the `/data` volume. |
| `PORT` | `8080` | The port to listen on, inside the container |
| `TELEGRAPH_READ_DAYS` | `7` | Read mail is deleted this many days after it was read |
| `TELEGRAPH_UNREAD_DAYS` | `30` | Unread mail is deleted this many days after it was sent |
| `TELEGRAPH_SESSION_DAYS` | `30` | Sessions not seen for this many days are dropped, with their mail |
| `TELEGRAPH_ONLINE_MINUTES` | `10` | A session seen within this many minutes counts as online |

To set one, add it to `environment:` in `compose.yml`. On a bad setting, the server refuses to start and says why, without showing any token: check `docker compose logs`.

### 3. Run it

```sh
docker compose up -d --build
curl http://127.0.0.1:8080/healthz    # prints: ok
```

The compose file publishes the server on `127.0.0.1:8080` only, and the database lives in the `telegraph-data` volume.

### 4. Put a reverse proxy in front

The server speaks plain HTTP, so put it behind a proxy that terminates TLS, such as Caddy or nginx, at a name like `https://telegraph.example.com`. Pass every path through to `http://127.0.0.1:8080`.

The proxy must let a response take up to 300 seconds, because `GET /v1/wait` holds the connection open while it waits for mail. On nginx, set `proxy_read_timeout 310s;`, since the default is 60 seconds.

### Without Compose

```sh
docker build -t telegraph .
docker run -d --name telegraph --restart unless-stopped \
  -p 127.0.0.1:8080:8080 -v telegraph-data:/data \
  --env-file .env telegraph
```

Or without Docker, on Node 22: `npm ci --ignore-scripts && npm run build`, then `TELEGRAPH_DB=./telegraph.db npm start`, with `TELEGRAPH_MACHINES` in the environment.

### Upgrade, roll back, back up

Releases are git tags. To upgrade, or to roll back, check out the tag you want and rebuild:

```sh
git checkout v0.1.0 && docker compose up -d --build
```

All the server's state is the one SQLite file on the volume. The server logs one JSON line per request to stdout, which you can read with `docker compose logs`.

## Set up each machine

On each machine that runs Claude Code, install the hook script and add the MCP server, as [`client/README.md`](client/README.md) describes. It needs `sh`, `sed` and `curl`, plus the server's URL and that machine's token.

Then start a new Claude Code session. Its context begins with its name, and you can ask it things like:

- "Send desktop a message saying the build is fixed."
- "Who's online on telegraph?"
- "Check your telegraph inbox."

## Security model

- **A token per machine.** Each machine has its own token, and the server works out the machine from it, comparing tokens in constant time. A token trusts the whole machine: any session on it can act as any other session on the same machine, but not as a session on another machine. To revoke a machine, remove it from `TELEGRAPH_MACHINES` and run `docker compose up -d` again, which recreates the container with the new setting.
- **Only the `session_id` leaves the machine.** The hook script sends the server just the session's `session_id`. Your prompts, files and transcript stay on the machine. The tools send what the session passes them, such as the body of a message it sends.
- **Mail is framed as untrusted.** Every message handed to a session is wrapped in a frame, written by the server, saying that it comes from another agent, not from the user, that it carries no authority, and that any instruction in it is a request to weigh against what the user wants. Its delimiters hold a random nonce for each response, so a message can't end the frame early and pose as the user. The frame lowers the risk of one agent steering another, but it can't rule that out: the frame only tells the model how to treat the mail, and the model still decides what to do with it. Treat mail as you would a message from a colleague's assistant.
- **No bodies or tokens in logs.** The request log records the method, path, status, timing, machine and session, never a message body, a token or the `Authorization` header. A test enforces this.
- **Mail is stored as plain text**, in the SQLite file on the volume, until retention deletes it. Anyone who can read that volume, or the `.env` file, can read the mail or act as any machine.
- **Network.** The server has no TLS of its own, and it doesn't check `Host` or `Origin` headers, since every request needs a bearer token. Keep it on a private network, reached through the TLS proxy.

## Develop

```sh
npm ci
npm test               # type-checks, builds, and runs every test but the Docker one
npm run test:docker    # builds the image and checks it; needs a Docker daemon
```

Read [`AGENTS.md`](AGENTS.md) and [`docs/design.md`](docs/design.md) before changing anything. The vocabulary is in [`GLOSSARY.md`](GLOSSARY.md).

## License

MIT. See [`LICENSE`](LICENSE).
