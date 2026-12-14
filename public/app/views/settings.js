/* SETTINGS — appearance (three inputs), TIVI, reminders, data, account. */
import { html } from "../html.js";
import { useEffect, useState } from "preact/hooks";
import { useStore, setState, savePrefs, saveDisplayName, addReminder, deleteReminder, loadAll, getState } from "../store.js";
import { look, setLook, BASES, ACCENTS, TIVIS } from "../theme.js";
import { navigate } from "../router.js";
import { api, get, post, put, patch, del, setToken, getToken } from "../api.js";
import { pushSupported, pushSubscription, enablePush, disablePush, clearSnapshot } from "../offline.js";
import { Icon, toast, confirmDialog } from "../ui.js";
import { relDay, ds, hhmm } from "../dates.js";

const SECTIONS = [
  { id: "appearance", label: "Appearance", icon: "eye" },
  { id: "tivi", label: "TIVI", icon: "tivi" },
  { id: "classes", label: "Classes", icon: "calendar" },
  { id: "reminders", label: "Reminders", icon: "bell" },
  { id: "widgets", label: "Widgets", icon: "widget" },
  { id: "data", label: "Data", icon: "download" },
  { id: "account", label: "Account", icon: "settings" },
];

export function SettingsView({ r }) {
  const sec = SECTIONS.find((s) => s.id === r.sub) ? r.sub : "appearance";
  const Sec = { appearance: Appearance, tivi: Tivi, classes: Classes, reminders: Reminders, widgets: Widgets, data: Data, account: Account }[sec];
  return html`<div class="settings">
    <header class="page-head"><div><h1>Settings</h1></div></header>
    <div class="set-grid">
      <nav class="set-nav" aria-label="Settings sections">${SECTIONS.map((s) => html`<a href=${`/settings/${s.id}`} class=${s.id === sec ? "on" : ""} aria-current=${s.id === sec ? "page" : undefined}><${Icon} name=${s.icon} size=${16} />${s.label}</a>`)}</nav>
      <div class="set-body"><${Sec} /></div>
    </div>
  </div>`;
}

/* Classes: your weekly timetable with names. TIVI can set a day too (set_classes). */
const WEEK = [["Mon", "Monday"], ["Tue", "Tuesday"], ["Wed", "Wednesday"], ["Thu", "Thursday"], ["Fri", "Friday"], ["Sat", "Saturday"], ["Sun", "Sunday"]];
function Classes() {
  const [tt, setTt] = useState(null); // { classes, source }
  const [day, setDay] = useState(() => WEEK[(new Date().getDay() + 6) % 7][0]);
  const [rows, setRows] = useState([]);
  const [dirty, setDirty] = useState(false);
  const load = async () => { const r = await get("/api/timetable"); if (r.ok) setTt(r.data); };
  useEffect(() => { load(); }, []);
  useEffect(() => { if (tt) { setRows(structuredClone((tt.classes || {})[day] || [])); setDirty(false); } }, [tt, day]);
  const edit = (i, k, v) => { setRows((rs) => rs.map((r, j) => (j === i ? { ...r, [k]: v } : r))); setDirty(true); };
  const add = () => { const last = rows[rows.length - 1]; setRows([...rows, { from: last ? last.to : "09:00", to: "", name: "", room: "" }]); setDirty(true); };
  const remove = (i) => { setRows(rows.filter((_, j) => j !== i)); setDirty(true); };
  const refreshRules = async () => { const r = await get("/api/tivi/rules"); if (r.ok) setState({ rules: r.data }); };
  const save = async () => {
    const r = await put(`/api/timetable/${day}`, { classes: rows.filter((x) => x.from || x.to || x.name).map((x) => ({ ...x, to: x.to || "" })) });
    if (!r.ok) { toast(r.data.error || "Couldn't save the classes.", { tone: "warn" }); return; }
    toast(r.data.warnings && r.data.warnings.length ? `Saved. Note: ${r.data.warnings.join("; ")}.` : `${WEEK.find((w) => w[0] === day)[1]} saved.`, { tone: r.data.warnings?.length ? "warn" : "ok" });
    await load(); refreshRules();
  };
  const reset = async () => { await del(`/api/timetable/${day}`); toast("Back to the times from your rules file.", { tone: "ok" }); await load(); refreshRules(); };
  const fromFile = tt && tt.source && tt.source[day] === "file";
  return html`<section class="set-card">
    <h2>Classes</h2>
    <p class="set-intro">Your weekly timetable. It shows on Today and in the iPhone widget, and TIVI plans around it. You can also just tell TIVI, for example: “Monday 8–9 CUDA in Lab 2, 9–11 Physics lab”.</p>
    <div class="seg week-seg" role="tablist" aria-label="Weekday">${WEEK.map(([k, long]) => html`<button role="tab" class=${k === day ? "on" : ""} aria-selected=${k === day} aria-label=${long} onClick=${async () => { if (!dirty || (await confirmDialog({ title: "Discard the changes to this day?", ok: "Discard" }))) setDay(k); }}>${k}<span class="seg-n">${((tt?.classes || {})[k] || []).length || ""}</span></button>`)}</div>
    ${!tt ? html`<p class="hint">Loading…</p>` : html`
      ${fromFile && html`<p class="set-hint">These times come from your rules file and have no names yet. Name them and save to make this day yours.</p>`}
      <div class="cls-list">
        ${rows.map((r, i) => html`<div class="cls-row">
          <input type="time" value=${r.from} onInput=${(e) => edit(i, "from", e.target.value)} aria-label="Starts" />
          <input type="time" value=${r.to} onInput=${(e) => edit(i, "to", e.target.value)} aria-label="Ends" />
          <input value=${r.name === "Class" && fromFile ? "" : r.name} placeholder="Class name" onInput=${(e) => edit(i, "name", e.target.value)} aria-label="Class name" />
          <input value=${r.room || ""} placeholder="Room" onInput=${(e) => edit(i, "room", e.target.value)} aria-label="Room" />
          <button class="icon-btn sm" aria-label="Remove class" onClick=${() => remove(i)}><${Icon} name="x" size=${14} /></button>
        </div>`)}
        ${rows.length === 0 && html`<p class="hint">No classes on ${WEEK.find((w) => w[0] === day)[1]}.</p>`}
      </div>
      <div class="row-btns cls-actions">
        <button class="btn sm ghost" onClick=${add}><${Icon} name="plus" size=${15} /> Add class</button>
        ${tt.source && tt.source[day] === "timetable" && html`<button class="btn sm ghost" onClick=${reset}>Use rules file</button>`}
        <button class="btn sm accent" disabled=${!dirty} onClick=${save}>Save ${WEEK.find((w) => w[0] === day)[1]}</button>
      </div>`}
  </section>`;
}

/* Widgets: an iPhone widget (Scriptable) and a desktop widget window. */
function Widgets() {
  const [key, setKey] = useState(null); // { exists, createdAt }
  const [busy, setBusy] = useState(false);
  const load = async () => { const r = await get("/api/widget/key"); if (r.ok) setKey(r.data); };
  useEffect(() => { load(); }, []);
  // The iPhone reaches the PC through Tailscale, so the script uses the https address it was opened from
  // (or, from localhost, the Tailscale name the user types in once).
  const serverUrl = () => (location.protocol === "https:" ? location.origin : null);
  const [addr, setAddr] = useState(() => serverUrl() || localStorage.getItem("tl_phone_addr") || "");
  const copyScript = async () => {
    const server = addr.trim().replace(/\/+$/, "");
    if (!/^https:\/\/[^\s/]+$/.test(server)) { toast("Enter the https address your iPhone opens Timeline at.", { tone: "warn" }); return; }
    localStorage.setItem("tl_phone_addr", server);
    if (key?.exists && !(await confirmDialog({ title: "Make a new widget key?", body: "The widget script you copied before will stop working until you paste the new one.", ok: "New key", tone: "accent" }))) return;
    setBusy(true);
    try {
      const [k, src] = await Promise.all([post("/api/widget/key"), fetch("/widgets/scriptable.js", { cache: "no-store" }).then((r) => r.text())]);
      if (!k.ok) throw new Error(k.data.error || "Couldn't make a key.");
      await navigator.clipboard.writeText(src.replace("__SERVER__", server).replace("__KEY__", k.data.key));
      toast("Widget script copied. Paste it into a new Scriptable script.", { tone: "ok", ms: 6000 });
      load();
    } catch (e) { toast(e.message || "Couldn't copy the script.", { tone: "warn" }); }
    setBusy(false);
  };
  const revoke = async () => {
    if (!(await confirmDialog({ title: "Turn off the iPhone widget?", body: "It will stop updating until you copy a new script.", ok: "Turn off" }))) return;
    await del("/api/widget/key"); load(); toast("Widget key removed.", { tone: "ok" });
  };
  return html`<section class="set-card">
    <h2>Widgets</h2>
    <p class="set-intro">Today at a glance outside the app: what's due, what's overdue and your next reminder. Widgets only read; they can't change anything.</p>
    <h3 class="set-sub">iPhone</h3>
    <ol class="steps">
      <li>Install <b>Scriptable</b> from the App Store (free).</li>
      <li>Copy the widget script below, open Scriptable, tap <b>+</b>, paste, and name it Timeline.</li>
      <li>On your Home Screen, add a <b>Scriptable</b> widget (small, medium or large), then edit it and choose <b>Timeline</b> as the script.</li>
    </ol>
    ${!serverUrl() && html`<${Row} label="iPhone address" hint="The https address your iPhone opens Timeline at (your Tailscale address).">
      <input value=${addr} onInput=${(e) => setAddr(e.target.value)} placeholder="https://your-pc.tailnet.ts.net" aria-label="iPhone address" inputmode="url" autocomplete="off" />
    <//>`}
    <${Row} label="Widget key" hint=${key?.exists ? `Active since ${relDay(ds(new Date(key.createdAt))).replace(/^(Today|Yesterday)$/, (d) => d.toLowerCase())}. Read-only: it can only see this summary.` : "None yet. Copying the script makes one."}>
      <div class="row-btns">
        <button class="btn sm" disabled=${busy} onClick=${copyScript}><${Icon} name="widget" size=${15} /> ${key?.exists ? "Copy with a new key" : "Copy iPhone widget script"}</button>
        ${key?.exists && html`<button class="btn sm ghost" onClick=${revoke}>Turn off</button>`}
      </div>
    <//>
    <p class="set-hint">The widget updates about every 15 minutes while your phone can reach your PC (Tailscale on, Timeline running). Otherwise it shows the last update. Tapping it opens Timeline in Safari, since iPhone widgets can't open Home Screen web apps.</p>
    <h3 class="set-sub">Desktop</h3>
    <${Row} label="Desktop widget" hint="A small window at the top-right of your screen that refreshes every minute.">
      <button class="btn sm ghost" onClick=${() => window.open("/widget.html", "timeline-widget", "popup,width=340,height=460")}><${Icon} name="external" size=${15} /> Open</button>
    <//>
    <p class="set-hint">For a window without browser bars that can stay on top, run <code>powershell -File scripts\\desktop-widget.ps1 -OnTop</code> in the Timeline folder.</p>
  </section>`;
}

function Row({ label, hint, children }) {
  return html`<div class="set-row"><div class="set-l"><span class="set-label">${label}</span>${hint && html`<span class="set-hint">${hint}</span>`}</div><div class="set-c">${children}</div></div>`;
}

function Appearance() {
  const [L, setL] = useState(look());
  useEffect(() => { const f = (e) => setL(e.detail); addEventListener("tl:look", f); return () => removeEventListener("tl:look", f); }, []);
  const set = (p) => setLook(p);
  return html`<section class="set-card">
    <h2>Appearance</h2>
    <p class="set-intro">Three inputs make the whole palette. TIVI follows your accent unless you give it a colour of its own; its drafts are always dashed, so they never look like your own items.</p>
    <${Row} label="Theme">
      <div class="seg">${[["system", "System"], ["dark", "Dark"], ["light", "Light"]].map(([k, l]) => html`<button class=${L.mode === k ? "on" : ""} aria-pressed=${L.mode === k} onClick=${() => set({ mode: k })}>${l}</button>`)}</div>
    <//>
    <${Row} label="Base" hint="The tint of every neutral surface.">
      <div class="swatches">${BASES.map((b) => html`<button class=${`swatch base ${L.baseH === b.h ? "on" : ""}`} style=${`--h:${b.h}`} aria-pressed=${L.baseH === b.h} onClick=${() => set({ baseH: b.h })}><i></i><span>${b.name}</span></button>`)}</div>
    <//>
    <${Row} label="Accent" hint="Buttons, focus, selection.">
      <div class="swatches">${ACCENTS.map((a) => html`<button class=${`swatch acc ${L.accentH === a.h ? "on" : ""}`} style=${`--h:${a.h}`} aria-pressed=${L.accentH === a.h} onClick=${() => set({ accentH: a.h })}><i></i><span>${a.name}</span></button>`)}</div>
    <//>
    <${Row} label="TIVI colour" hint="Match accent keeps TIVI in your palette.">
      <div class="swatches">${TIVIS.map((t) => { const on = (L.tiviH ?? "accent") === t.h; const h = t.h === "accent" ? L.accentH : t.h; return html`<button class=${`swatch acc tivi-sw ${on ? "on" : ""}`} style=${`--h:${h}`} aria-pressed=${on} onClick=${() => set({ tiviH: t.h })}><i></i><span>${t.name}</span></button>`; })}</div>
    <//>
    <${Row} label="Contrast" hint="High uses brighter text and solid outlines.">
      <div class="seg">${[["standard", "Standard"], ["high", "High"]].map(([k, l]) => html`<button class=${L.contrast === k ? "on" : ""} aria-pressed=${L.contrast === k} onClick=${() => set({ contrast: k })}>${l}</button>`)}</div>
    <//>
    <${Row} label="Aurora" hint="A moving light behind the whole app that follows what TIVI is doing. Off by default.">
      <${Toggle} on=${L.aurora} onChange=${(v) => set({ aurora: v })} label="Aurora" />
    <//>
    <${Row} label="Motion" hint="Off keeps fades but removes movement. Your system's reduce-motion setting is always respected.">
      <div class="seg">${[["auto", "On"], ["off", "Off"]].map(([k, l]) => html`<button class=${L.motion === k ? "on" : ""} aria-pressed=${L.motion === k} onClick=${() => set({ motion: k })}>${l}</button>`)}</div>
    <//>
    <${Row} label="Reduce transparency" hint="Solid panels instead of glass.">
      <${Toggle} on=${L.solid} onChange=${(v) => set({ solid: v })} label="Reduce transparency" />
    <//>
  </section>`;
}
export function Toggle({ on, onChange, label }) {
  return html`<button class=${`toggle ${on ? "on" : ""}`} role="switch" aria-checked=${!!on} aria-label=${label} onClick=${() => onChange(!on)}><i></i></button>`;
}

const PROVIDERS = [
  { id: "lmstudio", name: "LM Studio", note: "Runs on this machine. No key." },
  { id: "ollama", name: "Ollama", note: "Runs on this machine. No key." },
  { id: "anthropic", name: "Claude", note: "Your Anthropic API key." },
  { id: "openai", name: "OpenAI", note: "Your OpenAI API key." },
];
function Tivi() {
  const ai = useStore((s) => s.ai);
  const [provider, setProvider] = useState(ai?.provider || "lmstudio");
  const [model, setModel] = useState(ai?.model || "");
  const [models, setModels] = useState([]);
  const [key, setKey] = useState("");
  const [test, setTest] = useState(null);
  const [memory, setMemory] = useState(null);
  const [memIn, setMemIn] = useState("");
  useEffect(() => { get("/api/memory").then((r) => setMemory(r.ok ? r.data.memory : [])); }, []);
  useEffect(() => { if (provider === "lmstudio") get("/api/ai/models?provider=lmstudio").then((r) => setModels(r.data.models || [])); else setModels([]); }, [provider]);
  const refreshAi = async () => { const r = await get("/api/ai/config"); if (r.ok) setState({ ai: r.data }); };
  const save = async () => {
    const r = await patch("/api/ai/config", { provider, model });
    if (!r.ok) return toast(r.data.error || "Couldn't save.", { tone: "danger" });
    await refreshAi(); toast("TIVI's model saved", { tone: "ok", ms: 2500 });
  };
  const link = async () => {
    const r = await put("/api/ai/key", { provider, apiKey: key });
    if (!r.ok) return toast(r.data.error || "Couldn't save the key.", { tone: "danger" });
    setKey(""); await refreshAi(); toast(`Key saved (…${r.data.hint?.slice(-4) || ""})`, { tone: "ok" });
  };
  const runTest = async () => { setTest({ busy: true }); const r = await get("/api/ai/test"); setTest(r.data); };
  const ks = ai?.keys?.[provider];
  const needsKey = provider === "anthropic" || provider === "openai";
  return html`<section class="set-card">
    <h2>TIVI</h2>
    <p class="set-intro">Pick the model TIVI thinks with. Proposals are always checked by the server and wait for your OK.</p>
    <${Row} label="Model provider">
      <div class="prov">${PROVIDERS.map((p) => html`<button class=${`prov-btn ${provider === p.id ? "on" : ""}`} aria-pressed=${provider === p.id} onClick=${() => setProvider(p.id)}><b>${p.name}</b><small>${p.note}</small></button>`)}</div>
    <//>
    <${Row} label="Model" hint=${provider === "lmstudio" ? (models.length ? "Loaded in LM Studio right now." : "Start LM Studio's server to list models.") : "Leave empty for the default."}>
      ${models.length ? html`<select value=${model} onChange=${(e) => setModel(e.target.value)}><option value="">Default</option>${models.map((m) => html`<option value=${m}>${m}</option>`)}</select>`
        : html`<input value=${model} onInput=${(e) => setModel(e.target.value)} placeholder=${provider === "anthropic" ? "claude-opus-5-5" : provider === "openai" ? "gpt-…" : "model name"} />`}
    <//>
    <div class="set-actions"><button class="btn sm accent" onClick=${save}>Save</button><button class="btn sm ghost" onClick=${runTest} disabled=${test?.busy}>${test?.busy ? "Testing…" : "Test connection"}</button>
      ${test && !test.busy && html`<span class=${test.ok ? "ok-txt" : "danger-txt"}>${test.ok ? "Connected" : test.error || "Couldn't connect"}</span>`}</div>
    ${needsKey && html`<${Row} label="API key" hint=${ks?.source === "yours" ? `Linked (…${(ks.hint || "").slice(-4)})` : ks?.source === "server" ? "Using the server's key from .env" : "Not linked"}>
      <div class="key-row"><input type="password" value=${key} onInput=${(e) => setKey(e.target.value)} placeholder="Paste key" autocomplete="off" /><button class="btn sm" disabled=${key.trim().length < 20} onClick=${link}>Save key</button>
      ${ks?.source === "yours" && html`<button class="btn sm ghost" onClick=${async () => { await del(`/api/ai/key/${provider}`); await refreshAi(); }}>Unlink</button>`}</div>
    <//>`}
    <h3 class="set-sub">What TIVI remembers</h3>
    <p class="set-hint">TIVI saves short facts when you tell it something worth keeping. You can add or remove them.</p>
    <form class="mem-add" onSubmit=${async (e) => { e.preventDefault(); if (!memIn.trim()) return; const r = await post("/api/memory", { text: memIn.trim() }); if (r.ok) { setMemory([...(memory || []), r.data.memory]); setMemIn(""); } }}>
      <input value=${memIn} onInput=${(e) => setMemIn(e.target.value)} placeholder="e.g. I study best before noon" aria-label="New memory" required /><button class="btn sm">Add memory</button>
    </form>
    <ul class="mem-list">${(memory || []).map((m) => html`<li><${Icon} name="brain" size=${14} /><span>${m.text}</span><button class="icon-btn sm" aria-label="Forget this" onClick=${async () => { await del(`/api/memory/${m.id}`); setMemory(memory.filter((x) => x.id !== m.id)); }}><${Icon} name="x" size=${14} /></button></li>`)}</ul>
    ${memory?.length > 0 && html`<button class="link-btn danger-txt" onClick=${async () => { if (await confirmDialog({ title: "Forget everything?", ok: "Forget all" })) { await del("/api/memory"); setMemory([]); } }}>Forget everything</button>`}
  </section>`;
}

function Reminders() {
  const reminders = useStore((s) => s.reminders);
  const notify = useStore((s) => ({ reminders: true, digest: "08:00", ...((s.prefs || {}).notify || {}) }));
  const [text, setText] = useState(""); const [at, setAt] = useState("");
  const [push, setPush] = useState({ on: false, busy: false, supported: pushSupported() });
  useEffect(() => { pushSubscription().then((sub) => setPush((p) => ({ ...p, on: !!sub }))).catch(() => {}); }, []);
  const upcoming = reminders.filter((r) => !r.fired).sort((a, b) => a.at - b.at);
  const setNotify = (p) => savePrefs({ notify: { ...notify, ...p } });
  const toggle = async (on) => {
    setPush((p) => ({ ...p, busy: true }));
    try {
      if (on) { await enablePush(api); toast("Notifications are on for this device.", { tone: "ok" }); }
      else await disablePush(api);
      setPush((p) => ({ ...p, on, busy: false }));
      window.dispatchEvent(new Event("tl:push"));
    } catch (e) { setPush((p) => ({ ...p, busy: false })); toast(e.message, { tone: "warn", ms: 7000 }); }
  };
  const test = async () => {
    const sub = await pushSubscription();
    const r = await post("/api/push/test", { endpoint: sub && sub.endpoint });
    toast(r.ok ? "Sent. It should appear in a few seconds." : r.data.error || "Couldn't send it.", { tone: r.ok ? "ok" : "warn" });
  };
  const digestTimes = ["06:30", "07:00", "07:30", "08:00", "08:30", "09:00", "10:00"];
  return html`<section class="set-card">
    <h2>Reminders</h2>
    <p class="set-intro">Timeline can notify this device even when the app is closed: each reminder at its time, and a short summary of your day each morning. Turn it on separately on each phone and laptop.</p>
    <${Row} label="Notifications on this device" hint=${!push.supported ? "Not available here. It needs the https address; on iPhone, add Timeline to your Home Screen first and open it from there." : push.on ? "On. Works with Timeline closed, while your PC is running the server." : "Off."}>
      ${push.supported && html`<${Toggle} on=${push.on} onChange=${(v) => !push.busy && toggle(v)} label="Notifications on this device" />`}
    <//>
    ${push.on && html`<${Row} label="Test" hint="Sends one notification to this device."><button class="btn sm ghost" onClick=${test}><${Icon} name="bell" size=${15} /> Send a test</button><//>`}
    <${Row} label="Reminder alerts" hint="A notification when each reminder is due.">
      <${Toggle} on=${notify.reminders} onChange=${(v) => setNotify({ reminders: v })} label="Reminder alerts" />
    <//>
    <${Row} label="Morning summary" hint="What's due today and what's overdue, once a day.">
      <select value=${notify.digest || ""} onChange=${(e) => setNotify({ digest: e.target.value || null })} aria-label="Morning summary time">
        <option value="">Off</option>
        ${digestTimes.map((t) => html`<option value=${t}>${t}</option>`)}
      </select>
    <//>
    <form class="rem-add" onSubmit=${async (e) => { e.preventDefault(); if (!text.trim() || !at) return; if (await addReminder(text.trim(), new Date(at).getTime())) { setText(""); setAt(""); toast("Reminder set", { tone: "ok", ms: 2500 }); } }}>
      <input value=${text} onInput=${(e) => setText(e.target.value)} placeholder="Remind me to…" aria-label="Reminder text" required />
      <input type="datetime-local" value=${at} onInput=${(e) => setAt(e.target.value)} aria-label="When" required />
      <button class="btn sm">Add reminder</button>
    </form>
    <ul class="mem-list">${upcoming.map((r) => html`<li><${Icon} name="bell" size=${14} /><span>${r.text}</span><span class="mono muted">${relDay(ds(new Date(r.at)))} ${hhmm(r.at)}</span><button class="icon-btn sm" aria-label="Delete reminder" onClick=${() => deleteReminder(r.id)}><${Icon} name="x" size=${14} /></button></li>`)}</ul>
    ${upcoming.length === 0 && html`<p class="hint">No reminders waiting.</p>`}
    <h3 class="set-sub">Phone bridge</h3>
    <p class="set-hint">An iOS Shortcut can call <code>GET /api/reminders/phone</code> with your sign-in token, add each reminder to Apple Reminders, then post the ids to <code>/api/reminders/phone/ack</code>.</p>
    <button class="btn sm ghost" onClick=${async () => { try { await navigator.clipboard.writeText(getToken() || ""); toast("Token copied. Keep it private.", { tone: "ok" }); } catch { toast("Couldn't copy.", { tone: "warn" }); } }}><${Icon} name="key" size=${15} /> Copy sign-in token</button>
  </section>`;
}

function Data() {
  const exportAll = () => {
    const s = getState();
    const blob = new Blob([JSON.stringify({ app: "TIMELINE", version: 2, exportedAt: new Date().toISOString(), projects: s.projects, workItems: s.work, notes: s.notes }, null, 2)], { type: "application/json" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `timeline-${ds(new Date())}.json`; a.click(); URL.revokeObjectURL(a.href);
  };
  const importFile = async (e) => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    let data; try { data = JSON.parse(await f.text()); } catch { return toast("That file isn't valid JSON.", { tone: "danger" }); }
    const projects = Array.isArray(data) ? data : data.projects || [];
    if (!(await confirmDialog({ title: "Replace everything with this file?", body: `${projects.length} projects, ${(data.workItems || []).length} items and ${(data.notes || []).length} notes. Your current data is replaced.`, ok: "Replace", tone: "danger" }))) return;
    await put("/api/projects", { projects });
    if (data.workItems) await put("/api/work-items", { workItems: data.workItems });
    if (data.notes) await put("/api/notes", { notes: data.notes });
    await loadAll(); toast("Imported", { tone: "ok" });
  };
  const clearAll = async () => {
    if (!(await confirmDialog({ title: "Delete all your data?", body: "Projects, items and notes are removed for good. Export first if you might want them back.", ok: "Delete everything" }))) return;
    await Promise.all([put("/api/projects", { projects: [] }), put("/api/work-items", { workItems: [] }), put("/api/notes", { notes: [] })]);
    await loadAll(); toast("All data cleared", { tone: "info" });
  };
  return html`<section class="set-card">
    <h2>Data</h2>
    <p class="set-intro">Everything lives in one file on this machine (<code>server/data/db.json</code>).</p>
    <${Row} label="Export" hint="Projects, items and notes as JSON."><button class="btn sm" onClick=${exportAll}><${Icon} name="download" size=${15} /> Export</button><//>
    <${Row} label="Import" hint="Replaces your current data."><label class="btn sm ghost"><${Icon} name="upload" size=${15} /> Import…<input type="file" accept="application/json,.json" hidden onChange=${importFile} /></label><//>
    <${Row} label="Clear all data"><button class="btn sm danger" onClick=${clearAll}>Delete everything</button><//>
  </section>`;
}

function Account() {
  const user = useStore((s) => s.user);
  const [name, setName] = useState(user?.displayName || "");
  return html`<section class="set-card">
    <h2>Account</h2>
    <${Row} label="Name" hint="TIVI calls you this.">
      <form class="key-row" onSubmit=${async (e) => { e.preventDefault(); if (name.trim() && (await saveDisplayName(name.trim()))) toast("Saved", { tone: "ok", ms: 2000 }); }}><input value=${name} onInput=${(e) => setName(e.target.value)} aria-label="Display name" /><button class="btn sm" disabled=${!name.trim() || name.trim() === user?.displayName}>Save</button></form>
    <//>
    <${Row} label="Email"><span class="mono muted">${user?.email}</span><//>
    <${Row} label="Sign out" hint="On this device."><button class="btn sm ghost" onClick=${async () => { try { await disablePush(api); } catch {} await post("/api/auth/logout"); setToken(null); clearSnapshot(); localStorage.removeItem("tl_tivi_outbox"); location.href = "/login"; }}><${Icon} name="logout" size=${15} /> Sign out</button><//>
  </section>`;
}
