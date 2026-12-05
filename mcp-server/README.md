# TIMELINE MCP Server

Lets Claude read and update your TIMELINE planner directly -- "add a task",
"mark X done", "what's my progress this week?", "log that I spent 2 hours on Y".
It talks to the same Supabase backend the website uses, so changes appear on
the site immediately and vice versa.

## Setup

1. Install dependencies:
   ```
   cd mcp-server
   npm install
   ```

2. Create your `.env` file:
   ```
   cp .env.example .env
   ```
   Then fill in:
   - `SUPABASE_URL` / `SUPABASE_ANON_KEY` -- same values as `supabase-config.js` in the main app.
   - `TIMELINE_EMAIL` / `TIMELINE_PASSWORD` -- your TIMELINE login (the same one you use on the website).

   `.env` is gitignored -- it never gets committed.

3. Test it starts cleanly:
   ```
   npm start
   ```
   It should print nothing and just sit there waiting (that's correct -- it's
   listening for an MCP client over stdio). Press Ctrl+C to stop it.

## Connecting to Claude Code

From this project's root directory, run:
```
claude mcp add timeline-planner -- node mcp-server/index.js
```
Then restart Claude Code (or run `/mcp` to confirm it connected). Ask Claude
something like "what are my projects?" to test it.

## Connecting to the Claude Desktop app

1. Open Claude Desktop → Settings → Developer → Edit Config (this opens
   `claude_desktop_config.json`).
2. Add an entry under `mcpServers` (merge with whatever's already there):
   ```json
   {
     "mcpServers": {
       "timeline-planner": {
         "command": "node",
         "args": ["C:\\Users\\Vishey\\Desktop\\Personal_Project_Planner\\mcp-server\\index.js"]
       }
     }
   }
   ```
   Use the full absolute path to `index.js` -- Claude Desktop doesn't run from
   this project's directory, so a relative path won't resolve.
3. Restart Claude Desktop completely (quit, not just close the window).
4. Start a new chat and ask something like "what's my progress this week?" --
   Claude should call the `get_progress_summary` tool and answer from your
   real data.

## Tools

| Tool | What it does |
|---|---|
| `list_projects` | All projects with status, deadline, % complete |
| `list_tasks` | Tasks across all or one project, filterable by status |
| `create_task` | Add a task to a project |
| `update_task` | Change a task's title/due date/priority |
| `complete_task` | Mark a task done (or undone) |
| `log_progress` | Log a free-form note, optionally with a project and time spent |
| `get_progress_summary` | Totals, per-project completion, overdue tasks, recent activity |

Projects and tasks are matched by name (case-insensitive, partial match ok).
If a name matches more than one project/task, or none, you'll get a clear
error telling you what it actually found instead of guessing wrong.

## Security notes

- The anon key is safe to be public (Supabase's security model relies on Row
  Level Security, not on hiding it) -- but `TIMELINE_PASSWORD` in your `.env`
  is a real credential. Keep `.env` local; never share it or commit it.
- The server signs in as you via Supabase Auth (same as the website login),
  so every read/write is scoped by RLS to your account only -- it never uses
  an elevated service-role key.
