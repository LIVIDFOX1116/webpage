# TIMELINE

A personal project planner: create projects, break them into tasks with due
dates/priority/status, track progress (per-project completion, an activity
heatmap, a full activity log), jot quick notes, and ask Claude to update it
directly.

This is **Version 2**: a fully local app (no cloud backend). Version 1 (the
Supabase/Vercel-hosted version) is preserved as a standalone backup and is not
part of this repo's history going forward.

## What it does

- **Workflow: Work + Projects** — **Work** items are standalone chores/tasks
  (optional deadline); **Projects** are broken into **phases**, each with its
  own tasks, for anything bigger than a single task
- **Progress tracking** — % complete per project (overall and per phase), an
  activity heatmap, and a full chronological activity log of what was
  completed and when
- **Daily focus** — a "My Focus Today" widget that suggests what to work on
  next based on deadlines, across both Work items and Project tasks
- **Calendar** — a full month-grid calendar showing which days have things due
- **Notes** — quick freeform notes, separate from tasks
- **Built-in AI assistant** — a chat panel (and a quick popup) that can answer
  questions about your own data and propose changes for you to confirm — see
  [Built-in AI assistant](#built-in-ai-assistant) below
- **Export/Import** — back up or restore all your data as JSON from Settings
- **Installable on your phone** — it's a PWA (manifest + icons), so "Add to
  Home Screen" gives you an app-like icon and standalone window
- **Claude integration** — ask Claude (via MCP) to add tasks, mark things
  done, or summarize your progress, and it updates the same data you see on
  the site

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

## Built-in AI assistant

A chat panel built into the app (right-hand column on desktop, a full-screen
sheet on mobile, plus a quick popup from the floating "+" button) that can
answer questions about your own data ("what's overdue?", "how did I do this
week?") and propose creating/updating Work items, Projects, and tasks — it
always shows a preview with Confirm/Cancel before changing anything.

**No setup is required to run the app** — without any provider configured,
the assistant just shows a clear "couldn't connect" message instead of
crashing. To actually use it, pick one in Settings → AI:

- **Local model (Ollama, default)** — install [Ollama](https://ollama.com),
  run `ollama serve`, pull a model (e.g. `ollama pull llama3.2`), then enter
  that model name in Settings. Fully on-device, no API key, no data leaves
  your machine.
- **Claude (Anthropic)** — copy `.env.example` to `.env` in the project root
  and set `ANTHROPIC_API_KEY=<your key>`, then restart the server.
- **ChatGPT (OpenAI)** — same, but `OPENAI_API_KEY=<your key>` in `.env`.

Use Settings → AI → **Test Connection** to check it's working before relying
on it. API keys only ever live in your local `.env` (gitignored) — never in
the browser or committed to the repo.

**Memory** — the assistant can save short, durable notes about you (stated
preferences, routines, goals) as it chats, shown in Settings → AI → "What the
AI knows about me," where you can delete individual entries or clear all of
it. **Export context pack** (same screen) generates a Markdown summary of
your workflow, progress, and memory, to paste into Claude.ai or ChatGPT's web
UI if you want to continue a conversation there instead.

## TIVI — the agent that runs TIMELINE

The built-in assistant is **TIVI**. Its personality, job and knowledge of you
come from three plain Markdown files in **`tivi/`**:

| File | What it defines |
|---|---|
| `tivi/SOUL.md` | How TIVI behaves: personality, values, tone, prioritisation and slippage rules |
| `tivi/IDENTITY.md` | Who TIVI is: mission, definition of done, what it does, what it may do alone vs. ask first |
| `tivi/USER.md` | Who you are: role, goals, weekly rhythm, how you get things done, hard rules |

They're read fresh on every message (`server/tivi.js`), so **edit them any
time with no restart**. The same files feed the in-app chat *and* the MCP
server, so TIVI behaves the same in TIMELINE and in Claude.

**What TIVI can propose in-app** (one Confirm for a whole plan, with
per-item checkboxes): create/update/complete Work items, create projects,
add phases, add tasks into a named phase, update/reschedule tasks, attach
references, add notes, and set **reminders**. TIVI can't delete anything.

**Reminders** are stored in `db.json` and fire as a toast + system
notification while TIMELINE is open in a browser tab (checked every 30s).

**Try:** "plan my day", "break down <project> into phases", "what's slipping?",
"remind me at 6pm to submit the lab", "add resources for learning CUDA to <project>".

### Running TIVI on your own GPU (recommended)

On a machine with a strong NVIDIA GPU (e.g. RTX 5080, 16 GB VRAM), run TIVI
fully locally with Ollama: free, private and fast. Ollama uses the GPU
automatically. TIVI's prompt is long (identity files + your data), so the
Ollama provider requests a 16k context window, and a capable model matters:

```
ollama pull qwen3:14b
```

Then Settings → AI → provider **Ollama**, model `qwen3:14b` → Test Connection.
(`llama3.2` also works but is noticeably weaker at following TIVI's rules.)

## Where the data lives

Everything lives in a single local file: **`server/data/db.json`** (created
automatically on first run, gitignored — never committed, and not something
you should hand-edit while the server is running).

- **`users`** — one entry per account: email, a salted/hashed password
  (never plaintext), display name, and preferences (theme, background
  effect, accent color, chosen AI provider/model)
- **`projects`** — one array per user; each project holds its phases (and
  each phase its tasks) and reference links inline, rather than in their own
  tables, to keep things simple for a personal tool
- **`workItems`** — one array per user; standalone Work items
- **`notes`** — one array per user
- **`memory`** — one array per user; what TIVI has remembered about you
- **`reminders`** — one array per user; reminders set by TIVI
- **`sessions`** — active login tokens

API keys for Claude/ChatGPT are **not** in `db.json` — they live only in your
local `.env` file (see [Built-in AI assistant](#built-in-ai-assistant)).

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
- The AI assistant proposes changes as a simple text protocol the model
  follows (not each provider's native tool-calling API), so it covers a
  fixed set of actions (see [TIVI](#tivi--the-agent-that-runs-timeline)).
  Proposed changes referencing a misremembered project/task name may fail to
  match and need rephrasing.
- Reminders only fire while TIMELINE is open in a browser tab.
