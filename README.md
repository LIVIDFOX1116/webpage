# TIMELINE

A personal project planner: create projects, break them into tasks with due
dates/priority/status, track progress (per-project completion, an activity
heatmap, a full activity log), jot quick notes, and keep it all in sync
between your laptop and your phone.

**Live site:** https://timeline-planner-five.vercel.app

## What it does

- **Projects & tasks** — create/edit/complete/delete projects and tasks, with
  due dates, priority, and status
- **Progress tracking** — % complete per project, an activity heatmap, and a
  full chronological activity log of what was completed and when
- **Daily focus** — a "My Focus Today" widget that suggests what to work on
  next based on due dates
- **Notes** — quick freeform notes, separate from tasks
- **Export/Import** — back up or restore all your data as JSON from Settings
- **Installable on your phone** — it's a PWA (manifest + icons), so "Add to
  Home Screen" gives you an app-like icon and standalone window
- **Claude integration** — ask Claude to add tasks, mark things done, or
  summarize your progress, and it updates the same data you see on the site

## Tech stack

Plain HTML/CSS/JS, no framework and no build step — four static pages
(`index.html`, `login.html`, `signup.html`, `project.html`) that load a
handful of CDN scripts (Supabase JS client, Vanta.js for the animated
background, Google Fonts) directly via `<script>`/`<link>` tags.

Data lives in **Supabase** (hosted Postgres), not the browser — see
[Where the data lives](#where-the-data-lives) below.

## Running it locally

No build step — just serve the static files and open them in a browser:

```
python -m http.server 8000
# or: npx serve
```

Then visit `http://localhost:8000/login.html`. You'll need your own Supabase
project set up first (see below) since `supabase-config.js` already points
at the live project's public config.

### Setting up your own Supabase project (if you want a separate one)

1. Create a free project at [supabase.com](https://supabase.com)
2. Run `supabase_schema.sql` in the Supabase SQL Editor — creates the
   `projects` and `notes` tables with Row Level Security so each account
   only ever sees its own data
3. In Authentication → Providers → Email, turn off "Confirm email" (optional,
   but avoids needing real email delivery for a personal single-user app)
4. Copy your Project URL and `anon`/`publishable` key into
   `supabase-config.js` (this key is meant to be public — security comes
   from the RLS policies in the schema, not from hiding it)

## How it's deployed

Hosted on **Vercel** as a static site, deployed via the Vercel CLI
(`vercel --prod`). There's no build step for Vercel to run — it just serves
the files as-is. `.vercelignore` excludes `mcp-server/` (a local-only
process, not a web service) and `supabase_schema.sql` (a one-time setup
script) from the deployed bundle.

To redeploy after making changes:
```
npx vercel --prod --yes --project timeline-planner
```

## Connecting Claude to it

`mcp-server/` is a small MCP (Model Context Protocol) server that lets
Claude read and update your planner directly — "add a task," "mark X done,"
"what's my progress this week?" — through the same Supabase backend the
website uses, so changes show up on the site immediately.

See **[`mcp-server/README.md`](mcp-server/README.md)** for full setup and
connection instructions for both Claude Code and the Claude Desktop app.
This only works for Claude running locally (Claude Code / Claude Desktop) --
it's a process on your own machine, not reachable over the network.

## Remote agent API (ChatGPT, or any AI agent)

`api/` is a set of Vercel serverless functions exposing the same actions
(list/create/update/complete tasks, log progress, get a summary) as plain
HTTP endpoints at `https://timeline-planner-five.vercel.app/api/...`, so
agents that *can't* run a local process -- like a ChatGPT Custom GPT -- can
still read and update your planner. It's the same underlying logic as
`mcp-server/`, just reachable remotely.

Every request needs `Authorization: Bearer <AGENT_API_KEY>`. The key and
the account it acts as (`TIMELINE_EMAIL`/`TIMELINE_PASSWORD`) are Vercel
environment variables, not in this repo -- set them in the Vercel dashboard
under Project Settings → Environment Variables. **Treat `AGENT_API_KEY` like
a password**: anyone who has it can read and change this account's data
remotely.

### Connecting a ChatGPT Custom GPT

1. Go to a Custom GPT's configuration → **Actions** → **Create new action**
2. Paste in the contents of **[`openapi.yaml`](openapi.yaml)** (import from the raw
   file, or paste the YAML directly)
3. Set Authentication → **API Key**, Auth Type **Bearer**, and paste your
   `AGENT_API_KEY`
4. Try asking it something like "what's my progress this week?" or "add a
   task to [project]"

The same `openapi.yaml` + bearer key works for any other agent/tool that
can call an HTTP API with a header, not just ChatGPT.

## Where the data lives

Everything lives in Supabase (hosted Postgres), scoped to your account by
Row Level Security:

- **`projects` table** — one row per project (name, description, deadline,
  pinned), with its tasks and reference links stored as JSON inside the row
  rather than their own tables, to keep things simple for a personal tool
- **`notes` table** — one row per quick note
- **Preferences** (theme, background effect, accent color, display name) —
  stored in Supabase's built-in user metadata, not a separate table

Auth is handled entirely by Supabase Auth (email + password) — there's no
custom user table or password hashing in this app's own code.

`supabase-config.js` holds the project URL and public anon key (safe to be
public, committed to git). `mcp-server/.env` holds your actual login
credentials for the MCP server and is gitignored — never commit it.
