# TIMELINE

A personal project planner: create projects, break them into tasks with due
dates/priority/status, track progress (per-project completion, an activity
heatmap, a full activity log), jot quick notes, and ask Claude to update it
directly.

This is **Version 2**: a fully local app (no cloud backend). Version 1 (the
Supabase/Vercel-hosted version) is preserved as a standalone backup and is not
part of this repo's history going forward.

## What it does

- **Projects & tasks** — create/edit/complete/delete projects and tasks, with
  due dates, priority, and status
- **Progress tracking** — % complete per project, an activity heatmap, and a
  full chronological activity log of what was completed and when
- **Daily focus** — a "My Focus Today" widget that suggests what to work on
  next based on due dates
- **Calendar** — a full month-grid calendar showing which days have tasks due
- **Notes** — quick freeform notes, separate from tasks
- **Export/Import** — back up or restore all your data as JSON from Settings
- **Installable on your phone** — it's a PWA (manifest + icons), so "Add to
  Home Screen" gives you an app-like icon and standalone window
- **Claude integration** — ask Claude to add tasks, mark things done, or
  summarize your progress, and it updates the same data you see on the site

## Tech stack

Plain HTML/CSS/JS frontend (`public/`), no framework and no build step, served
by a small local Node + Express server (`server/`). Data lives in a local JSON
file on your own machine — see [Where the data lives](#where-the-data-lives).

## Running it locally

```
npm install
npm start
```

Then visit `http://localhost:4100` (or `http://localhost:4100/signup.html` the
first time). That's it — no accounts, API keys, or cloud services to set up.

Change the port with `PORT=4200 npm start` if 4100 is taken.

## Connecting Claude to it

`mcp-server/` is a small MCP (Model Context Protocol) server that lets Claude
read and update your planner directly — "add a task," "mark X done," "what's
my progress this week?" — through the same local server the website uses, so
changes show up on the site immediately.

**The local server (`npm start`) must already be running**, and you must have
already signed up in the app with the account Claude will sign in as.

See **[`mcp-server/README.md`](mcp-server/README.md)** for full setup and
connection instructions for both Claude Code and the Claude Desktop app.

## Where the data lives

Everything lives in a single local file: **`server/data/db.json`** (created
automatically on first run, gitignored — never committed, and not something
you should hand-edit while the server is running).

- **`users`** — one entry per account: email, a salted/hashed password
  (never plaintext), display name, and preferences (theme, background
  effect, accent color)
- **`projects`** — one array per user; each project holds its tasks and
  reference links inline, rather than in their own tables, to keep things
  simple for a personal tool
- **`notes`** — one array per user
- **`sessions`** — active login tokens

To back up your data, just copy `server/data/db.json` somewhere safe (or use
Settings → Export JSON from inside the app, which gives you a portable copy
of just your projects/notes).

## Known limitations

- Single device: there's no sync between multiple computers/phones unless you
  manually copy `server/data/db.json` or host `server/` somewhere reachable by
  both (the server and its REST API are structured so that's possible later,
  without a redesign — it just isn't done in this version).
- Login is a real account system (hashed passwords) but isn't a hardened
  security boundary — appropriate for a personal tool on your own machine, not
  for exposing this server to the open internet as-is.
