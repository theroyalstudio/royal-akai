import { KITS, renderKit, PAD_COLORS } from "./kits.js";
import { Engine, PARAMS, bpmOf } from "./audio.js";
import { Midi } from "./midi.js";
import { Seq } from "./seq.js";
import { Recorder, saveSample, loadSamples, deleteSample, autoTrim, crop, drawWave, decode } from "./sampler.js";

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };

const STATE = "royalakai.state.v1";
const DEFAULT_KNOBS = ["cutoff", "res", "reverb", "delay", "pitch", "start", "decay", "volume"];

const engine = new Engine();
const seq = new Seq(engine, onStep);
const state = {
  kit: 0,
  knobs: [...DEFAULT_KNOBS],
  knobMode: "all",
  sel: 0,
  padShadow: { pitch: 0.5, start: 0, decay: 1 },
  global: null,
  pad: null,
};
const kitCache = {};
let userSamples = {};
let ready = false;

// ---------- persistence ----------
function load() {
  try {
    const s = JSON.parse(localStorage.getItem(STATE) || "null");
    if (!s) return;
    Object.assign(state, { kit: s.kit ?? 0, knobs: s.knobs?.length === 8 ? s.knobs : state.knobs, knobMode: s.knobMode || "all", padShadow: s.padShadow || state.padShadow });
    if (s.global) Object.assign(engine.global, s.global);
    if (s.pad?.length === 8) engine.pad = s.pad;
    seq.load(s.seq);
    if (state.kit >= KITS.length) state.kit = 0;
  } catch (e) { console.warn(e); }
}
let saveT;
function save() {
  clearTimeout(saveT);
  saveT = setTimeout(() => {
    localStorage.setItem(STATE, JSON.stringify({ kit: state.kit, knobs: state.knobs, knobMode: state.knobMode, padShadow: state.padShadow, global: engine.global, pad: engine.pad, seq: seq.toJSON() }));
  }, 400);
}

// ---------- params ----------
function getParam(key) {
  if (key === "bpm") return (seq.bpm - 60) / 120;
  if (key === "swing") return seq.swing;
  if (PARAMS[key].pad) return state.knobMode === "pad" ? engine.pad[state.sel][key] : state.padShadow[key];
  return engine.global[key];
}

function setParam(key, v) {
  v = Math.min(1, Math.max(0, v));
  if (key === "bpm") setBpm(bpmOf(v));
  else if (key === "swing") { seq.swing = v; uiDirty.transport = true; }
  else if (PARAMS[key].pad) {
    if (state.knobMode === "pad") engine.setPad(state.sel, key, v);
    else { state.padShadow[key] = v; for (let i = 0; i < 8; i++) engine.setPad(i, key, v); }
  } else engine.set(key, v);
  uiDirty.knobs = true;
  save();
}

function setBpm(b) {
  seq.bpm = Math.min(180, Math.max(60, Math.round(b)));
  engine.setBpm(seq.bpm);
  uiDirty.transport = true; uiDirty.knobs = true; save();
}

// ---------- pads ----------
const padEls = [];
function buildPads() {
  const wrap = $("#pads");
  // LPD8 layout: top row is pads 5–8, bottom row pads 1–4
  const order = [4, 5, 6, 7, 0, 1, 2, 3];
  for (const i of order) {
    const p = el("div", "pad");
    p.style.setProperty("--c", PAD_COLORS[i]);
    p.innerHTML = `<span class="pn">${i + 1}</span><span class="pl"></span><span class="glow"></span><span class="mk"></span>`;
    p.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      const r = p.getBoundingClientRect();
      const vel = 0.55 + 0.45 * (1 - Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)));
      hit(i, vel, "touch");
      p.classList.add("down");
      try { p.setPointerCapture(e.pointerId); } catch {}
    });
    const up = () => p.classList.remove("down");
    p.addEventListener("pointerup", up); p.addEventListener("pointercancel", up); p.addEventListener("lostpointercapture", up);
    p.addEventListener("contextmenu", (e) => e.preventDefault());
    wrap.appendChild(p);
    padEls[i] = p;
  }
}

function labelPads() {
  const kit = KITS[state.kit];
  for (let i = 0; i < 8; i++) {
    const u = userSamples[`${kit.id}:${i}`];
    padEls[i].querySelector(".pl").textContent = u ? "★ " + (u.name || "Sample") : kit.pads[i].name;
  }
  $$("#grid .grow").forEach((r, i) => (r.querySelector(".tl").title = kit.pads[i].name));
}

function hit(i, vel, src) {
  if (!ready) return;
  engine.resume();
  engine.play(i, vel);
  const s = seq.record(i, vel);
  if (s != null) uiDirty.grid = true;
  flash(i, vel, src);
  if (state.sel !== i) { state.sel = i; uiDirty.sel = true; if (state.knobMode === "pad") uiDirty.knobs = true; }
}

function flash(i, vel, src) {
  const p = padEls[i];
  const glow = p.querySelector(".glow");
  glow.animate([{ opacity: 0.35 + 0.5 * vel }, { opacity: 0 }], { duration: 260, easing: "ease-out" });
  p.animate([{ transform: "translateY(3px) scale(.96)" }, { transform: "none" }], { duration: 140, easing: "ease-out" });
  if (src === "midi") p.querySelector(".mk").animate([{ opacity: 1 }, { opacity: 0 }], { duration: 380, easing: "ease-out" });
}

// ---------- knobs ----------
const knobEls = [];
function buildKnobs() {
  const wrap = $("#knobs");
  const opts = Object.entries(PARAMS).map(([k, p]) => `<option value="${k}">${p.label}</option>`).join("");
  for (let i = 0; i < 8; i++) {
    const k = el("div", "knob");
    k.style.setProperty("--kc", PAD_COLORS[i]);
    k.innerHTML = `
      <span class="num">K${i + 1}</span>
      <div class="dialk">
        <svg viewBox="0 0 100 100"><path d="${arc(0, 1)}" stroke="#3a332c" stroke-width="7" fill="none" stroke-linecap="round"/>
        <path class="va" d="" stroke="${PAD_COLORS[i]}" stroke-width="7" fill="none" stroke-linecap="round"/></svg>
        <div class="cap"><div class="tick"></div></div>
      </div>
      <div class="val"></div>
      <div class="lab"><span></span><select>${opts}</select></div>`;
    const sel = k.querySelector("select");
    sel.value = state.knobs[i];
    sel.addEventListener("change", () => { state.knobs[i] = sel.value; uiDirty.knobs = true; save(); });
    // drag up/down to turn
    const dial = k.querySelector(".dialk");
    let startY = 0, startV = 0, lastTap = 0;
    dial.addEventListener("pointerdown", (e) => {
      e.preventDefault(); engine.resume();
      dial.setPointerCapture(e.pointerId);
      startY = e.clientY; startV = getParam(state.knobs[i]);
      const now = performance.now();
      if (now - lastTap < 300) setParam(state.knobs[i], PARAMS[state.knobs[i]].def);
      lastTap = now;
    });
    dial.addEventListener("pointermove", (e) => {
      if (!dial.hasPointerCapture(e.pointerId)) return;
      setParam(state.knobs[i], startV + (startY - e.clientY) / 180);
      knobHit(i);
    });
    wrap.appendChild(k);
    knobEls.push(k);
  }
}

function arc(a, b) {
  // 270° sweep starting at the lower left
  const s = -225, sweep = 270;
  const p = (t) => { const ang = ((s + sweep * t) * Math.PI) / 180; return [50 + 44 * Math.cos(ang), 50 + 44 * Math.sin(ang)]; };
  const [x0, y0] = p(a), [x1, y1] = p(Math.max(a + 0.0001, b));
  const large = (b - a) * sweep > 180 ? 1 : 0;
  return `M${x0.toFixed(2)} ${y0.toFixed(2)} A44 44 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

function renderKnobs() {
  for (let i = 0; i < 8; i++) {
    const k = knobEls[i], key = state.knobs[i], v = getParam(key);
    k.querySelector(".va").setAttribute("d", v > 0.004 ? arc(0, v) : "");
    k.querySelector(".tick").style.transform = `rotate(${-135 + 270 * v}deg)`;
    k.querySelector(".val").textContent = PARAMS[key].fmt(v);
    k.querySelector(".lab span").textContent = PARAMS[key].label;
    k.querySelector("select").value = key;
  }
}

const knobTimers = [];
function knobHit(i) {
  knobEls[i].classList.add("hit");
  clearTimeout(knobTimers[i]);
  knobTimers[i] = setTimeout(() => knobEls[i].classList.remove("hit"), 250);
}

$("#knobMode").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  state.knobMode = b.dataset.mode; uiDirty.knobs = true; uiDirty.sel = true; save();
});

// ---------- transport ----------
function renderTransport() {
  $("#bpmVal").textContent = seq.bpm;
  $("#swingVal").textContent = Math.round(50 + seq.swing * 25) + "%";
  $("#play").classList.toggle("on", seq.playing);
  $("#play").textContent = seq.playing ? "■" : "▶";
  $("#rec").classList.toggle("on", seq.rec);
}

$("#play").addEventListener("click", () => { engine.resume(); seq.playing ? seq.stop() : seq.start(); uiDirty.transport = true; });
$("#rec").addEventListener("click", () => {
  engine.resume(); seq.rec = !seq.rec;
  if (seq.rec && !seq.playing) seq.start();
  uiDirty.transport = true;
});

function dragDial(node, get, set, perPx) {
  let y0 = 0, v0 = 0, moved = false;
  node.addEventListener("pointerdown", (e) => { e.preventDefault(); node.setPointerCapture(e.pointerId); y0 = e.clientY; v0 = get(); moved = false; });
  node.addEventListener("pointermove", (e) => {
    if (!node.hasPointerCapture(e.pointerId)) return;
    const d = (y0 - e.clientY) * perPx; if (Math.abs(y0 - e.clientY) > 3) moved = true;
    set(v0 + d);
  });
  return () => moved;
}
dragDial($("#bpmDial"), () => seq.bpm, (v) => setBpm(v), 0.25);
dragDial($("#swingDial"), () => seq.swing, (v) => { seq.swing = Math.min(1, Math.max(0, v)); uiDirty.transport = true; uiDirty.knobs = true; save(); }, 0.006);

let taps = [];
$("#tap").addEventListener("pointerdown", () => {
  const t = performance.now();
  taps = taps.filter((x) => t - x < 2000); taps.push(t);
  if (taps.length >= 3) {
    const gaps = taps.slice(1).map((x, i) => x - taps[i]);
    setBpm(60000 / (gaps.reduce((a, b) => a + b, 0) / gaps.length));
  }
});

// ---------- sequencer grid ----------
const cells = [];
function buildGrid() {
  const g = $("#grid");
  for (let t = 0; t < 8; t++) {
    const r = el("div", "grow");
    const tl = el("button", "tl", t + 1); tl.style.background = PAD_COLORS[t];
    tl.addEventListener("click", () => { state.sel = t; uiDirty.sel = true; });
    tl.addEventListener("dblclick", () => { seq.muted[t] = !seq.muted[t]; uiDirty.grid = true; });
    r.appendChild(tl);
    cells[t] = [];
    for (let s = 0; s < 16; s++) {
      const c = el("div", "cell" + (Math.floor(s / 4) % 2 ? " q" : ""));
      c.style.setProperty("--c", PAD_COLORS[t]);
      c.addEventListener("pointerdown", (e) => { e.preventDefault(); seq.toggle(t, s); uiDirty.grid = true; save(); });
      r.appendChild(c); cells[t][s] = c;
    }
    g.appendChild(r);
  }
}

function renderGrid() {
  const p = seq.pat;
  $$("#grid .grow").forEach((r, t) => { r.classList.toggle("sel", t === state.sel); r.classList.toggle("mute", seq.muted[t]); });
  for (let t = 0; t < 8; t++) for (let s = 0; s < 16; s++) {
    const v = p.vel[t][s], c = cells[t][s];
    c.classList.toggle("on", v > 0);
    if (v > 0) c.style.setProperty("--o", (0.45 + 0.55 * v).toFixed(2));
  }
  $$("#patterns button").forEach((b) => b.classList.toggle("on", +b.dataset.p === seq.cur));
  $("#quant").classList.toggle("on", seq.quant);
}

let phStep = -1;
function onStep(step) {
  if (phStep >= 0) for (let t = 0; t < 8; t++) cells[t][phStep].classList.remove("ph");
  phStep = step;
  if (step >= 0) for (let t = 0; t < 8; t++) cells[t][step].classList.add("ph");
}

$("#patterns").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; seq.cur = +b.dataset.p; uiDirty.grid = true; save(); });
$("#quant").addEventListener("click", () => { seq.quant = !seq.quant; uiDirty.grid = true; save(); });
$("#clrRow").addEventListener("click", () => { seq.clear(state.sel); uiDirty.grid = true; save(); });
$("#clrAll").addEventListener("click", () => { seq.clear(); uiDirty.grid = true; save(); });

// ---------- kits ----------
function buildKitList() {
  const list = $("#kitList");
  KITS.forEach((k, i) => {
    const b = el("button", "kitbtn");
    b.innerHTML = `<b>${k.name}</b><small>${k.pads.map((p) => p.name).join(" · ")}</small><span class="sw">${PAD_COLORS.map((c) => `<i style="background:${c}"></i>`).join("")}</span>`;
    b.addEventListener("click", () => selectKit(i));
    list.appendChild(b);
  });
}

async function getKit(i) {
  if (!kitCache[i]) kitCache[i] = renderKit(KITS[i]);
  return kitCache[i];
}

let kitReq = 0;
async function selectKit(i) {
  i = ((i % KITS.length) + KITS.length) % KITS.length;
  state.kit = i; save();
  const req = ++kitReq;
  $("#kitName").textContent = KITS[i].name.toUpperCase();
  $$(".kitbtn").forEach((b, k) => b.classList.toggle("on", k === i));
  const bufs = await getKit(i);
  if (req !== kitReq) return;
  applyKit(bufs);
  // warm the neighbours so switching feels instant
  setTimeout(() => { getKit(i + 1 < KITS.length ? i + 1 : 0); getKit(i ? i - 1 : KITS.length - 1); }, 300);
}

function applyKit(bufs) {
  const kit = KITS[state.kit];
  for (let p = 0; p < 8; p++) {
    const u = userSamples[`${kit.id}:${p}`];
    engine.buffers[p] = u ? u.buf : bufs[p];
    engine.chokes[p] = u ? null : kit.pads[p].choke ?? null;
  }
  labelPads();
}

$("#kitPrev").addEventListener("click", () => selectKit(state.kit - 1));
$("#kitNext").addEventListener("click", () => selectKit(state.kit + 1));
$("#kitName").addEventListener("click", () => showTab("kits"));

// ---------- tabs ----------
function showTab(name) {
  $$(".tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === name));
  $$(".panel").forEach((p) => p.classList.toggle("on", p.id === "tab-" + name));
  if (name === "sample") requestAnimationFrame(renderWave);
  if (name === "midi") uiDirty.midi = true;
}
$(".tabs").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) showTab(b.dataset.tab); });

// ---------- sampler ----------
const smp = { buf: null, s: 0, e: 1, rec: null, name: "Sample" };
function renderWave() {
  drawWave($("#wave"), smp.buf, smp.s, smp.e, PAD_COLORS[state.sel]);
  const w = $(".wavewrap").clientWidth;
  for (const [h, v] of [["#hStart", smp.s], ["#hEnd", smp.e]]) { $(h).style.display = smp.buf ? "block" : "none"; $(h).style.left = v * w + "px"; }
  $("#waveEmpty").style.display = smp.buf ? "none" : "flex";
}

function buildAssign() {
  const a = $("#assign");
  for (let i = 0; i < 8; i++) {
    const b = el("button", null, i + 1); b.style.background = PAD_COLORS[i];
    b.addEventListener("click", () => assignSample(i));
    a.appendChild(b);
  }
}

function setSample(buf, name) {
  smp.buf = buf; smp.name = name;
  [smp.s, smp.e] = autoTrim(buf);
  $("#recInfo").textContent = `${buf.duration.toFixed(2)}s · TRIMMED`;
  renderWave();
}

async function assignSample(i) {
  if (!smp.buf) { $("#recInfo").textContent = "NOTHING TO ASSIGN"; return; }
  const out = crop(engine.ctx, smp.buf, smp.s, smp.e);
  const kit = KITS[state.kit];
  const key = `${kit.id}:${i}`;
  const name = smp.name + " " + (i + 1);
  userSamples[key] = { buf: out, name };
  engine.buffers[i] = out; engine.chokes[i] = null;
  // a fresh sample plays from its start, natural length, original pitch
  engine.pad[i] = { pitch: 0.5, start: 0, decay: 1 };
  labelPads();
  hit(i, 0.9, "touch");
  $("#recInfo").textContent = `ON PAD ${i + 1}`;
  try { await saveSample(key, out, name); } catch (e) { console.warn(e); $("#recInfo").textContent = `PAD ${i + 1} (NOT SAVED)`; }
}

$("#recBtn").addEventListener("click", async () => {
  const b = $("#recBtn");
  if (smp.rec) {
    clearTimeout(smp.recT);
    try { const buf = await smp.rec.stop(); setSample(buf, "Rec"); }
    catch (e) { $("#recInfo").textContent = "REC FAILED"; console.warn(e); }
    smp.rec = null; b.classList.remove("live"); b.textContent = "● REC";
    return;
  }
  try {
    engine.resume();
    smp.rec = new Recorder(engine.ctx);
    await smp.rec.start();
    b.classList.add("live"); b.textContent = "■ STOP";
    smp.recT = setTimeout(() => smp.rec && b.click(), 10000);
  } catch (e) {
    console.warn(e); smp.rec = null;
    $("#recInfo").textContent = "NO MIC ACCESS";
  }
});

$("#fileIn").addEventListener("change", async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try { const buf = await decode(engine.ctx, await f.arrayBuffer()); setSample(buf, f.name.replace(/\.[^.]+$/, "").slice(0, 10)); }
  catch (err) { $("#recInfo").textContent = "CAN'T READ FILE"; }
  e.target.value = "";
});

$("#prevBtn").addEventListener("click", () => {
  if (!smp.buf) return; engine.resume();
  const s = engine.ctx.createBufferSource(); s.buffer = smp.buf; s.connect(engine.input);
  s.start(0, smp.s * smp.buf.duration, (smp.e - smp.s) * smp.buf.duration);
});
$("#trimBtn").addEventListener("click", () => { if (smp.buf) { [smp.s, smp.e] = autoTrim(smp.buf); renderWave(); } });
$("#resetPad").addEventListener("click", async () => {
  const kit = KITS[state.kit], key = `${kit.id}:${state.sel}`;
  if (!userSamples[key]) { $("#recInfo").textContent = `PAD ${state.sel + 1} IS STOCK`; return; }
  delete userSamples[key]; await deleteSample(key);
  applyKit(await getKit(state.kit));
  $("#recInfo").textContent = `PAD ${state.sel + 1} RESET`;
});

for (const [id, which] of [["#hStart", "s"], ["#hEnd", "e"]]) {
  const h = $(id);
  h.addEventListener("pointerdown", (e) => { e.preventDefault(); h.setPointerCapture(e.pointerId); });
  h.addEventListener("pointermove", (e) => {
    if (!h.hasPointerCapture(e.pointerId)) return;
    const r = $(".wavewrap").getBoundingClientRect();
    let v = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    if (which === "s") smp.s = Math.min(v, smp.e - 0.01); else smp.e = Math.max(v, smp.s + 0.01);
    renderWave();
  });
}

// ---------- MIDI ----------
const midiLog = [];
const midi = new Midi({
  pad: (i, vel) => hit(i, vel, "midi"),
  knob: (i, v) => { setParam(state.knobs[i], v); knobHit(i); },
  program: (n) => selectKit(n % KITS.length),
  activity: (m) => {
    let line;
    if (m.type === "note") line = `PAD ${m.pad + 1} · NOTE ${m.num} · VEL ${m.val}`;
    else if (m.type === "cc" && m.pad != null) line = `PAD ${m.pad + 1} · CC ${m.num} · ${m.val}`;
    else if (m.type === "cc") line = `KNOB ${m.knob + 1} (${PARAMS[state.knobs[m.knob]]?.label || "?"}) · CC ${m.num} · ${m.val}`;
    else if (m.type === "pc") line = `PROGRAM ${m.num} → KIT ${KITS[m.num % KITS.length].name}`;
    else line = `MSG ${m.raw.map((x) => x.toString(16).padStart(2, "0")).join(" ")}`;
    midiLog.unshift(line + `  ch${m.ch}`); midiLog.length = Math.min(midiLog.length, 8);
    uiDirty.midi = true; uiDirty.led = true;
  },
  devices: () => { uiDirty.midi = true; uiDirty.led = true; },
  learn: (L) => {
    const box = $("#learnBox");
    box.hidden = !L;
    if (L) $("#learnText").textContent = L.kind === "pads" ? `Hit physical PAD ${L.index + 1}` : `Turn physical KNOB ${L.index + 1}`;
    uiDirty.midi = true;
  },
});

$("#learnPads").addEventListener("click", () => { showTab("midi"); midi.startLearn("pads"); });
$("#learnKnobs").addEventListener("click", () => { showTab("midi"); midi.startLearn("knobs"); });
$("#learnStop").addEventListener("click", () => midi.stopLearn());
$("#resetMap").addEventListener("click", () => { midi.reset(); uiDirty.midi = true; });
$("#led").addEventListener("click", () => showTab("midi"));

const HELP_URL = "https://apps.apple.com/app/midiweb-browser/id6757226617";
function renderMidi() {
  const h = midi.health();
  const st = $("#midiStatus");
  const names = midi.inputs().map((i) => i.name);
  const lpd = names.find((n) => /lpd/i.test(n || ""));
  const msgs = {
    unsupported: `<b>No MIDI in this browser.</b> Safari on iPhone can't read USB MIDI. The touch pads work here.<ul><li>For the LPD8, open this page in <a href="${HELP_URL}" target="_blank">MIDIWeb Browser</a> (free) and use its "Open Site as App".</li><li>On a computer, use Chrome or Edge.</li></ul>`,
    denied: `<b>MIDI access was refused.</b> Allow MIDI for this site in the browser's settings, then reload.`,
    idle: `<b>Starting MIDI…</b>`,
    none: `<b>No MIDI device found.</b><ul><li>Plug the LPD8 into the iPhone's USB-C port (USB-C to USB-B/Mini cable or adapter).</li><li>The LPD8's pads should light up when it has power.</li><li>Unplug and plug it back in. This screen updates on its own.</li></ul>`,
    off: `<b>A device is there but disconnected.</b> Tap it below to connect.`,
    waiting: `<b>${lpd || names[0] || "Device"} connected.</b> Hit a pad or turn a knob.`,
    silent: `<b>Connected, but nothing is coming in.</b><ul><li>Press the LPD8's <b>PAD</b> button (not PROG CHNG or CC) so pads send notes.</li><li>Press <b>PROG SELECT</b> then pad 1 to load program 1.</li><li>Try another cable or adapter; some charge-only cables carry no data.</li><li>Unplug, wait 3 seconds, plug back in.</li></ul>`,
    ok: `<b>${lpd || names[0] || "Device"}</b> connected and talking.`,
    active: `<b>${lpd || names[0] || "Device"}</b> connected · receiving`,
  };
  st.innerHTML = msgs[h] || "";
  const dv = $("#devices"); dv.innerHTML = "";
  for (const inp of midi.inputs()) {
    const on = midi.isOn(inp);
    const d = el("div", "dev" + (on ? " on" : ""), `<i class="dot"></i><span>${(inp.name || "MIDI input").replace(/</g, "")}</span>`);
    const b = el("button", "chip" + (on ? "" : " on"), on ? "DISCONNECT" : "CONNECT");
    b.addEventListener("click", () => midi.toggle(inp));
    d.appendChild(b); dv.appendChild(d);
  }
  const m = midi.describe();
  $("#mapView").innerHTML = `<b>PAD</b>${m.pads.map((x) => `<span>${x}</span>`).join("")}<b>KNOB</b>${m.knobs.map((x) => `<span>${x}</span>`).join("")}`;
  $("#monitor").innerHTML = midiLog.map((l) => `<div>${l}</div>`).join("") || `<div style="color:var(--dim)">MIDI activity shows here</div>`;
}

// ---------- render loop ----------
const uiDirty = { knobs: true, transport: true, grid: true, midi: true, led: true, sel: true };
let lastHealth = "";
function frame() {
  seq.poll();
  if (uiDirty.knobs) { renderKnobs(); uiDirty.knobs = false; }
  if (uiDirty.transport) { renderTransport(); uiDirty.transport = false; }
  if (uiDirty.sel) {
    padEls.forEach((p, i) => p.classList.toggle("sel", i === state.sel));
    $("#selPadNum").textContent = state.sel + 1;
    $$("#knobMode button").forEach((b) => b.classList.toggle("on", b.dataset.mode === state.knobMode));
    uiDirty.grid = true; uiDirty.sel = false;
    if ($("#tab-sample").classList.contains("on")) renderWave();
  }
  if (uiDirty.grid) { renderGrid(); uiDirty.grid = false; }
  const h = midi.health();
  if (h !== lastHealth) { uiDirty.led = true; uiDirty.midi = true; lastHealth = h; }
  if (uiDirty.led) { $("#led").dataset.h = h; uiDirty.led = false; }
  if (uiDirty.midi && $("#tab-midi").classList.contains("on")) { renderMidi(); uiDirty.midi = false; }
  if (smp.rec) $("#recInfo").textContent = `REC ${((performance.now() - smp.rec.startedAt) / 1000).toFixed(1)}s ${"▮".repeat(Math.round(smp.rec.level() * 10))}`;
  requestAnimationFrame(frame);
}
// flash the LED back after activity
setInterval(() => { if (midi.health() !== $("#led").dataset.h) uiDirty.led = true; }, 300);

// computer keyboard, handy for testing on a laptop
const KEYS = { z: 0, x: 1, c: 2, v: 3, a: 4, s: 5, d: 6, f: 7 };
window.addEventListener("keydown", (e) => {
  if (e.repeat || e.target.tagName === "SELECT") return;
  if (e.key in KEYS) hit(KEYS[e.key], 0.85, "touch");
  if (e.key === " ") { e.preventDefault(); $("#play").click(); }
});

// iOS: audio can be suspended by calls, Siri, or going to the background
document.addEventListener("pointerdown", () => engine.resume(), { capture: true });
document.addEventListener("visibilitychange", () => { if (!document.hidden) engine.resume(); else save(); });

// ---------- start ----------
async function boot() {
  load();
  buildPads(); buildKnobs(); buildGrid(); buildKitList(); buildAssign();
  $("#kitName").textContent = KITS[state.kit].name.toUpperCase();
  labelPads();
  requestAnimationFrame(frame);
  if (!midi.supported) $("#splashNote").textContent = "This browser has no MIDI: the touch pads work, and the MIDI tab explains how to connect the LPD8.";
  $("#startBtn").addEventListener("click", start, { once: true });
}

async function start() {
  const btn = $("#startBtn");
  btn.textContent = "LOADING SOUNDS…";
  await engine.init();
  engine.resume();
  for (const k in engine.global) engine.set(k, engine.global[k], true);
  engine.setBpm(seq.bpm);
  try { userSamples = await loadSamples(engine.ctx); } catch (e) { console.warn(e); }
  await selectKit(state.kit);
  ready = true;
  $("#splash").classList.add("gone");
  midi.start();
  uiDirty.knobs = uiDirty.transport = uiDirty.grid = true;
}

boot();

if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});

// test hook
window.__ra = { engine, seq, midi, state, hit, setParam, selectKit };
