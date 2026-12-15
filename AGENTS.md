# Telegraph

An MCP server that lets Claude Code sessions on different machines message each other. TypeScript on Node 22, streamable HTTP, SQLite, tested with vitest.

- **Design:** [`docs/design.md`](docs/design.md) is the source of truth. Read it before changing behaviour, and update it in the same commit as any change to behaviour.
- **Current work:** [`docs/v1-plan.md`](docs/v1-plan.md), while it exists. Take the first unticked step.
- **Vocabulary:** [`GLOSSARY.md`](GLOSSARY.md). Decisions too big for the design go in `docs/adr/`, written with the `domain-modeling` skill.

## Working

- Build test-first with the `tdd` skill: every behaviour starts as a failing test. Integration tests drive the real server over HTTP, and mock nothing of our own.
- Diagnose a failing or flaky test with the `diagnosing-bugs` skill.
- `npm test` passes before every commit.
- Use the MCP SDK's API as the installed package documents it (its README and `.d.ts` files in `node_modules`), and note in `docs/design.md` anything that turned out to differ.
- Edit this file or a skill with the `writing-for-agents` skill.

## This repo is public

It's published to GitHub as it is, so every commit is public. Configuration lives in environment variables. Code, tests, docs and commit messages hold only placeholders: `laptop1`, `desktop`, `telegraph.example.com`, `<token>`. Real deployment details, such as hostnames, domains, IP addresses, network names, tokens and machine names, belong in the deployment's own notes, outside this repo.

## Committing

- Commit as the repo's configured git identity, and leave `git config` as it is.
- Pause so the user can skim before you commit.
- The user pushes. Print the `git push` command for them.
