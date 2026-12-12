# TIMELINE — "Horizon" redesign plan

The old interface is retired completely: every page, colour, font, animation and
the Vanta background. What stays is everything behind the API: the Express
server, `db.json`, the TIVI streaming protocol (server validation, checkpoints,
undo) and its tests. The research's core rule shapes the whole design: **keep the
app calm and conventional, and spend the entire novelty budget on TIVI.**

## 1. Concept

The planner is a quiet, warm, paper-and-graphite workspace. TIVI is the only
loud thing in it: an **aurora** in its own reserved colour. The aurora drifts
behind TIVI's glass rail, wakes up when TIVI thinks, and ripples when a
proposal lands. TIVI's proposals don't stay in a chat log. They **condense in
place**, on Today, the calendar and project boards, as dashed aurora-tinted
"ghost" items. You keep or discard each one where it lands.

## 2. Design tokens (one file, three inputs)

| Input | Options | Default |
|---|---|---|
| `--base-h` (neutral hue) | Graphite 70, Moss 150, Dusk 285, Clay 45, Ink 250 | Graphite |
| `--accent-h` | Persimmon 42, Amber 78, Lime 128, Rose 12, Iris 280 | Persimmon |
| `--contrast` | Standard, High | Standard |

- 12-step neutral ramp and 12-step accent ramp, generated in **OKLCH** from the
  hue inputs, with a dark and a light lightness table. Neutrals are warm and low
  in chroma (0.004–0.012).
- **TIVI identity colour** is fixed at hue 192, an aurora teal. It is used only for
  AI content: ghosts, the status line and the aurora. No accent option sits
  near it.
- Hover and press states are derived with relative colour syntax:
  `oklch(from var(--x) calc(l + .04) c h)`.
- Radius scale from `--radius: .625rem`.
- No shadows in dark mode: elevation comes from surface steps and hairline borders.
- Glass appears in only three places: the TIVI rail, the ⌘K palette and the
  mobile tab bar / sheet. Each has a solid fallback ("Reduce transparency").
- Type: self-hosted **Geist Sans** for UI and **Geist Mono** for dates, times and
  counts. No Google Fonts.

## 3. Motion

Tokens: `--dur-1` 70 ms through `--dur-5` 400 ms, Carbon enter/exit curves, a
strong ease-out and one `linear()` spring. Under reduced motion, durations stay
and transforms are removed.

| Moment | Animation |
|---|---|
| TIVI thinking | Aurora (WebGL2) speeds up and brightens; status line swaps text with a shimmer |
| Proposal arrives | Ghost **condenses**: fades up from 0.96 scale and a scan line sweeps once across its dashed border |
| Keep | Ghost **solidifies**: dashed aurora border → solid neutral, check pops |
| Discard | Ghost **evaporates**: blur + fade upward (110 ms) |
| Check off an item | Check path draws on with the spring; strike line grows across the title |
| Applied / undo | Toast in the top layer with a 6 s Undo |
| Route change | Same-document view transition, a short directional slide; project card morphs into the project header |
| Progress | `@property` ring/bar fills with the spring |
| ⌘K | No animation (keyboard actions use `--dur-0`) |

## 4. Layout

- **Desktop:** an "inverted L". A dimmed sidebar (collapsible to icons), a slim
  top bar (view title, view options, ⌘K search, quick add), the main view, and
  TIVI's glass rail on the right (collapsible).
- **Phone:** a glass bottom tab bar with Today, Calendar, Projects, Notes and
  TIVI. TIVI opens as a draggable bottom sheet. Quick add sits in the top bar.
  The floating action button is gone. Safe-area padding throughout.

## 5. Views

- **Today:** Today / This Evening split, beside a day schedule with past hours
  greyed, class blocks, reminders and a "now" line. **Plan my day** and **Shut
  down** rituals are driven by TIVI.
- **Upcoming:** a list that compresses from days to weeks to months.
- **Calendar:** month and week views. TIVI ghosts appear on their dates.
- **Projects:** a grid with progress. A project page (a route, no longer a
  separate HTML file) has phases, tasks and references.
- **Notes:** quick capture and a list.
- **Activity:** a completion heatmap, with a text and table alternative.
- **Settings:** appearance (the three inputs, light/dark/system, aurora, motion,
  reduce transparency); TIVI provider, model, key, test and memory; reminders
  and the phone bridge; data export, import and clear; account.
- **⌘K palette:** every command and item, fuzzy match with synonyms, shortcut
  hints.
- **Inspector:** edit any work item or task in a side sheet.
- **Auth:** sign-in and sign-up become routes inside the single page.

## 6. TIVI panel (same server protocol)

- Status line, collapsible reasoning, plan checklist, and the streamed reply
  rendered as safe Markdown.
- Proposal cards with Keep / Discard, diffs, warnings, and a "needs your OK"
  tier. Choices for `ask_choice`.
- Batch bar: Accept safe, Accept all, Reject all, and step through ghosts in
  the views.
- Undo toast, ⌘Z, and Restore turn.
- Stop button and Esc.
- Attachments: images, PDFs and text files.
- One polite live region announces each state change once.

## 7. Architecture (no build step)

```
public/index.html            shell + import map
public/vendor/               preact 11.3, preact/hooks, htm 3.1 (pinned, self-hosted)
public/fonts/                Geist + Geist Mono variable woff2 (OFL)
public/styles/               tokens.css, base.css, components.css, views.css, tivi.css
public/app/                  main.js, api.js, store.js, router.js, dates.js, theme.js, ui.js
public/app/views/            today, upcoming, calendar, projects, project, notes, activity, settings, auth
public/app/tivi/             tivi.js (stream client + state), panel.js, ghosts.js
public/gfx/aurora.js         WebGL2 aurora shader, driven by TIVI's state
```

- Routing: Navigation API, with a History API fallback. Express gains an SPA
  fallback so `/today`, `/projects/:id` and the other routes load the shell.
- Old `login.html`, `signup.html` and `project.html` become redirects.

## 8. Not in this pass

- PWA / offline / Web Push: needs HTTPS through Tailscale on your machine.
- WebGPU port of the aurora.
- Live testing against real LM Studio or Claude models: here it is tested with
  the scripted mock provider.
