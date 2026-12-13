# Handover: TIMELINE "Horizon" rebuild

This file is for the next Claude Code session (or a person) picking up the work.
Read it first, then `docs/REDESIGN.md` (the design plan).

## The request

The user asked to **scrap the entire old UI** (colours, animations, layout,
everything) and build something new, based on the research report "Rebuild
TIMELINE around TIVI's visible thinking". A plain-text copy of the report may
still be at `/tmp/claude-0/s/747674769655/scratchpad/research.txt`; it won't be
there in a new container.

The backend stays as it is. The core rule: **calm, conventional planner; the
only loud thing is TIVI**, the AI assistant.

## Git

- Branch: `claude/nice-cannon-8qnzro`. Push with
  `git push -u origin claude/nice-cannon-8qnzro`.
- Don't open a pull request unless the user asks for one.
- Commit trailer:
  ```
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_01E2iQNpy2pUfYRfjrwhun43
  ```
- **Never commit** `tivi/USER.md`, `tivi/rules.local.json` or `server/data/`.
  They hold personal data and are gitignored.
- Already committed: `fb1db5f` (TIVI streaming protocol, server side + tests).
  The new front end is **not committed yet** unless `git log` shows a later commit.

## What stays (don't rewrite)

- `server/`: Express API, `db.json` store, TIVI streaming protocol
  (`tivi-protocol.js`, `tivi-routes.js`), providers.
  - The only server change in this rebuild is in `server/index.js`: an SPA
    fallback route, plus redirects from `login.html`, `signup.html` and
    `project.html?id=` to the new routes.
- `test/`: `npm test` runs `node --test test/*.test.mjs`. 13 tests; the routes
  test spawns the server with `TIVI_MOCK=1`.
- `mcp-server/`.

## What was replaced

All of the old `public/` UI was deleted: `index.html`, `project.html`,
`login.html`, `signup.html`, `app-data.js`, the Vanta background, and the
uncommitted `css/tivi.css`, `js/tivi.js` and `gfx/ambient.js`.

## New front end (no build step)

```
public/index.html          shell: import map, font preload, #aurora canvas, #live region, #toasts popover
public/vendor/             preact 11.3.0, preact/hooks, htm 3.1.1 (self-hosted, pinned) + licences
public/fonts/              Geist + Geist Mono variable woff2 (OFL)
public/styles/tokens.css   OKLCH tokens from 3 inputs (--base-h, --accent-h, contrast); TIVI hue 192 reserved; motion tokens
public/styles/base.css     reset, shell layout (inverted L, rail, phone tab bar), view transitions
public/styles/components.css buttons, fields, checkbox, rows, palette, quick add, inspector, toasts
public/styles/views.css    per-view styles                      ← STATUS BELOW
public/styles/tivi.css     TIVI panel, cards, ghosts, status line ← STATUS BELOW
public/app/main.js         bootstrap: auth gate, loadAll, reminders ticker, workload → aurora
public/app/api.js          fetch wrapper (bearer token in localStorage "timeline_token")
public/app/store.js        global state, useStore hook, optimistic actions, deferred delete with Undo, dayPlan (prefs)
public/app/router.js       Navigation API + view transitions; History API fallback
public/app/theme.js        look prefs (localStorage "tl_look" + prefs.look), BASES/ACCENTS
public/app/ui.js           icons (inline SVG), toast, announce (single live region), confirmDialog, Check, md()
public/app/dates.js        date helpers + parseQuick (natural-language quick add)
public/app/components.js   ItemRow, SectionHead, Empty, Ring, Bar, projectStats
public/app/overlays.js     ⌘K Palette, QuickAdd, Inspector, openTivi()
public/app/shell.js        Shell, Sidebar, TopBar, RailTab, TabBar, Sheet (mobile TIVI dialog), keyboard shortcuts
public/app/views/          today, upcoming, calendar, projects (grid + project page), notes, activity, settings, auth
public/app/tivi/tivi.js    SSE client, turn state, keep/discard/undo/restore, mood events, attachments
public/app/tivi/panel.js   TIVI rail/sheet UI: status line, thinking, plan, reply, cards, batch bar, composer
public/app/tivi/ghosts.js  proposals rendered in place on views (GhostRow, GhostChip, GhostActions, stepGhost)
public/gfx/aurora.js       WebGL2 aurora shader driven by tivi:mood / tivi:pulse / tivi:load events
```

### Class names the CSS must cover

The JS is written. These are the class names the remaining CSS has to style.

- **Shell:** `.app[data-side][data-rail]`, `.side`, `.center`, `.top`, `.main`,
  `.view`, `.rail.glass`, `.rail-tab`, `.tabbar`, `.sheet` (dialog).
- **TIVI panel:** `.tivi`, `.tivi-head`, `.tivi-mark.m-{mood}` (with `<i>`),
  `.tivi-name`, `.tivi-mood`, `.tivi-scroll`, `.tivi-setup`, `.tivi-empty`,
  `.tivi-hello`, `.suggest`, `.suggest-btn`.
  - Turns: `.turn`, `.you`, `.you-files`, `.file-chip`, `.answer`,
    `.status.ph-{phase}.live`, `.status-dot`, `.status-swap`,
    `.status-text.shimmer`, `.thinking`, `.thinking-body`,
    `.plan li.{completed|inProgress|canceled}`, `.plan-ic`, `.say.md`,
    `.say.streaming`, `.caret`.
  - Cards: `.card.st-{state}.condense.t2`, `.card-top`, `.card-tag`,
    `.card-state.s-{state}`, `.pop-check`, `.card-label`, `.diff`,
    `.card-warn`, `.card-why-ok`, `.card-why`, `.choices`, `.choice.on`,
    `.card-acts`, `.btn.tivi-keep`, `.card-skel`.
  - Turn footer: `.dropped`, `.memo`, `.turn-err`, `.restore`.
  - Batch bar and composer: `.batch`, `.batch-count`, `.t2-txt`, `.composer`,
    `.comp-files`, `.comp-row`, `.send.is-stop` (`.send-ic`, `.stop-ic`),
    `.sheet-grab`.
- **Ghosts:** `.ghost-row.condense.solidify.evaporate.t2`, `.g-dot`,
  `.g-main`, `.g-tag`, `.g-title.strike`, `.g-sub`, `.g-acts`, `.g-keep`,
  `.g-drop`, `.ghost-chip`, `.gc-t`, `.row.has-ghost`, `.row-ghost`,
  `.ghost-card`, `.ghost-phase`, `.ghost-ref`, `.is-focus`, `.side-drafts`.
- **Today:** `.today`, `.page-head`, `.eyebrow`, `.lede`, `.rituals`,
  `.today-grid`, `.today-lists`, `.evening`, `.done-sec`, `.sched`,
  `.sched-head`, `.sched-now`, `.sched-body`, `.sched-past`, `.sched-hour`,
  `.sched-block.past`, `.sched-rem.past.ghost-rem`, `.sr-t`, `.now-line`.
- **Upcoming:** `.upcoming`, `.day-sec.compact.is-empty`, `.add-day`.
- **Calendar:** `.cal.cal-{month|week}`, `.cal-head`, `.month`, `.month-dow`,
  `.month-grid`, `.cell.out.is-today.is-sel.past.drop`, `.cell-n`,
  `.cell-items`, `.chip.done.hi.has-ghost`, `.more`, `.week`,
  `.wday.is-today.past.drop`, `.wday-h`, `.wday-n`, `.day-panel`.
- **Projects:** `.projects`, `.pgrid`, `.pcard`, `.pcard-top`, `.pcard-t`,
  `.pin`, `.pcard-d`, `.pcard-phases i`, `.pcard-foot`, `.pcard-next`.
  - Project page: `.project`, `.proj-head`, `.proj-title-row`,
    `.edit-t(.sm)`, `.edit-d`, `.proj-meta`, `.phases.{board|list}`,
    `.phase`, `.phase-h`, `.phase-n`, `.phase-tasks`, `.add-phase`.
  - References: `.refs`, `.ref-add`, `.ref-list`, `.ref`, `.ref-ic`,
    `.ref-t`, `.ref-host`.
- **Notes:** `.notes`, `.capture`, `.capture-row`, `.search-in`,
  `.note-list`, `.note`.
- **Activity:** `.activity`, `.stats`, `.stat`, `.stat-n`, `.stat-l`,
  `.heat-sec`, `.heat`, `.heat-dow`, `.heat-cols`, `.heat-col`, `.heat-m`,
  `i.lv0..lv4.fut.now`, `.heat-key`, `.tbl`, `.log-sec`, `.log`, `.log-ev`,
  `.log-t`, `.skel-lines`.
- **Settings:** `.settings`, `.set-grid`, `.set-nav`, `.set-body`,
  `.set-card`, `.set-intro`, `.set-row`, `.set-l`, `.set-label`, `.set-hint`,
  `.set-c`, `.set-sub`, `.set-actions`, `.swatches`, `.swatch.base/.acc.on`
  (with `<i>`, `--h`), `.prov`, `.prov-btn`, `.key-row`, `.mem-add`,
  `.mem-list`, `.rem-add`.
- **Auth:** `.auth`, `.auth-card`, `.auth-brand`, `.auth-err`, `.auth-switch`.

## Status / checklist

- [x] Research read; plan written (`docs/REDESIGN.md`)
- [x] Old UI deleted; vendor libraries and fonts copied in
- [x] Server SPA fallback + legacy redirects
- [x] All JS modules, all CSS files
- [x] Browser-tested with Playwright on the mock server: desktop dark/light, iPhone 13, sign-in page.
  - The TIVI turn works: it streams, 5 drafts appear, and the bad id is dropped.
  - Keep safe → Undo toast → undo works.
  - The ⌘K palette and quick-add parsing work.
  - All views render, with no console errors. `TiviAurora.state.webgl === true`.
- [x] `npm test`: 13/13 pass
- [x] README updated
- [x] Committed and pushed (see `git log`)

## Session 2 (2026-12-13, local Windows machine)

Done and browser-tested against a copy of the real `db.json` (mock TIVI):

- [x] **Task reordering** in project phases. Drag and drop within a phase and
  between phases, with a 2px accent drop line. Or use **Alt+↑/↓** (within the
  phase) and **Alt+←/→** (to the previous or next phase). Focus stays on the
  moved task, each move is announced once, and the row bumps at an edge.
  `moveTask()` lives in `store.js`, and the keyboard and drag code is in
  `Phase` in `views/projects.js`.
- [x] **Item rows:** the title is now a real `<button class="row-title">`. The
  row no longer has `role="button"`, so nothing interactive is nested.
- [x] **Phone week view** (≤699px) rolls from today instead of starting on Sunday.
- [x] **Class blocks** on the Today schedule were already wired up, via
  `/api/tivi/rules` → `DaySchedule`.
- [x] Remaining design items from the research report (`C:\TIVI\research.pdf`, §2.1/§2.4):
  - `Num`: an `@property` number roll on the Today counts and Activity stats.
    It never animates on first paint, and screen readers get the plain number.
  - Menus: a 150 ms fade and scale from the corner. They close on an outside
    click, Esc, or after picking an item.
  - `shake()` on a failed sign-in, and `nudge()` for reorder edges. Both are
    off under reduced motion.
  - Toasts pause while focused or while the tab is hidden.
  - Grain: a static noise texture at 5% (soft-light). It's off under High
    contrast, Reduce transparency and print.

## Ideas for next steps (not started)

- Pinch-to-change density on the phone calendar (from the research)
- TIVI "focus block" suggestions placed into free gaps between class blocks on Today
- Success check (circle + tick draw-on) for "Applied" batches (research §2.4)
- Lazy-loaded confetti for rare milestones only, e.g. a project reaching 100% (§2.4 rule 6)
- WebGPU port of `gfx/aurora.js` behind `navigator.gpu` (the research's GPU track)
- PWA: service worker + Web Push once HTTPS is available
- Test with real LM Studio (`qwen/qwen3.5-9b`) on the user's machine

## How to run and test

```bash
# mock server (scripted TIVI replies, no real model needed)
PORT=4180 TIMELINE_DATA_DIR=/tmp/tl-data TIVI_MOCK=1 TIVI_SECRET=demo-secret-demo-secret node server/index.js
```

- Sign up at http://127.0.0.1:4180/signup.
- Add a few work items and a project. Then ask TIVI "Plan my week". The mock
  provider proposes about 5 changes, including one with a bad id that must be
  dropped with a warning.
- Playwright: `require('playwright')` works and Chromium is preinstalled; don't
  install another copy. For WebGL in headless mode, launch with
  `--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader`.
- Check:
  - the console shows no errors;
  - the status line, plan, cards and ghosts appear on the views;
  - Keep → Undo toast → undo works;
  - the ⌘K palette works;
  - quick add parses dates;
  - the phone layout (iPhone 13) shows the tab bar and the TIVI sheet;
  - `window.TiviAurora.state` reports `webgl: true`.

## Deferred: not in this pass

Tell the user about these.

- PWA / offline / Web Push: needs HTTPS (Tailscale cert) on the user's machine.
- WebGPU / WGSL port of the aurora (the research's "GPU track").
- Testing with real LM Studio, Ollama or Claude models. Only the mock provider
  is exercised here.
- Server-side `json_schema` constrained output for LM Studio (the research
  suggests it).
