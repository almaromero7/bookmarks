# Bookmarks app

Una única lista de bookmarks compartida (sin usuarios ni login). Monorepo con npm workspaces (`server`, `web`).

## Stack

TypeScript everywhere. Express + SQLite in /server, React + Vite in /web.
Vitest for unit/integration, Playwright for E2E (/tests/e2e).

- `/server`: Express 4, better-sqlite3, zod, tsx. Tests con Vitest + supertest.
- `/web`: React 18, Vite 5. Tests con Vitest + Testing Library (jsdom).

## Layout

/specs feature specs (PM-owned)
/contracts openapi.yaml + shared types (architect-owned)
/tasks task briefs, one file per task
/server backend code /web frontend code /tests cross-cutting tests
/.claude/agents definiciones de los agentes

## Commands

npm run dev | npm run test:server | npm run test:web | npm test

- `npm run dev` levanta servidor (:3001) y web (:5173).
- `npm run test:e2e` ejecuta Playwright; la primera vez, `npm run e2e:install`.
- `npm test` NO ejecuta los E2E.

## Rules

- Run the relevant tests before saying a task is done. Paste the result.
- Never change files in /contracts unless you are the architect.
- If a spec or contract is unclear, write the question to tasks/blocked.md and stop.
- Small commits with clear messages; never commit failing tests.

## Fuentes bajo demanda (consultar solo cuando haga falta)

- API y tipos: `contracts/openapi.yaml`, `contracts/types.ts`
- Formato de tareas: `tasks/TEMPLATE.md`
- Decisiones de UI: `tasks/ui-decisions.md`
- Flujo de agentes: `.claude/agents/*.md`, `agents-nodes.md`
- Configuración E2E (puertos 3001, 3002, 5173): `tests/e2e/playwright.config.ts`
