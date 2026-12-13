/* SIGN IN / SIGN UP — one card over the aurora. */
import { html } from "../html.js";
import { useState, useRef } from "preact/hooks";
import { shake } from "../ui.js";
import { post, setToken } from "../api.js";
import { navigate } from "../router.js";

export function AuthView({ mode, onDone }) {
  const signup = mode === "signup";
  const [f, setF] = useState({ name: "", email: "", password: "" });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const card = useRef();
  const on = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setErr(""); setBusy(true);
    const r = signup
      ? await post("/api/auth/signup", { email: f.email.trim(), password: f.password, displayName: f.name.trim() || undefined })
      : await post("/api/auth/login", { email: f.email.trim(), password: f.password });
    setBusy(false);
    if (!r.ok) { setErr(r.data.error || "That didn't work. Try again."); shake(card.current); return; }
    setToken(r.data.token);
    onDone();
  };
  return html`<div class="auth">
    <form ref=${card} class="auth-card glass" onSubmit=${submit} aria-labelledby="auth-h">
      <div class="auth-brand"><span class="brand-mark lg" aria-hidden="true"><i></i></span><span class="brand-name">TIMELINE</span></div>
      <h1 id="auth-h">${signup ? "Make your timeline" : "Welcome back"}</h1>
      <p class="lede">${signup ? "Everything stays on this machine." : "Sign in to pick up where you left off."}</p>
      ${signup && html`<label class="field"><span>Your name</span><input value=${f.name} onInput=${on("name")} autocomplete="name" placeholder="What should TIVI call you?" /></label>`}
      <label class="field"><span>Email</span><input type="email" required value=${f.email} onInput=${on("email")} autocomplete="email" /></label>
      <label class="field"><span>Password</span><input type="password" required minlength=${signup ? 6 : undefined} value=${f.password} onInput=${on("password")} autocomplete=${signup ? "new-password" : "current-password"} /></label>
      ${err && html`<p class="auth-err" role="alert">${err}</p>`}
      <button class="btn accent wide" disabled=${busy}>${busy ? (signup ? "Creating…" : "Signing in…") : signup ? "Create account" : "Sign in"}</button>
      <p class="auth-switch">${signup ? html`Already have an account? <a href="/login" onClick=${(e) => { e.preventDefault(); navigate("/login"); }}>Sign in</a>` : html`New here? <a href="/signup" onClick=${(e) => { e.preventDefault(); navigate("/signup"); }}>Create an account</a>`}</p>
    </form>
  </div>`;
}
