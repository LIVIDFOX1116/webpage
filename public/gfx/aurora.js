/* ════════════════════════════════════════
   AURORA — TIVI's living background. One raw WebGL2 fragment shader.

   Curtains of light in TIVI's reserved hue hang above a horizon. Their
   speed, brightness and ray density follow TIVI's mood:
     idle       slow drift, barely there
     listening  a little brighter (composer focused)
     thinking   faster, brighter, more rays
     proposing  each proposal sends a ripple along the curtains
     awaiting   steady glow while drafts wait for review
     applied    a brief shift toward green
     error      a brief warm dip
   The light gathers where TIVI lives: behind the rail on desktop, along
   the bottom (tab bar / sheet) on phones. Content stays on solid
   surfaces, so the aurora never sits behind text you need to read.

   Budget: half-resolution buffer, a quality manager that drops
   resolution and octaves when frames run long, 30 fps when active and
   12 fps when idle, paused when hidden. Reduced motion or Motion: Off
   draws one still frame. Context loss is handled.
════════════════════════════════════════ */
const canvas = document.getElementById("aurora");

const VERT = `#version 300 es
const vec2 P[3] = vec2[3](vec2(-1.,-1.), vec2(3.,-1.), vec2(-1.,3.));
void main(){ gl_Position = vec4(P[gl_VertexID], 0., 1.); }`;

const FRAG = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform float uTime, uEnergy, uRays, uRipple, uRippleT, uHueMix, uLoad, uDark;
uniform vec2 uFocus;
uniform vec3 uBg, uTivi, uAlt;
uniform int uOct;
out vec4 o;

float h11(float p){ return fract(sin(p*127.1)*43758.5453); }
float h21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float n11(float x){ float i = floor(x), f = fract(x); f = f*f*(3.-2.*f); return mix(h11(i), h11(i+1.), f); }
float n21(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ float a = .5, s = 0.; for(int i = 0; i < 5; i++){ if(i >= uOct) break; s += a*n21(p); p = p*2.03 + 7.1; a *= .5; } return s; }

// One curtain: a wavy ribbon with vertical rays hanging below it.
float curtain(vec2 uv, float seed, float t, float y0){
  float x = uv.x;
  float wave = (fbm(vec2(x*1.4 + seed, t*.12 + seed)) - .5) * .55
             + sin(x*2.2 + t*.25 + seed*3.) * .06;
  // a ripple travelling along the curtain when a proposal lands
  float rp = uRipple * exp(-pow((x - uFocus.x) * 3. - (uRippleT*2.2), 2.)) * .12;
  float y = y0 + wave + rp;
  float d = uv.y - y;
  float rays = .55 + .45*n11(x*38. + seed*10. + t*.6) * mix(.6, 1.2, uRays);
  rays *= .7 + .3*n11(x*9. - t*.3 + seed);
  float top = exp(-d*d*900.);                          // bright edge
  float hang = step(d, 0.) * exp(d * (4.2 - 1.2*uRays));   // curtain body fading downward
  return top*.9 + hang*rays;
}

void main(){
  vec2 frag = gl_FragCoord.xy / uRes;
  float aspect = uRes.x / uRes.y;
  vec2 uv = vec2(frag.x * aspect, frag.y);
  float t = uTime;

  // Curtains hang from near the top; mobile focus pulls them down toward the bottom.
  float base = mix(.80, .30, step(uFocus.y, .2));
  float a = curtain(vec2(uv.x*.9, uv.y), 1.7, t, base)
          + .7*curtain(vec2(uv.x*1.15 + 3., uv.y), 4.3, t*1.1, base - .07)
          + .45*curtain(vec2(uv.x*.7 - 2., uv.y), 8.9, t*.8, base + .05);

  // Gather the light where TIVI lives.
  vec2 fp = vec2(uFocus.x * aspect, uFocus.y);
  float dist = length((uv - fp) * vec2(.55, 1.));
  float gather = mix(.30, 1., exp(-dist*dist*2.2));
  float glow = exp(-dist*dist*5.) * .35;              // soft halo behind the rail

  float energy = uEnergy * (1. + uLoad*.25);
  float intensity = (a * .55 + glow) * gather * energy;

  vec3 col = mix(uTivi, uAlt, uHueMix);
  // second hue band for depth: slightly shifted toward the background tint at the tips
  vec3 aur = mix(col, mix(col, uBg, .35), smoothstep(base - .05, base - .35, uv.y));
  float lift = uDark > .5 ? 1. : .55;                   // lighter theme: gentler
  vec3 c = uBg + aur * intensity * lift;

  // Film grain: cheap texture, keeps gradients from banding.
  float g = h21(gl_FragCoord.xy + fract(t*13.)) - .5;
  c += g * (uDark > .5 ? .018 : .012);

  o = vec4(c, 1.);
}`;

const MOODS = {
  idle:      { energy: 0.32, speed: 0.14, rays: 0.20 },
  listening: { energy: 0.48, speed: 0.20, rays: 0.35 },
  thinking:  { energy: 0.95, speed: 0.70, rays: 1.00 },
  proposing: { energy: 0.85, speed: 0.50, rays: 0.80 },
  awaiting:  { energy: 0.62, speed: 0.22, rays: 0.50 },
  applied:   { energy: 0.80, speed: 0.30, rays: 0.40, hue: 1 },
  error:     { energy: 0.30, speed: 0.10, rays: 0.10, hue: 1 },
};

let gl, prog, U = {}, raf = 0, lastFrame = 0, simTime = Math.random() * 100, lastNow = performance.now();
let mood = "idle", target = { ...MOODS.idle }, cur = { energy: 0.32, speed: 0.14, rays: 0.2, hue: 0 };
let ripple = 0, rippleT = 0, load = 0, enabled = true, still = false, quality = { scale: 0.5, oct: 5 };
let colors = { bg: [0.08, 0.08, 0.07], tivi: [0.4, 0.85, 0.8], alt: [0.4, 0.85, 0.5], dark: 1 };
let slow = 0, fast = 0;

function compile(type, src) {
  const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.warn("aurora shader:", gl.getShaderInfoLog(s)); return null; }
  return s;
}
function init() {
  gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: "low-power", preserveDrawingBuffer: false });
  if (!gl) { document.documentElement.classList.add("no-aurora"); return false; }
  const v = compile(gl.VERTEX_SHADER, VERT), f = compile(gl.FRAGMENT_SHADER, FRAG);
  if (!v || !f) return false;
  prog = gl.createProgram(); gl.attachShader(prog, v); gl.attachShader(prog, f); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { console.warn("aurora link:", gl.getProgramInfoLog(prog)); return false; }
  gl.useProgram(prog);
  gl.bindVertexArray(gl.createVertexArray());
  for (const n of ["uRes", "uTime", "uEnergy", "uRays", "uRipple", "uRippleT", "uHueMix", "uLoad", "uDark", "uFocus", "uBg", "uTivi", "uAlt", "uOct"]) U[n] = gl.getUniformLocation(prog, n);
  readColors(); resize();
  return true;
}

/* Resolve CSS colours (oklch) to sRGB through a 1px 2D canvas. */
const probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
function rgbOf(css) {
  probe.clearRect(0, 0, 1, 1); probe.fillStyle = "#000"; probe.fillStyle = css; probe.fillRect(0, 0, 1, 1);
  const d = probe.getImageData(0, 0, 1, 1).data; return [d[0] / 255, d[1] / 255, d[2] / 255];
}
function readColors() {
  const cs = getComputedStyle(document.documentElement);
  const dark = document.documentElement.dataset.theme !== "light";
  colors = { bg: rgbOf(cs.getPropertyValue("--n1").trim() || "#141210"), tivi: rgbOf(cs.getPropertyValue("--tivi").trim() || "#5fd3c8"), alt: rgbOf(cs.getPropertyValue("--ok").trim()), dark: dark ? 1 : 0 };
  if (mood === "error") colors.alt = rgbOf(cs.getPropertyValue("--danger").trim());
  if (!dark) colors.tivi = rgbOf("oklch(0.72 0.12 192)");
  if (still) frame(performance.now(), true);
}
function resize() {
  if (!gl) return;
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const w = Math.max(1, Math.round(innerWidth * dpr * quality.scale)), h = Math.max(1, Math.round(innerHeight * dpr * quality.scale));
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; gl.viewport(0, 0, w, h); }
  if (still) frame(performance.now(), true);
}
function focusPoint() {
  const narrow = innerWidth < 900;
  if (narrow) return [0.5, 0.8]; // high on phones, clear of the tab bar
  const railOpen = document.querySelector(".app[data-rail='open']");
  return railOpen ? [0.9, 0.62] : [0.97, 0.5];
}

function frame(now, force) {
  raf = 0;
  if (!gl || !enabled) return;
  const active = mood !== "idle" || ripple > 0.01;
  const interval = still ? 0 : active ? 1000 / 30 : 1000 / 12;
  if (!force && now - lastFrame < interval - 2) { schedule(); return; }
  const dt = Math.min(0.1, (now - lastNow) / 1000); lastNow = now;
  const spent = now - lastFrame; lastFrame = now;
  // ease toward the mood's targets
  const k = 1 - Math.exp(-dt * 3.2);
  for (const key of ["energy", "speed", "rays"]) cur[key] += (target[key] - cur[key]) * k;
  cur.hue += ((target.hue || 0) - cur.hue) * (1 - Math.exp(-dt * 6));
  if (!still) simTime += dt * cur.speed * 2;
  ripple *= Math.exp(-dt * 1.6); rippleT += dt;

  const t0 = performance.now();
  gl.uniform2f(U.uRes, canvas.width, canvas.height);
  gl.uniform1f(U.uTime, simTime);
  gl.uniform1f(U.uEnergy, cur.energy);
  gl.uniform1f(U.uRays, cur.rays);
  gl.uniform1f(U.uRipple, ripple);
  gl.uniform1f(U.uRippleT, rippleT);
  gl.uniform1f(U.uHueMix, cur.hue * 0.7);
  gl.uniform1f(U.uLoad, load);
  gl.uniform1f(U.uDark, colors.dark);
  const fp = focusPoint(); gl.uniform2f(U.uFocus, fp[0], fp[1]);
  gl.uniform3fv(U.uBg, colors.bg); gl.uniform3fv(U.uTivi, colors.tivi); gl.uniform3fv(U.uAlt, colors.alt);
  gl.uniform1i(U.uOct, quality.oct);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  manageQuality(spent, performance.now() - t0, active);
  if (!still) schedule();
}
/* Quality manager: if frames run long, drop octaves, then resolution. */
function manageQuality(spent, cpu, active) {
  if (!active || still) return;
  const budget = 1000 / 30;
  if (spent > budget * 1.6) { slow++; fast = 0; } else if (spent < budget * 1.1) { fast++; slow = 0; }
  if (slow > 20) { slow = 0; if (quality.oct > 3) quality.oct--; else if (quality.scale > 0.34) { quality.scale = 0.34; resize(); } }
  if (fast > 240) { fast = 0; if (quality.scale < 0.5) { quality.scale = 0.5; resize(); } else if (quality.oct < 5) quality.oct++; }
}
function schedule() {
  if (raf || !enabled || document.hidden) return;
  if (document.querySelector("dialog.sheet[open]") && innerWidth < 900 && mood === "idle") { setTimeout(schedule, 500); return; }
  raf = requestAnimationFrame(frame);
}

function lookState() {
  let l = {}; try { l = JSON.parse(localStorage.getItem("tl_look") || "{}"); } catch {}
  enabled = l.aurora !== false;
  still = matchMedia("(prefers-reduced-motion: reduce)").matches || l.motion === "off";
  canvas.classList.toggle("on", enabled && !!gl);
  document.documentElement.classList.toggle("aurora-on", enabled && !!gl);
}

function setMood(m, soft) {
  if (!MOODS[m]) return;
  // focusing the composer brightens a resting TIVI, but never calms a busy one
  if (soft && m === "listening" && !["idle", "awaiting"].includes(mood)) return;
  mood = m;
  target = { ...MOODS[m] };
  const cs = getComputedStyle(document.documentElement);
  if (m === "error") colors.alt = rgbOf(cs.getPropertyValue("--danger").trim());
  else if (m === "applied") colors.alt = rgbOf(cs.getPropertyValue("--ok").trim());
  if (still) frame(performance.now(), true); else schedule();
}

if (canvas && init()) {
  lookState();
  addEventListener("resize", resize);
  addEventListener("tl:look", () => { setTimeout(() => { lookState(); readColors(); if (enabled) schedule(); }, 30); });
  addEventListener("tivi:mood", (e) => setMood(e.detail.mood, e.detail.soft));
  addEventListener("tivi:pulse", (e) => { ripple = Math.min(1.4, ripple + (e.detail?.strength || 1)); rippleT = 0; schedule(); });
  addEventListener("tivi:load", (e) => { load = e.detail.load || 0; });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { lastNow = performance.now(); schedule(); } });
  matchMedia("(prefers-reduced-motion: reduce)").addEventListener("change", () => { lookState(); schedule(); });
  new MutationObserver(() => readColors()).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "style", "data-contrast"] });
  canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); cancelAnimationFrame(raf); raf = 0; });
  canvas.addEventListener("webglcontextrestored", () => { if (init()) { lookState(); schedule(); } });
  // the app's layout (rail open/closed) moves the focus point
  new MutationObserver(() => { if (still) frame(performance.now(), true); }).observe(document.getElementById("app"), { subtree: true, attributes: true, attributeFilter: ["data-rail"] });
  frame(performance.now(), true);
  schedule();
}
window.TiviAurora = { get state() { return { mood, enabled, still, quality: { ...quality }, webgl: !!gl, energy: +cur.energy.toFixed(2) }; } };
