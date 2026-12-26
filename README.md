# TexPro Billing System

Billing system for TexPro Marketing, running on Cloudflare Workers with a D1 database.

## Run locally

Requires Node.js 22.12 or newer.

    npm install
    npm run dev

Open http://localhost:8787. `/api/health` reports whether the database is connected.
Local development uses its own database, separate from the live one.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run typecheck` | Check the code for type errors |
| `npm run db:new -- <name>` | Create a database migration |
| `npm run db:migrate:local` | Apply migrations to the local database |
| `npm run db:migrate:remote` | Apply migrations to the live database |
| `npm run deploy` | Deploy to Cloudflare |

Keep secrets in `.dev.vars` locally (never committed) and use `npx wrangler secret put` for the live site.
