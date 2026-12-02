<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# ORBIT

This file is for AI coding agents and humans working in this repository.

## Existing files

Files that already exist in the repo must never be recreated, deleted-and-rewritten, or overwritten wholesale. They are only modified in place with targeted edits. New files only for genuinely new things.

## Daily workflow

### Commits

One file per commit. Every changed file gets its own commit and is never bundled with another file's changes, so each file's change is traceable on its own. A feature that changes several files becomes several single-file commits, with conventional scopes such as `feat(web): ...` and `feat(api): ...`. This also holds inside a pull request.

Example: a page and the route it calls land as two commits, `feat(web): add task list page` and `feat(api): add task list route`.

### Pull requests

Use a short-lived feature or fix branch off `main`. Open one pull request per change. Do not push directly to `main`. Pull requests are merged only by the repo owner.

## Project

ORBIT is a local AI assistant. The package manager is pnpm `11.9.0` (`packageManager` in the root `package.json`). The workspace is `apps/*` and `packages/*`.

- Frontend: `apps/web` — Next.js 16, React 19, Tailwind CSS. `pnpm dev:web` runs Next.js on port 3002.
- API: `apps/api` — Fastify and TypeScript on port 3001. `pnpm dev:api`.
- Python agent: `agent/` — FastAPI service in `agent/main.py` (Playwright, uvicorn on port 8000). From `agent/`, run `python main.py`.
- Shared packages: `packages/database` (Drizzle), `packages/types`, `packages/ui`.
- Config and tooling: root `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `apps/web/tsconfig.json`, `apps/api/tsconfig.json`, package `tsconfig.json` files, `apps/web/eslint.config.mjs`, `infrastructure/docker/` (Dockerfiles and `compose.yml`), `.github/workflows/ci.yml`, and `.env.example` (root and `agent/.env.example`).
- Docs: `README.md`, `AGENTS.md`, and `agent/README.md`. There is no `CONTRIBUTING.md` and no `docs/` directory.

Node.js 22 is what CI uses. The Python agent requires Python 3.10+ (`agent/pyproject.toml`).

### Commands

From the repo root, after `pnpm install`:

- `pnpm dev:web` — frontend dev server
- `pnpm dev:api` — API dev server
- `pnpm build` — `pnpm -r build` (packages that define `build`: `apps/web`, `apps/api`)
- `pnpm typecheck` — `pnpm -r typecheck` (`apps/api`, `packages/database`, `packages/types`, `packages/ui`). `apps/web` has no `typecheck` script. CI typechecks with `pnpm typecheck` and builds the web app with `pnpm --filter @orbit/web build`.
- `pnpm lint` — `pnpm -r lint` (packages that define `lint`)
- Tests: the root `package.json` has no `test` script. API tests are `pnpm --filter @orbit/api test` (Vitest), which is what CI runs. `apps/web` and `agent/` have no test script.
