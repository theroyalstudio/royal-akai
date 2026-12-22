import { KITS, renderKit, PAD_COLORS } from "./kits.js";
import { Engine, PARAMS, bpmOf } from "./audio.js";
import { Midi } from "./midi.js";
import { Seq } from "./seq.js";
import { Recorder, saveSample, loadSamples, deleteSample, autoTrim, crop, drawWave, decode, micError, extractByPlaying } from "./sampler.js";
import { TakeRecorder, saveTake, listTakes, deleteTake, wavBlob, mp3Blob, takeMidi, patternMidi, midiBlob, shareFile, fileStamp, sampleF } from "./take.js";
import { detectTempo, TEMPO } from "./tempo.js";
import { Song, FX_KEYS, FX_DEFAULT, GROUP, filterLabel, fxAt, hasMoves } from "./song.js";

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const press = (b, on) => b.setAttribute("aria-pressed", on ? "true" : "false");

const STATE = "royalakai.state.v1";
const SESSIONS = "royalakai.sessions.v1";
const DEFAULT_KNOBS = ["cutoff", "res", "reverb", "delay", "pitch", "start", "decay", "volume"];

const engine = new Engine();
const seq = new Seq(engine, onStep);
const takeRec = new TakeRecorder(engine);
const state = {
  kit: 0,
  knobs: [...DEFAULT_KNOBS],
  knobMode: "all",
  sel: 0,
  padShadow: { pitch: 0.5, start: 0, decay: 1 },
};
const kitCache = {};
let userSamples = {};
let ready = false;

let toastT;
function toast(msg) {
  let t = $(".toast"); if (!t) { t = el("div", "toast"); document.body.appendChild(t); }
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 2200);
}

// ---------- persistence ----------
function snapshot() {
  return { kit: state.kit, knobs: [...state.knobs], knobMode: state.knobMode, padShadow: { ...state.padShadow }, global: { ...engine.global }, pad: engine.pad.map((p) => ({ ...p })), seq: JSON.parse(JSON.stringify(seq.toJSON())) };
}
function applySnapshot(s) {
  if (!s) return;
  state.kit = Math.min(KITS.length - 1, s.kit ?? 0);
  if (s.knobs?.length === 8) state.knobs = s.knobs.filter((k) => PARAMS[k]).length === 8 ? s.knobs : [...DEFAULT_KNOBS];
  state.knobMode = s.knobMode || "all";
  if (s.padShadow) state.padShadow = s.padShadow;
  if (s.global) Object.assign(engine.global, s.global);
  if (s.pad?.length === 8) engine.pad = s.pad;
  seq.load(s.seq);
}
function load() {
  try { applySnapshot(JSON.parse(localStorage.getItem(STATE) || "null")); } catch (e) { console.warn(e); }
}
let saveT;
function save() {
  clearTimeout(saveT);
  saveT = setTimeout(() => { try { localStorage.setItem(STATE, JSON.stringify(snapshot())); } catch {} }, 400);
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

function turnKnob(i, v) {
  // song mode: knobs 1-4 can play the effects of the song or a recorded track
  try { if (songUI.knobs && i < 4 && song.project) { fxMove(FX_KEYS[i], v); return; } } catch {}
  setParam(state.knobs[i], v);
  if (engine.ctx) takeRec.cc(i, Math.min(1, Math.max(0, v)), engine.ctx.currentTime);
  knobHit(i);
}

function setBpm(b) {
  seq.bpm = Math.min(180, Math.max(60, Math.round(b)));
  engine.setBpm(seq.bpm);
  try { song.setBpm(seq.bpm); } catch {}
  uiDirty.transport = true; uiDirty.knobs = true; save();
}

// ---------- pads ----------
const padEls = [];
function buildPads() {
  const wrap = $("#pads");
  // LPD8 layout: top row is pads 5–8, bottom row pads 1–4
  for (const i of [4, 5, 6, 7, 0, 1, 2, 3]) {
    const p = el("div", "pad");
    p.dataset.pad = i;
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
    padEls[i].querySelector(".pl").textContent = u ? (u.name || "Sample") : kit.pads[i].name;
  }
}

let pending = null;
function hit(i, vel, src) {
  if (!ready) {
    // sound isn't on yet: play this hit as soon as it is
    pending = [i, vel, src];
    if (src === "midi" && !engine.ctx) toast("Tap the screen once to turn the sound on");
    return;
  }
  engine.resume();
  engine.play(i, vel);
  tempoHit();
  if (seq.record(i, vel) != null) uiDirty.grid = true;
  flash(i, vel, src);
  if (state.sel !== i) { state.sel = i; uiDirty.sel = true; if (state.knobMode === "pad") uiDirty.knobs = true; }
}

function flash(i, vel, src) {
  const p = padEls[i];
  p.querySelector(".glow").animate([{ opacity: 0.25 + 0.45 * vel }, { opacity: 0 }], { duration: 220, easing: "ease-out" });
  p.animate([{ transform: "scale(.96)" }, { transform: "none" }], { duration: 130, easing: "ease-out" });
  if (src === "midi") p.querySelector(".mk").animate([{ opacity: 1 }, { opacity: 0 }], { duration: 380, easing: "ease-out" });
}

// ---------- knobs ----------
const knobEls = [];
function buildKnobs() {
  const wrap = $("#knobs");
  const opts = Object.entries(PARAMS).map(([k, p]) => `<option value="${k}">${p.label}</option>`).join("");
  for (let i = 0; i < 8; i++) {
    const k = el("div", "knob");
    k.innerHTML = `
      <span class="num">${i + 1}</span>
      <div class="dialk">
        <svg viewBox="0 0 100 100">
          <path d="${arc(0, 1)}" stroke="#333" stroke-width="1" fill="none"/>
          <path class="va" d="" stroke="${PAD_COLORS[i]}" stroke-width="7" fill="none"/>
          <circle cx="50" cy="50" r="31" fill="none" stroke="#fff" stroke-width="1"/>
          <line class="tick" x1="50" y1="50" x2="50" y2="22" stroke="#fff" stroke-width="1.5"/>
        </svg>
      </div>
      <div class="val"></div>
      <div class="lab"><span></span><select aria-label="Knob ${i + 1} controls">${opts}</select></div>`;
    const sel = k.querySelector("select");
    sel.value = state.knobs[i];
    sel.addEventListener("change", () => { state.knobs[i] = sel.value; uiDirty.knobs = true; save(); });
    const dial = k.querySelector(".dialk");
    let startY = 0, startV = 0, lastTap = 0;
    dial.addEventListener("pointerdown", (e) => {
      e.preventDefault(); engine.resume();
      dial.setPointerCapture(e.pointerId);
      startY = e.clientY; startV = getParam(state.knobs[i]);
      const now = performance.now();
      if (now - lastTap < 300) turnKnob(i, PARAMS[state.knobs[i]].def);
      lastTap = now;
    });
    dial.addEventListener("pointermove", (e) => {
      if (!dial.hasPointerCapture(e.pointerId)) return;
      turnKnob(i, startV + (startY - e.clientY) / 180);
    });
    wrap.appendChild(k);
    knobEls.push(k);
  }
}

function arc(a, b) {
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
    k.querySelector(".tick").setAttribute("transform", `rotate(${-135 + 270 * v} 50 50)`);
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
  $("#play").setAttribute("aria-label", seq.playing ? "Stop" : "Play");
  $("#rec").classList.toggle("on", seq.rec);
  $("#take").classList.toggle("on", takeRec.active);
}

$("#play").addEventListener("click", async () => { await start(); engine.resume(); seq.playing ? seq.stop() : seq.start(); uiDirty.transport = true; uiDirty.grid = true; });
$("#rec").addEventListener("click", async () => {
  await start(); engine.resume(); seq.rec = !seq.rec;
  if (seq.rec && !seq.playing) seq.start();
  uiDirty.transport = true;
});

function dragDial(node, get, set, perPx) {
  let y0 = 0, v0 = 0;
  node.addEventListener("pointerdown", (e) => { e.preventDefault(); node.setPointerCapture(e.pointerId); y0 = e.clientY; v0 = get(); });
  node.addEventListener("pointermove", (e) => { if (node.hasPointerCapture(e.pointerId)) set(v0 + (y0 - e.clientY) * perPx); });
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

// ---------- takes: audio + MIDI of everything you play ----------
engine.onNote = (i, vel, t) => takeRec.note(i, vel, t);
takeRec.onLimit = () => stopTake();

$("#take").addEventListener("click", async () => {
  await start(); engine.resume();
  if (songUI.rec) return stopTrack();
  if (takeRec.active) return stopTake();
  try { await takeRec.start(); toast("Recording take"); }
  catch (e) { console.warn(e); toast("Can't record here"); }
  uiDirty.transport = true;
});

async function stopTake(name) {
  if (!takeRec.active) return;
  const n = (await listTakes().catch(() => [])).length + 1;
  const take = takeRec.stop({ name: name || `Take ${n}`, bpm: seq.bpm, kit: KITS[state.kit].name });
  uiDirty.transport = true;
  if (take.dur < 0.2) { toast("Take too short"); return; }
  try { await saveTake(take); toast(`${take.name} saved`); }
  catch (e) { console.warn(e); takesMem.unshift(take); toast(`${take.name} kept until you close the app`); }
  renderTakes();
}

let bounceBars = 4;
$("#bounceMore").addEventListener("click", () => { bounceBars = bounceBars >= 16 ? 1 : bounceBars * 2; $("#bounceBars").textContent = bounceBars; });
$("#bounce").addEventListener("click", async () => {
  if (takeRec.active) return toast("A take is already recording");
  engine.resume();
  if (seq.playing) seq.stop();
  const pats = seq.chain ? seq.chainList().map((i) => "ABCD"[i]).join("") : "ABCD"[seq.cur];
  try { await takeRec.start(); } catch (e) { return toast("Can't record here"); }
  toast(`Bouncing ${bounceBars} bars`);
  seq.onBar = (bars) => {
    if (bars < bounceBars) return;
    seq.onBar = null; seq.stop(); uiDirty.transport = true;
    // let reverb and echoes ring out
    setTimeout(() => stopTake(`Bounce ${pats} ${bounceBars} bars`), 2500);
  };
  seq.start();
  uiDirty.transport = true;
});

$("#patMidi").addEventListener("click", () => {
  const which = seq.chain ? seq.chainList() : [seq.cur];
  const label = which.map((i) => "ABCD"[i]).join("");
  shareFile(patternMidi(seq, which, `Royal Akai ${label}`), `Royal Akai pattern ${label} ${seq.bpm}bpm.mid`).then(reportShare);
});

function reportShare(r) { if (r === "downloaded") toast("Saved to downloads"); }

let takesMem = [];
const mp3Cache = {};
let playing = null;
async function renderTakes() {
  const list = $("#takes");
  let takes = [];
  try { takes = await listTakes(); } catch (e) { console.warn(e); }
  takes = [...takesMem, ...takes];
  list.innerHTML = "";
  if (!takes.length) { list.appendChild(el("li", "empty", "No takes yet.")); return; }
  takes.forEach((t, k) => {
    const li = el("li");
    const d = new Date(t.created);
    const mins = Math.floor(t.dur / 60), secs = String(Math.round(t.dur % 60)).padStart(2, "0");
    const notes = t.events.filter((e) => e.k === "n").length;
    li.innerHTML = `<span class="no">${takes.length - k}</span>
      <div><p class="name">${esc(t.name)}</p><p class="meta">${mins}:${secs} · ${t.bpm} BPM · ${esc(t.kit || "")} · ${notes} hits<br>${fileStamp(d)}</p></div>
      <div class="acts"></div>`;
    const acts = li.querySelector(".acts");
    const btn = (label, fn) => { const b = el("button", null, label); b.type = "button"; b.addEventListener("click", () => fn(b)); acts.appendChild(b); return b; };
    const base = `Royal Akai ${t.name} ${fileStamp(d)}`;
    btn(playing?.id === t.id ? "Stop" : "Play", (b) => playTake(t, b));
    btn("WAV", () => shareFile(wavBlob(t), base + ".wav").then(reportShare));
    btn(mp3Cache[t.id] ? "Share MP3" : "MP3", async (b) => {
      if (mp3Cache[t.id]) return shareFile(mp3Cache[t.id], base + ".mp3").then(reportShare);
      b.textContent = "MP3 0%";
      try { mp3Cache[t.id] = await mp3Blob(t, (p) => (b.textContent = `MP3 ${Math.round(p * 100)}%`)); b.textContent = "Share MP3"; b.classList.add("on"); }
      catch (e) { console.warn(e); b.textContent = "MP3"; toast("MP3 failed"); }
    });
    btn("MIDI", () => shareFile(takeMidi(t), base + ".mid").then(reportShare));
    btn("Delete", async (b) => {
      if (b.textContent !== "Sure?") { b.textContent = "Sure?"; setTimeout(() => (b.textContent = "Delete"), 2500); return; }
      takesMem = takesMem.filter((x) => x !== t);
      await deleteTake(t.id).catch(() => {}); delete mp3Cache[t.id]; renderTakes();
    });
    list.appendChild(li);
  });
}

function playTake(t, b) {
  const c = engine.ctx;
  if (playing) { const was = playing.id; try { playing.src.stop(); } catch {} playing = null; renderTakes(); if (was === t.id) return; }
  const n = t.pcm.length / 2, buf = c.createBuffer(2, n, t.sr);
  const L = buf.getChannelData(0), R = buf.getChannelData(1);
  for (let i = 0; i < n; i++) { L[i] = sampleF(t.pcm, 2 * i); R[i] = sampleF(t.pcm, 2 * i + 1); }
  const src = c.createBufferSource(); src.buffer = buf; src.connect(c.destination); src.start();
  playing = { id: t.id, src };
  src.onended = () => { if (playing?.src === src) { playing = null; renderTakes(); } };
  b.textContent = "Stop";
}

// ---------- sessions ----------
function sessions() { try { return JSON.parse(localStorage.getItem(SESSIONS) || "[]"); } catch { return []; } }
function storeSessions(l) { localStorage.setItem(SESSIONS, JSON.stringify(l)); }

$("#sessSave").addEventListener("click", () => {
  const name = $("#sessName").value.trim() || `Session ${fileStamp()}`;
  const l = sessions().filter((s) => s.name !== name);
  l.unshift({ name, created: Date.now(), data: snapshot() });
  try { storeSessions(l); toast(`${name} saved`); $("#sessName").value = ""; } catch { toast("Phone storage is full"); }
  renderSessions();
});

async function loadSession(s) {
  if (seq.playing) seq.stop();
  applySnapshot(JSON.parse(JSON.stringify(s.data)));
  if (s.samples) {
    for (const [key, v] of Object.entries(s.samples)) {
      const bytes = (s64) => Uint8Array.from(atob(s64), (ch) => ch.charCodeAt(0)).buffer;
      let b;
      if (v.f32) { // version 2: float, every channel
        const chans = v.f32.map((s64) => new Float32Array(bytes(s64)));
        b = engine.ctx.createBuffer(chans.length, chans[0].length, v.sr);
        chans.forEach((c, i) => b.copyToChannel(c, i));
      } else {     // version 1: 16-bit mono
        const pcm = new Int16Array(bytes(v.b64));
        b = engine.ctx.createBuffer(1, pcm.length, v.sr);
        const d = b.getChannelData(0); for (let i = 0; i < pcm.length; i++) d[i] = pcm[i] / 32768;
      }
      userSamples[key] = { buf: b, name: v.name };
      await saveSample(key, b, v.name).catch(() => {});
    }
  }
  for (const k in engine.global) engine.set(k, engine.global[k]);
  engine.setBpm(seq.bpm);
  $$("#knobs select").forEach((s, i) => (s.value = state.knobs[i]));
  await selectKit(state.kit);
  Object.keys(uiDirty).forEach((k) => (uiDirty[k] = true));
  save();
  toast(`${s.name} loaded`);
}

function sessionFile(s) {
  // include the samples recorded into this session's kits, so the file is complete on another device
  const samples = {};
  for (const [key, u] of Object.entries(userSamples)) {
    const f32 = [];
    for (let c = 0; c < u.buf.numberOfChannels; c++) {
      const bytes = new Uint8Array(u.buf.getChannelData(c).slice().buffer);
      let bin = ""; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      f32.push(btoa(bin));
    }
    samples[key] = { name: u.name, sr: u.buf.sampleRate, f32 };
  }
  return new Blob([JSON.stringify({ app: "royal-akai", version: 2, name: s.name, created: s.created, data: s.data, samples })], { type: "application/json" });
}

function renderSessions() {
  const list = $("#sessions"), l = sessions();
  list.innerHTML = "";
  if (!l.length) { list.appendChild(el("li", "empty", "No saved sessions. The current one is always kept as you play.")); return; }
  l.forEach((s, k) => {
    const li = el("li");
    const kit = KITS[s.data.kit ?? 0]?.name || "";
    li.innerHTML = `<span class="no">${k + 1}</span><div><p class="name">${esc(s.name)}</p><p class="meta">${esc(kit)} · ${s.data.seq?.bpm || 90} BPM · ${fileStamp(new Date(s.created))}</p></div><div class="acts"></div>`;
    const acts = li.querySelector(".acts");
    const btn = (label, fn) => { const b = el("button", null, label); b.type = "button"; b.addEventListener("click", () => fn(b)); acts.appendChild(b); };
    btn("Open", () => loadSession(s));
    btn("Share", () => shareFile(sessionFile(s), `${s.name}.royalakai.json`).then(reportShare));
    btn("Delete", (b) => {
      if (b.textContent !== "Sure?") { b.textContent = "Sure?"; setTimeout(() => (b.textContent = "Delete"), 2500); return; }
      storeSessions(sessions().filter((x) => !(x.name === s.name && x.created === s.created))); renderSessions();
    });
    list.appendChild(li);
  });
}

$("#sessFile").addEventListener("change", async (e) => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  try {
    const o = JSON.parse(await f.text());
    if (o.app !== "royal-akai" || !o.data) throw new Error("not a session");
    const s = { name: o.name || f.name.replace(/\..*$/, ""), created: o.created || Date.now(), data: o.data, samples: o.samples };
    const l = sessions().filter((x) => x.name !== s.name); l.unshift({ name: s.name, created: s.created, data: s.data }); storeSessions(l);
    await loadSession(s); renderSessions();
  } catch (err) { console.warn(err); toast("Not a Royal Akai session"); }
});

// ---------- sequencer grid ----------
const cells = [];
function buildGrid() {
  const g = $("#grid");
  for (let t = 0; t < 8; t++) {
    const r = el("div", "grow");
    r.style.setProperty("--c", PAD_COLORS[t]);
    const tl = el("button", "tl", t + 1); tl.type = "button";
    let lastTap = 0;
    tl.addEventListener("click", () => {
      const now = performance.now();
      if (now - lastTap < 320) { seq.muted[t] = !seq.muted[t]; uiDirty.grid = true; }
      lastTap = now; state.sel = t; uiDirty.sel = true;
    });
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

let shownPat = -1;
function renderGrid() {
  const p = seq.pat;
  $$("#grid .grow").forEach((r, t) => { r.classList.toggle("sel", t === state.sel); r.classList.toggle("mute", seq.muted[t]); });
  for (let t = 0; t < 8; t++) for (let s = 0; s < 16; s++) {
    const v = p.vel[t][s], c = cells[t][s];
    c.classList.toggle("on", v > 0);
    if (v > 0) c.style.setProperty("--o", (0.45 + 0.55 * v).toFixed(2));
  }
  $$("#patterns button").forEach((b) => press(b, +b.dataset.p === seq.cur));
  press($("#quant"), seq.quant); press($("#chain"), seq.chain);
  shownPat = seq.cur;
  uiDirty.transport = true;
}

let phStep = -1;
function onStep(step) {
  if (phStep >= 0) for (let t = 0; t < 8; t++) cells[t][phStep].classList.remove("ph");
  phStep = step;
  if (step >= 0) for (let t = 0; t < 8; t++) cells[t][step].classList.add("ph");
  if (step === 0 && seq.cur !== shownPat) uiDirty.grid = true;
}

$("#patterns").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; seq.cur = +b.dataset.p; uiDirty.grid = true; save(); });
$("#quant").addEventListener("click", () => { seq.quant = !seq.quant; uiDirty.grid = true; save(); });
$("#chain").addEventListener("click", () => { seq.chain = !seq.chain; uiDirty.grid = true; save(); });
$("#copyPat").addEventListener("click", () => {
  const to = (seq.cur + 1) % 4;
  seq.patterns[to] = JSON.parse(JSON.stringify(seq.pat));
  seq.cur = to; uiDirty.grid = true; save(); toast(`Copied to ${"ABCD"[to]}`);
});
$("#clrRow").addEventListener("click", () => { seq.clear(state.sel); uiDirty.grid = true; save(); });
$("#clrAll").addEventListener("click", (e) => {
  const b = e.currentTarget;
  if (b.textContent !== "Sure?") { b.textContent = "Sure?"; setTimeout(() => (b.textContent = "Clear all"), 2500); return; }
  seq.clear(); b.textContent = "Clear all"; uiDirty.grid = true; save();
});

// ---------- tempo from free playing (same method as the Ableton plugin, see tempo.js) ----------
const tempo = { hits: [], live: false, smooth: null, lastLive: 0 };
function tempoHit() {
  const now = performance.now() / 1000;
  tempo.hits.push(now);
  while (tempo.hits.length && tempo.hits[0] < now - 20) tempo.hits.shift();
  if (!tempo.live || now - tempo.lastLive < 0.5) return;
  tempo.lastLive = now;
  const r = detectTempo(tempo.hits, now, TEMPO.liveWindow);
  if (!r || r.confidence < TEMPO.minConf) return;
  tempo.smooth = tempo.smooth == null ? r.bpm : tempo.smooth + TEMPO.smooth * (r.bpm - tempo.smooth);
  const b = Math.round(tempo.smooth);
  if (Math.abs(b - seq.bpm) >= 1) setBpm(b);
  $("#tempoInfo").textContent = `Live ${tempo.smooth.toFixed(1)}`;
}
$("#tempoSet").addEventListener("click", () => {
  const now = performance.now() / 1000, r = detectTempo(tempo.hits, now, TEMPO.setWindow);
  if (!r) { $("#tempoInfo").textContent = "Play at least 6 hits first"; return toast("Play freely for a few seconds, then press Set tempo"); }
  if (r.confidence < TEMPO.minConf) { $("#tempoInfo").textContent = `Not sure (~${r.bpm.toFixed(1)})`; return toast("Not sure yet: play a steadier groove"); }
  setBpm(r.rounded); tempo.smooth = r.bpm;
  $("#tempoInfo").textContent = `Set ${r.bpm.toFixed(1)}`; toast(`Tempo ${r.rounded} BPM`);
});
$("#tempoLive").addEventListener("click", (e) => {
  tempo.live = !tempo.live; tempo.smooth = tempo.live ? seq.bpm : null; press(e.currentTarget, tempo.live);
  $("#tempoInfo").textContent = tempo.live ? "Live: play freely" : "";
});
$("#tempoX2").addEventListener("click", () => { setBpm(seq.bpm * 2); if (tempo.smooth) tempo.smooth = seq.bpm; });
$("#tempoHalf").addEventListener("click", () => { setBpm(seq.bpm / 2); if (tempo.smooth) tempo.smooth = seq.bpm; });

// ---------- kits ----------
function buildKitList() {
  const list = $("#kitList");
  KITS.forEach((k, i) => {
    if (i === 0 || i === 12) list.appendChild(el("li", "group", i ? "Electronic and techno" : "Hip-hop"));
    const li = el("li", "kit");
    li.innerHTML = `<span class="no">${i + 1}</span><div><p class="name">${k.name}</p><p class="meta">${k.pads.map((p) => p.name).join(", ")}</p></div><div class="acts"><button type="button">Use</button></div>`;
    li.addEventListener("click", () => selectKit(i));
    list.appendChild(li);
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
  $("#kitName").textContent = KITS[i].name;
  $("#kitSelect").value = i;
  $$("#kitList li.kit").forEach((b, k) => b.classList.toggle("sel", k === i));
  const bufs = await getKit(i);
  if (req !== kitReq) return;
  applyKit(bufs);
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
// the kit name at the top opens a quick list of every kit
$("#kitSelect").innerHTML = KITS.map((k, i) => (i === 0 ? '<optgroup label="Hip-hop">' : i === 12 ? '</optgroup><optgroup label="Electronic and techno">' : "") + `<option value="${i}">${k.name}</option>`).join("") + "</optgroup>";
$("#kitSelect").addEventListener("change", (e) => selectKit(+e.target.value));

// ---------- tabs ----------
function showTab(name) {
  $$(".tabs .tab").forEach((b) => press(b, b.dataset.tab === name));
  $$(".panel").forEach((p) => p.classList.toggle("on", p.id === "tab-" + name));
  if (name === "sample") requestAnimationFrame(renderWave);
  if (name === "midi") uiDirty.midi = true;
  if (name === "save") { renderTakes(); renderSessions(); }
  if (name === "song") { renderSong(); start().then(songRestore); }
}
$(".tabs").addEventListener("click", (e) => { const b = e.target.closest(".tab"); if (b) showTab(b.dataset.tab); });

// ---------- sampler ----------
const smp = { buf: null, s: 0, e: 1, vs: 0, ve: 1, rec: null, name: "Sample" };
function renderWave() {
  drawWave($("#wave"), smp.buf, smp.s, smp.e, PAD_COLORS[state.sel], smp.vs, smp.ve);
  if (smp.buf) $("#trimInfo").textContent = `${fmtSec(smp.s * smp.buf.duration)} to ${fmtSec(smp.e * smp.buf.duration)}`;
  else $("#trimInfo").textContent = "";
  $("#zoomBtn").textContent = smp.vs > 0 || smp.ve < 1 ? "Full" : "Zoom";
  $("#waveEmpty").style.display = smp.buf ? "none" : "flex";
}

function buildAssign() {
  const a = $("#assign");
  for (let i = 0; i < 8; i++) {
    const b = el("button", null, i + 1); b.type = "button"; b.style.background = PAD_COLORS[i];
    b.addEventListener("click", () => assignSample(i));
    a.appendChild(b);
  }
}

function setSample(buf, name) {
  stopPreview();
  smp.pad = null; // a new sound isn't on a pad yet
  smp.buf = buf; smp.name = name; smp.vs = 0; smp.ve = 1;
  [smp.s, smp.e] = autoTrim(buf);
  // long recordings (voice memos, videos): open zoomed on the first sound so trimming is easy
  if (buf.duration > 8) { smp.e = Math.min(smp.e, smp.s + 4 / buf.duration); smp.vs = Math.max(0, smp.s - 1 / buf.duration); smp.ve = Math.min(1, smp.e + 2 / buf.duration); }
  $("#recInfo").textContent = `${fmtSec(buf.duration)} loaded`;
  renderWave();
}

// Undo: each entry is the pads' sounds from before one assignment (or one drop of several files)
const undoStack = [];
let undoBatch = null;
async function assignSample(i, { retrim = false, play = true } = {}) {
  if (!smp.buf) { $("#recInfo").textContent = "Nothing to assign"; return; }
  if ((smp.e - smp.s) * smp.buf.duration > 30) { $("#recInfo").textContent = "Trim to 30 s or less"; return; }
  const out = crop(engine.ctx, smp.buf, smp.s, smp.e);
  const kit = KITS[state.kit], key = `${kit.id}:${i}`, name = smp.name + " " + (i + 1);
  if (!retrim) {
    const entry = { i, key, kit: state.kit, prev: userSamples[key] || null };
    if (undoBatch) undoBatch.push(entry); else { undoStack.push([entry]); if (undoStack.length > 20) undoStack.shift(); }
  }
  smp.pad = i; // the trim view now edits this pad: moving S or E updates it
  userSamples[key] = { buf: out, name };
  engine.buffers[i] = out; engine.chokes[i] = null;
  engine.pad[i] = { pitch: 0.5, start: 0, decay: 1 };
  labelPads();
  if (play) hit(i, 0.9, "touch");
  $("#recInfo").textContent = retrim ? `Pad ${i + 1} trimmed` : `On pad ${i + 1}`;
  try { await saveSample(key, out, name); } catch (e) { console.warn(e); $("#recInfo").textContent = `Pad ${i + 1}, not saved`; }
}

$("#recBtn").addEventListener("click", async () => {
  const b = $("#recBtn");
  if (smp.rec) {
    clearTimeout(smp.recT);
    try { setSample(await smp.rec.stop(), "Rec"); }
    catch (e) { $("#recInfo").textContent = "Recording failed"; console.warn(e); }
    smp.rec = null; b.classList.remove("live"); b.textContent = "Record";
    return;
  }
  try {
    engine.resume();
    smp.rec = new Recorder(engine.ctx);
    await smp.rec.start();
    b.classList.add("live"); b.textContent = "Stop";
    smp.recT = setTimeout(() => smp.rec && b.click(), 30000);
  } catch (e) { console.warn(e); smp.rec?.release(); smp.rec = null; $("#recInfo").textContent = micError(e); }
});

async function loadFile(e) {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  return loadBlob(f);
}
// the sound of any audio or video file the browser can open
async function readSound(f) {
  engine.resume();
  const name = (f.name || "Sound").replace(/\.[^.]+$/, "").replace(/^(IMG|VID|RPReplay)_?/i, "").slice(0, 10) || "Sound";
  $("#recInfo").textContent = "Reading…";
  try { return { buf: await decode(engine.ctx, await f.arrayBuffer()), name }; }
  catch (err) { console.warn("decode failed, playing it instead", err); }
  // videos and some formats: play the file silently and capture its sound (up to a minute)
  try { return { buf: await extractByPlaying(engine.ctx, f, (p) => ($("#recInfo").textContent = `Extracting ${Math.round(p * 100)}%`)), name }; }
  catch (err) { console.warn(err); $("#recInfo").textContent = "Can't read that file"; return null; }
}
async function loadBlob(f) {
  const r = await readSound(f);
  if (r) setSample(r.buf, r.name);
}
// drop straight onto a pad: auto-trimmed (first sound, 4 s at most for long files), on the pad, played once.
// several files fill the pads in order from there. The trim view stays on the last one.
async function dropOnPads(files, first) {
  await start(); showTab("sample");
  undoBatch = [];
  let i = first, done = 0;
  for (const f of files) {
    if (i > 7) break;
    const r = await readSound(f);
    if (!r) continue;
    setSample(r.buf, r.name);
    await assignSample(i);
    i++; done++;
  }
  if (undoBatch.length) undoStack.push(undoBatch);
  undoBatch = null;
  if (done > 1) $("#recInfo").textContent = `Pads ${first + 1} to ${first + done}`;
}
$("#undoPad").addEventListener("click", async () => {
  const entry = undoStack.pop();
  if (!entry) { $("#recInfo").textContent = "Nothing to undo"; return; }
  let reload = false;
  for (const { i, key, prev } of [...entry].reverse()) {
    if (prev) { userSamples[key] = prev; await saveSample(key, prev.buf, prev.name).catch(() => {}); }
    else { delete userSamples[key]; await deleteSample(key).catch(() => {}); }
    reload = true;
    if (smp.pad === i) smp.pad = null;
  }
  if (reload) applyKit(await getKit(state.kit));
  $("#recInfo").textContent = entry.length > 1 ? `Pads ${entry[0].i + 1} to ${entry[entry.length - 1].i + 1} back` : `Pad ${entry[0].i + 1} back`;
});
$("#fileIn").addEventListener("change", loadFile);
$("#galleryIn").addEventListener("change", loadFile);

// Preview plays only the part between S and E, one at a time; tap again to stop
let prevSrc = null;
function stopPreview() {
  if (!prevSrc) return;
  try { prevSrc.onended = null; prevSrc.stop(); } catch {}
  prevSrc = null; $("#prevBtn").textContent = "Preview";
}
$("#prevBtn").addEventListener("click", () => {
  if (prevSrc) return stopPreview();
  if (!smp.buf) return; engine.resume();
  const c = engine.ctx, s = c.createBufferSource(); s.buffer = smp.buf; s.connect(engine.input);
  const from = smp.s * smp.buf.duration, len = Math.max(0.02, (smp.e - smp.s) * smp.buf.duration), t = c.currentTime + 0.01;
  s.start(t, from, len);
  s.stop(t + len); // some iPhones ignore the length given to start(): stop it ourselves
  s.onended = () => { if (prevSrc === s) { prevSrc = null; $("#prevBtn").textContent = "Preview"; } };
  prevSrc = s; $("#prevBtn").textContent = "Stop";
});
function fmtSec(x) { return x >= 60 ? `${Math.floor(x / 60)}:${String(Math.round(x % 60)).padStart(2, "0")}` : `${x.toFixed(1)} s`; }
$("#resetTrim").addEventListener("click", () => { if (smp.buf) { smp.s = 0; smp.e = 1; smp.vs = 0; smp.ve = 1; renderWave(); } });
$("#zoomBtn").addEventListener("click", () => {
  if (!smp.buf) return;
  if (smp.vs > 0 || smp.ve < 1) { smp.vs = 0; smp.ve = 1; }
  else { const pad = (smp.e - smp.s) * 0.25; smp.vs = Math.max(0, smp.s - pad); smp.ve = Math.min(1, smp.e + pad); }
  renderWave();
});
$("#trimBtn").addEventListener("click", () => { if (smp.buf) { [smp.s, smp.e] = autoTrim(smp.buf); renderWave(); if (smp.pad != null) assignSample(smp.pad, { retrim: true, play: false }); } });
$("#resetPad").addEventListener("click", async () => {
  const kit = KITS[state.kit], key = `${kit.id}:${state.sel}`;
  if (!userSamples[key]) { $("#recInfo").textContent = `Pad ${state.sel + 1} is the kit's own`; return; }
  delete userSamples[key]; await deleteSample(key);
  applyKit(await getKit(state.kit));
  $("#recInfo").textContent = `Pad ${state.sel + 1} reset`;
});

{
  // Touch or drag anywhere on the waveform: the nearer marker (start or end) follows the finger.
  const wrap = $(".wavewrap");
  let which = null;
  const at = (e) => { const r = wrap.getBoundingClientRect(); return Math.min(1, Math.max(0, smp.vs + ((e.clientX - r.left) / r.width) * (smp.ve - smp.vs))); };
  const move = (v) => {
    const minGap = 0.005;
    if (which === "s") smp.s = Math.min(v, smp.e - minGap); else smp.e = Math.max(v, smp.s + minGap);
    smp.s = Math.max(0, smp.s); smp.e = Math.min(1, smp.e);
    renderWave();
  };
  wrap.addEventListener("pointerdown", (e) => {
    if (!smp.buf) return;
    e.preventDefault(); wrap.setPointerCapture(e.pointerId);
    const v = at(e);
    which = Math.abs(v - smp.s) <= Math.abs(v - smp.e) ? "s" : "e";
    move(v);
  });
  wrap.addEventListener("pointermove", (e) => { if (which && wrap.hasPointerCapture(e.pointerId)) move(at(e)); });
  const end = () => { if (which && smp.pad != null) assignSample(smp.pad, { retrim: true, play: false }); which = null; };
  wrap.addEventListener("pointerup", end); wrap.addEventListener("pointercancel", end);
}

// ---------- Copy / paste a sound between browsers (Safari has Photos, MIDIWeb has MIDI) ----------
// text on the clipboard: ROYALAKAI2:rate:channels:name:16-bit interleaved (ROYALAKAI1 was mono, still pastes)
const CLIP = "ROYALAKAI";
function soundToText(buf, name) {
  const nch = Math.min(2, buf.numberOfChannels), ch = [...Array(nch)].map((_, c) => buf.getChannelData(c)), n = ch[0].length;
  const bytes = new Uint8Array(n * 2 * nch), dv = new DataView(bytes.buffer);
  for (let i = 0; i < n; i++) for (let c = 0; c < nch; c++) dv.setInt16((i * nch + c) * 2, Math.max(-1, Math.min(1, ch[c][i])) * 32767, true);
  let bin = ""; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return `ROYALAKAI2:${buf.sampleRate}:${nch}:${encodeURIComponent(name)}:${btoa(bin)}`;
}
function textToSound(t) {
  let m = /ROYALAKAI2:(\d+):(\d):([^:]*):([A-Za-z0-9+/=\s]+)/.exec(t || ""), sr, nch, name, b64;
  if (m) [, sr, nch, name, b64] = m;
  else { m = /ROYALAKAI1:(\d+):([^:]*):([A-Za-z0-9+/=\s]+)/.exec(t || ""); if (!m) return null; [, sr, name, b64] = m; nch = 1; }
  nch = +nch;
  const bin = atob(b64.replace(/\s+/g, "")), n = Math.floor(bin.length / 2 / nch);
  const buf = engine.ctx.createBuffer(nch, Math.max(1, n), +sr);
  for (let c = 0; c < nch; c++) {
    const o = buf.getChannelData(c);
    for (let i = 0; i < n; i++) { const k = (i * nch + c) * 2; let v = bin.charCodeAt(k) | (bin.charCodeAt(k + 1) << 8); if (v > 32767) v -= 65536; o[i] = v / 32768; }
  }
  return { buf, name: decodeURIComponent(name) || "Paste" };
}
function usePasted(t) {
  const s = textToSound(t);
  if (!s) { $("#recInfo").textContent = "No sound on the clipboard"; return false; }
  setSample(s.buf, s.name); smp.s = 0; smp.e = 1; smp.vs = 0; smp.ve = 1; renderWave();
  $("#recInfo").textContent = `${fmtSec(s.buf.duration)} pasted, put it on a pad`;
  return true;
}
$("#copySnd").addEventListener("click", () => {
  if (!smp.buf) { $("#recInfo").textContent = "Nothing to copy"; return; }
  if ((smp.e - smp.s) * smp.buf.duration > 30) { $("#recInfo").textContent = "Trim to 30 s or less"; return; }
  const text = soundToText(crop(engine.ctx, smp.buf, smp.s, smp.e), smp.name || "Sound");
  const done = () => ($("#recInfo").textContent = "Copied, now Paste in the other app");
  const fallback = () => {
    const ta = document.createElement("textarea"); ta.value = text; ta.style.cssText = "position:fixed;top:0;left:0;opacity:0;font-size:16px";
    document.body.appendChild(ta); ta.focus(); ta.setSelectionRange(0, text.length);
    let ok = false; try { ok = document.execCommand("copy"); } catch {}
    ta.remove();
    ok ? done() : ($("#recInfo").textContent = "Copy failed");
  };
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done, fallback); else fallback();
});
const pasteBox = (show) => { $("#pasteBox").hidden = !show; $("#pasteArea").textContent = ""; if (show) $("#pasteArea").focus(); else $("#pasteArea").blur(); };
const isMedia = (t) => /^(audio|video)\//.test(t) || /quicktime|mpeg|mp4|m4a|wav|aiff/.test(t);
// a video or sound copied in Photos, Files or Voice Memos arrives as a file
async function pasteFile(f) {
  pasteBox(false);
  if (!f.name || f.name === "blob") f = new File([f], "Paste", { type: f.type });
  await loadBlob(f);
}
$("#pasteSnd").addEventListener("click", async () => {
  engine.resume();
  try {
    if (navigator.clipboard?.read) {
      for (const item of await navigator.clipboard.read()) {
        const t = item.types.find(isMedia);
        if (t) return pasteFile(await item.getType(t));
        if (item.types.includes("text/plain")) {
          const s = await (await item.getType("text/plain")).text();
          if (s.includes(CLIP)) return void usePasted(s);
        }
      }
    } else if (navigator.clipboard?.readText) {
      if ((await navigator.clipboard.readText()).includes(CLIP)) return void usePasted(await navigator.clipboard.readText());
    }
  } catch (e) { console.warn(e); }
  // the browser won't hand the clipboard over by button: paste by hand into the box
  pasteBox(true); $("#recInfo").textContent = "Touch and hold the line, tap Paste";
});
$("#pasteArea").addEventListener("paste", (e) => {
  e.preventDefault();
  const dt = e.clipboardData; if (!dt) return;
  let f = [...(dt.files || [])].find((x) => isMedia(x.type) || !x.type.startsWith("image/"));
  if (!f) for (const it of dt.items || []) if (it.kind === "file" && isMedia(it.type)) { f = it.getAsFile(); if (f) break; }
  if (f) return void pasteFile(f);
  const t = dt.getData("text/plain");
  if (t && t.includes(CLIP)) { usePasted(t); pasteBox(false); return; }
  const img = [...(dt.files || [])].length;
  $("#recInfo").textContent = img ? "That's a photo, copy a video" : "No video or sound on the clipboard";
  pasteBox(false);
});
$("#pasteArea").addEventListener("input", (e) => { const t = e.target.textContent; e.target.textContent = ""; if (t.includes(CLIP)) { usePasted(t); pasteBox(false); } });
$("#pasteCancel").addEventListener("click", () => pasteBox(false));

// ---------- song mode ----------
const song = new Song(engine);
const songUI = { rec: false, follow: false, lat: 0, restored: null, fx: "song", knobs: localStorage.getItem("royalakai.songknobs") === "1" };
const fmtT = (x) => `${Math.floor(x / 60)}:${String(Math.floor(x % 60)).padStart(2, "0")}`;
const TRACK_COLORS = PAD_COLORS;

function songRestore() {
  songUI.restored ||= song.restore().then(() => { song.setBpm(seq.bpm); renderSongAll(); }).catch((e) => console.warn(e));
  return songUI.restored;
}

function renderSong() {
  const has = !!song.buf;
  $("#songEmpty").style.display = has || song.tracks.length || song.playing ? "none" : "flex";
  $("#songInfo").textContent = has ? `${song.name} · ${fmtT(song.duration)}` : "No song, empty timeline";
  $("#songPlay").textContent = song.playing ? "Stop" : "Play";
  $("#songRec").textContent = songUI.rec ? "Stop recording" : "Record track";
  $("#songRec").classList.toggle("live", songUI.rec);
  press($("#songFollow"), songUI.follow);
  drawSong();
}

function renderSongAll() { renderProjects(); renderSong(); renderTracks(); renderFx(); }

async function renderProjects() {
  const all = await song.list();
  const sel = $("#projSel"); sel.innerHTML = "";
  for (const p of all) { const o = document.createElement("option"); o.value = p.id; o.textContent = p.name; o.selected = p.id === song.project?.id; sel.appendChild(o); }
  if (document.activeElement !== $("#projName")) $("#projName").value = song.project?.name || "";
}

function renderFxDials() {
  const fx = fxShown();
  for (const d of $$(".fxrow .dial")) { const n = d.dataset.fx, v = fx[n]; d.querySelector("b").textContent = n === "filter" ? filterLabel(v) : Math.round((n === "vol" ? v / 0.8 : v) * 100) + "%"; }
}
function fxShown() { return songUI.pass?.live || song.fxNow(songUI.fx); }
function renderFx() {
  if (songUI.fx !== "song" && !song.tracks.find((t) => t.id === songUI.fx)) songUI.fx = "song";
  const fx = fxShown();
  const k = song.tracks.findIndex((t) => t.id === songUI.fx);
  $("#fxTarget").textContent = k < 0 ? "the song" : song.tracks[k].name.toLowerCase();
  for (const d of $$(".fxrow .dial")) {
    const n = d.dataset.fx, v = fx[n];
    d.querySelector("b").textContent = n === "filter" ? filterLabel(v) : Math.round((n === "vol" ? v / 0.8 : v) * 100) + "%";
  }
  const t = $("#fxTargets"); t.innerHTML = "";
  const add = (key, label, color) => {
    const b = el("button", null, label); b.type = "button"; if (color) b.style.color = color;
    press(b, songUI.fx === key); b.addEventListener("click", () => { songUI.fx = key; renderFx(); renderTracks(); });
    t.appendChild(b);
  };
  add("song", "Song");
  song.tracks.forEach((tr, i) => add(tr.id, String(i + 1), TRACK_COLORS[i % 8]));
  press($("#fxKnobs"), songUI.knobs);
  const P = songUI.pass;
  $("#movesRec").textContent = P ? "Stop moves" : "Record moves";
  $("#movesRec").classList.toggle("live", !!P);
  $("#movesInfo").textContent = P ? "Turn the dials or knobs" : hasMoves(song.movesOf(songUI.fx)) ? "Has moves" : "";
  $("#loopRec").classList.toggle("live", !!seq.rec && songUI.follow && song.playing);
}

function drawSong() {
  const c = $("#songWave"); if (!c.clientWidth) return;
  const dpr = window.devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight;
  if (c.width !== w * dpr) { c.width = w * dpr; c.height = h * dpr; }
  const g = c.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
  const dur = song.duration; if (!dur) return;
  const lanes = song.tracks.length, laneH = lanes ? Math.min(8, 40 / lanes) : 0, waveH = h - lanes * (laneH + 2) - 4;
  const pk = song.peaksFor(Math.floor(w)) || [];
  g.fillStyle = "#5a5a5a";
  for (let x = 0; x < pk.length; x++) { const a = pk[x] * waveH * 0.48; g.fillRect(x, waveH / 2 - a, 1, Math.max(1, a * 2)); }
  song.tracks.forEach((tr, k) => {
    const y = waveH + 4 + k * (laneH + 2), x0 = (tr.offset / dur) * w, x1 = ((tr.offset + tr.pcm.length / 2 / tr.sr) / dur) * w;
    g.globalAlpha = tr.muted ? 0.25 : 1; g.fillStyle = TRACK_COLORS[k % 8]; g.fillRect(x0, y, Math.max(2, x1 - x0), laneH);
  });
  g.globalAlpha = 1;
  if (songUI.rec && song.playing && takeRec.t0 != null) {
    const a = Math.max(0, song.timeAt(takeRec.t0)), b = song.position;
    g.fillStyle = "rgba(255,59,48,0.35)"; g.fillRect((a / dur) * w, 0, ((b - a) / dur) * w, h);
  }
  const x = (song.position / dur) * w;
  g.fillStyle = songUI.rec ? "#ff3b30" : "#fff"; g.fillRect(Math.round(x), 0, 1.5, h);
}

const stemCache = {};
function renderTracks() {
  const list = $("#tracks"); list.innerHTML = "";
  if (!song.tracks.length) { list.appendChild(el("li", "empty", "No tracks yet. Press Record track and play the pads.")); return; }
  const base = (song.name || "Song").slice(0, 40);
  song.tracks.forEach((tr, k) => {
    const li = el("li", songUI.fx === tr.id ? "sel" : null);
    const end = tr.offset + tr.pcm.length / 2 / tr.sr, hits = `${tr.events.filter((e) => e.k === "n").length} hits${hasMoves(tr.moves) ? " · effect moves" : ""}`;
    li.innerHTML = `<span class="no" style="color:${TRACK_COLORS[k % 8]}">${k + 1}</span>
      <div><p class="name">${esc(tr.name)}</p><p class="meta">${fmtT(Math.max(0, tr.offset))} to ${fmtT(end)} · ${esc(tr.kit || "")} · ${hits}</p></div>
      <div class="acts"></div>`;
    const acts = li.querySelector(".acts");
    li.querySelector(".name").addEventListener("click", () => { songUI.fx = songUI.fx === tr.id ? "song" : tr.id; renderFx(); renderTracks(); });
    const btn = (label, fn) => { const b = el("button", null, label); b.type = "button"; b.addEventListener("click", () => fn(b)); acts.appendChild(b); return b; };
    btn(tr.muted ? "Unmute" : "Mute", async () => {
      tr.muted = !tr.muted; await song.updateTrack(tr);
      if (song.playing) song.play(song.position);
      renderTracks(); drawSong();
    });
    btn(stemCache[tr.id] ? "Share WAV" : "WAV", async (b) => {
      const fname = `${base} ${tr.name}.wav`;
      if (stemCache[tr.id]) { const blob = stemCache[tr.id]; delete stemCache[tr.id]; b.textContent = "WAV"; return shareFile(blob, fname).then(reportShare); }
      b.textContent = "WAV…";
      try {
        stemCache[tr.id] = wavBlob(await song.stem(tr));
        b.textContent = "Share WAV";
        // phones only open the share sheet straight from a tap: second tap shares
        if (!navigator.canShare) { const blob = stemCache[tr.id]; delete stemCache[tr.id]; b.textContent = "WAV"; shareFile(blob, fname).then(reportShare); }
      } catch (e) { console.warn(e); b.textContent = "WAV"; toast("WAV failed"); }
    });
    btn("MIDI", () => {
      const off = tr.offset;
      const notes = tr.events.filter((e) => e.k === "n").map((e) => ({ ...e, t: Math.max(0, off + e.t) }));
      const ccs = tr.events.filter((e) => e.k === "c").map((e) => ({ ...e, t: Math.max(0, off + e.t) }));
      shareFile(midiBlob({ bpm: seq.bpm, notes, ccs, name: tr.name }), `${base} ${tr.name} ${seq.bpm}bpm.mid`).then(reportShare);
    });
    btn("Delete", async (b) => {
      if (b.textContent !== "Sure?") { b.textContent = "Sure?"; setTimeout(() => (b.textContent = "Delete"), 2500); return; }
      await song.deleteTrack(tr); if (song.playing) song.play(song.position); renderTracks(); renderFx(); drawSong();
    });
    list.appendChild(li);
  });
}

async function loadSong(f) {
  await start(); engine.resume(); await songRestore();
  if (songUI.rec) await stopTrack();
  if (seq.playing && songUI.follow) seq.stop();
  $("#songInfo").textContent = "Reading…";
  try {
    await song.load(f, (p) => ($("#songInfo").textContent = `Extracting ${Math.round(p * 100)}%`));
    renderSong(); toast(`${song.name} loaded`);
  } catch (e) { console.warn(e); $("#songInfo").textContent = "Can't read that file"; }
}

function songPlay(from) {
  if (songUI.pass) endPass();
  song.setBpm(seq.bpm);
  song.play(from);
  if (songUI.follow) {
    // start the sequence on the next step of a grid counted from 0:00 of the song
    if (seq.playing) seq.stop();
    const sd = seq.stepDur, k = Math.ceil(Math.max(0, from) / sd - 1e-6);
    seq.start(song.t0 + k * sd, k);
  }
  uiDirty.transport = true; uiDirty.grid = true;
  renderSong();
}
function songStop() {
  if (songUI.pass) endPass();
  song.stop();
  if (songUI.follow && seq.playing) seq.stop();
  uiDirty.transport = true; uiDirty.grid = true;
  renderSong();
}
song.onEnd = () => { if (songUI.pass) endPass(song.duration); if (songUI.rec) stopTrack(); seq.rec = false; if (songUI.follow && seq.playing) seq.stop(); uiDirty.transport = true; renderSong(); };

async function startTrack() {
  if (songUI.pass) endPass();
  if (takeRec.active) return toast("A take is recording");
  try { await takeRec.start(); } catch (e) { console.warn(e); return toast("Can't record here"); }
  songUI.rec = true; songUI.seqRan = seq.playing || songUI.follow;
  if (!song.playing) songPlay(song.pos);
  renderSong();
}
async function stopTrack() {
  if (!songUI.rec) return;
  songUI.rec = false;
  const t0 = takeRec.t0 ?? takeRec.startedAt;
  const n = song.tracks.length + 1;
  const take = takeRec.stop({ name: `Track ${n}`, bpm: seq.bpm, kit: KITS[state.kit].name });
  // live playing is heard late by the output latency: pull the track back by that much.
  // a sequence locked to the song is already on time, so it isn't moved.
  const lat = songUI.seqRan ? 0 : (engine.ctx.outputLatency || 0) + (engine.ctx.baseLatency || 0);
  uiDirty.transport = true;
  if (take.dur < 0.3 || !take.events.length) { renderSong(); return toast("Nothing played, no track"); }
  const tr = { id: take.id, created: take.created, name: take.name, kit: take.kit, bpm: take.bpm, sr: take.sr, pcm: take.pcm, events: take.events, offset: song.timeAt(t0) - lat, lat, muted: false };
  const kept = await song.addTrack(tr);
  toast(kept ? `${tr.name} saved` : `${tr.name} kept until you close the app`);
  renderTracks(); renderSong(); renderFx();
}

$("#songIn").addEventListener("change", (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) loadSong(f); });
$("#songPlay").addEventListener("click", async () => {
  await start(); engine.resume(); await songRestore();
  if (song.playing) { if (songUI.rec) await stopTrack(); songStop(); } else songPlay(song.pos);
});
$("#songRec").addEventListener("click", async () => {
  await start(); engine.resume(); await songRestore();
  songUI.rec ? stopTrack() : startTrack();
});
$("#songBack").addEventListener("click", () => { if (songUI.rec) return; if (song.playing) songPlay(0); else { song.pos = 0; renderSong(); } $("#songPos").textContent = `${fmtT(song.position)} / ${fmtT(song.duration)}`; });
$("#songFollow").addEventListener("click", () => {
  songUI.follow = !songUI.follow;
  if (song.playing && !songUI.rec) { if (songUI.follow) songPlay(song.position); else if (seq.playing) seq.stop(); }
  uiDirty.transport = true; renderSong();
});
// ---------- song projects ----------
async function leaveSong() { if (songUI.rec) await stopTrack(); songStop(); songUI.fx = "song"; }
$("#projName").addEventListener("change", async (e) => { await song.rename(e.target.value.trim() || "Untitled"); renderProjects(); });
$("#projName").addEventListener("keydown", (e) => { if (e.key === "Enter") e.target.blur(); });
$("#projSel").addEventListener("change", async (e) => { await leaveSong(); await song.open(e.target.value); song.setBpm(seq.bpm); renderSongAll(); });
$("#projNew").addEventListener("click", async () => {
  await start(); await songRestore(); await leaveSong();
  const n = (await song.list()).length + 1;
  await song.create(`Song ${n}`); song.setBpm(seq.bpm); renderSongAll();
  const f = $("#projName"); f.focus(); f.select();
});
$("#projDel").addEventListener("click", async (e) => {
  const b = e.currentTarget;
  if (b.textContent !== "Sure?") { b.textContent = "Sure?"; setTimeout(() => (b.textContent = "Delete"), 2500); return; }
  b.textContent = "Delete";
  await leaveSong(); await song.deleteProject(); song.setBpm(seq.bpm); renderSongAll(); toast("Song deleted");
});

// ---------- live effects on the song and tracks ----------
for (const d of $$(".fxrow .dial")) {
  const n = d.dataset.fx;
  dragDial(d, () => fxShown()[n], (v) => fxMove(n, v), 0.005);
}
$("#fxKnobs").addEventListener("click", () => { songUI.knobs = !songUI.knobs; localStorage.setItem("royalakai.songknobs", songUI.knobs ? "1" : "0"); renderFx(); });
$("#fxReset").addEventListener("click", () => { if (songUI.pass) return; for (const k of FX_KEYS) song.setFx(songUI.fx, k, FX_DEFAULT[k]); song.reschedule(songUI.fx); renderFx(); });

// ---------- recording effect moves after playing ----------
function fxMove(n, v) {
  v = Math.min(1, Math.max(0, v));
  const P = songUI.pass;
  if (P && song.playing && P.key === songUI.fx) {
    const g = GROUP[n];
    if (!P.groups.has(g)) { P.groups.add(g); song.reschedule(P.key, P.groups); }
    P.live[n] = v;
    song.chain(P.key).set(P.live, song.bpm, engine.ctx.currentTime, new Set([g]));
    const pts = (P.touched[n] ||= []), t = song.position, last = pts[pts.length - 1];
    if (!last || Math.abs(last[1] - v) > 0.002 || t - last[0] > 0.05) pts.push([t, v]);
  } else {
    song.setFx(songUI.fx, n, v);
    if (song.playing) song.reschedule(songUI.fx);
  }
  renderFx();
}
function startPass() {
  if (songUI.rec) return toast("Stop recording the track first");
  if (!song.playing) songPlay(song.pos);
  songUI.pass = { key: songUI.fx, touched: {}, groups: new Set(), live: { ...song.fxNow(songUI.fx) } };
  renderFx();
}
// keep what was played by hand between the first move and the end of the pass
function endPass(stopT) {
  const P = songUI.pass; if (!P) return;
  songUI.pass = null;
  const end = stopT ?? song.position, fx = song.fxOf(P.key);
  const m = JSON.parse(JSON.stringify(song.movesOf(P.key) || {}));
  let n = 0;
  for (const [name, pts] of Object.entries(P.touched)) {
    if (!pts.length) continue;
    const a = pts[0][0], b = Math.max(end, pts[pts.length - 1][0]);
    const old = m[name] || [], after = fxAt(fx, m, b + 0.0005)[name];
    m[name] = [...old.filter((q) => q[0] < a), ...pts, [b + 0.001, after], ...old.filter((q) => q[0] > b + 0.001)];
    n++;
  }
  if (n) { song.setMoves(P.key, m); toast("Moves saved"); }
  song.reschedule(P.key);
  renderFx(); renderTracks();
}
$("#movesRec").addEventListener("click", async () => { await start(); engine.resume(); await songRestore(); songUI.pass ? endPass() : startPass(); });
$("#movesClear").addEventListener("click", (e) => {
  const b = e.currentTarget;
  if (!hasMoves(song.movesOf(songUI.fx))) return;
  if (b.textContent !== "Sure?") { b.textContent = "Sure?"; setTimeout(() => (b.textContent = "Clear moves"), 2500); return; }
  b.textContent = "Clear moves";
  song.setMoves(songUI.fx, null); song.reschedule(songUI.fx); renderFx(); renderTracks();
});

// ---------- looper: the sequence over the song, adding what you play each time round ----------
$("#loopRec").addEventListener("click", async () => {
  await start(); engine.resume(); await songRestore();
  if (seq.rec && songUI.follow && song.playing) { seq.rec = false; uiDirty.transport = true; renderFx(); return toast("Loop playing. Record track to keep it"); }
  songUI.follow = true; seq.rec = true;
  if (!song.playing || !seq.playing) songPlay(song.position);
  uiDirty.transport = true; renderSong(); renderFx();
});
$("#loopClear").addEventListener("click", () => { seq.clear(); uiDirty.grid = true; save(); toast("Loop cleared"); });
{
  // touch or drag on the song to move the play position
  const wrap = $(".songwrap");
  const at = (e) => { const r = wrap.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * song.duration; };
  let down = false;
  wrap.addEventListener("pointerdown", (e) => { if (!song.project || songUI.rec) return; e.preventDefault(); down = true; wrap.setPointerCapture(e.pointerId); song.pos = at(e); drawSong(); });
  wrap.addEventListener("pointermove", (e) => { if (down && !song.playing) { song.pos = at(e); drawSong(); } });
  const up = (e) => {
    if (!down) return; down = false;
    const t = at(e);
    if (song.playing) songPlay(t); else { song.pos = t; renderSong(); }
    $("#songPos").textContent = `${fmtT(song.position)} / ${fmtT(song.duration)}`;
  };
  wrap.addEventListener("pointerup", up); wrap.addEventListener("pointercancel", () => (down = false));
}
const mixCache = {};
async function mixFile(kind, b) {
  if (!song.buf && !song.tracks.length) return toast("Nothing to mix yet");
  const name = `${(song.name || "Song").slice(0, 40)} mix`;
  if (mixCache[kind]) { const blob = mixCache[kind]; delete mixCache[kind]; b.textContent = kind === "mp3" ? "Mix MP3" : "Mix WAV"; return shareFile(blob, `${name}.${kind}`).then(reportShare); }
  b.textContent = "Mixing…";
  try {
    const m = await song.mix();
    if (kind === "wav") { mixCache.wav = wavBlob(m); }
    else mixCache.mp3 = await mp3Blob(m, (p) => (b.textContent = `MP3 ${Math.round(p * 100)}%`));
    // phones only open the share sheet straight from a tap: second tap shares
    b.textContent = `Share ${kind.toUpperCase()}`;
    if (!navigator.canShare) mixFile(kind, b);
  } catch (e) { console.warn(e); b.textContent = kind === "mp3" ? "Mix MP3" : "Mix WAV"; toast("Mix failed"); }
}
$("#mixWav").addEventListener("click", (e) => mixFile("wav", e.currentTarget));
$("#mixMp3").addEventListener("click", (e) => mixFile("mp3", e.currentTarget));
function songFrame() {
  if ($("#tab-song").classList.contains("on") && (song.playing || songUI.rec)) {
    drawSong();
    if (songUI.pass || hasMoves(song.movesOf(songUI.fx))) renderFxDials();
    $("#songPos").textContent = `${fmtT(song.position)} / ${fmtT(song.duration)}`;
  }
  requestAnimationFrame(songFrame);
}
requestAnimationFrame(songFrame);

// ---------- drag and drop (computer) ----------
{
  let depth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
  document.addEventListener("dragenter", (e) => { if (!hasFiles(e)) return; e.preventDefault(); depth++; document.body.classList.add("dropping"); });
  document.addEventListener("dragleave", () => { if (--depth <= 0) { depth = 0; document.body.classList.remove("dropping"); mark(null); } });
  const mark = (pad) => padEls.forEach((p) => p.classList.toggle("dropto", p === pad));
  document.addEventListener("dragover", (e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; mark(e.target.closest?.(".pad")); } });
  document.addEventListener("drop", async (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); depth = 0; document.body.classList.remove("dropping"); mark(null);
    const files = [...e.dataTransfer.files], f = files[0]; if (!f) return;
    await start();
    if (/\.json$/i.test(f.name)) { $("#sessFile").files = e.dataTransfer.files; $("#sessFile").dispatchEvent(new Event("change")); return; }
    const pad = e.target.closest?.(".pad");
    if (!pad && $("#tab-song").classList.contains("on")) return loadSong(f);
    dropOnPads(files.filter((x) => !/\.json$/i.test(x.name)), pad ? +pad.dataset.pad : state.sel);
  });
}

// ---------- MIDI ----------
const midiLog = [];
const midi = new Midi({
  pad: (i, vel) => hit(i, vel, "midi"),
  knob: (i, v) => turnKnob(i, v),
  program: (n) => selectKit(n % KITS.length),
  activity: (m) => {
    let line;
    if (m.type === "note") line = `Pad ${m.pad + 1} · note ${m.num} · velocity ${m.val}`;
    else if (m.type === "cc" && m.pad != null) line = `Pad ${m.pad + 1} · CC ${m.num} · ${m.val}`;
    else if (m.type === "cc") line = `Knob ${m.knob + 1} (${PARAMS[state.knobs[m.knob]]?.label || "?"}) · CC ${m.num} · ${m.val}`;
    else if (m.type === "pc") line = `Program ${m.num} → ${KITS[m.num % KITS.length].name}`;
    else line = `Message ${m.raw.map((x) => x.toString(16).padStart(2, "0")).join(" ")}`;
    midiLog.unshift(line + ` · ch ${m.ch}`); midiLog.length = Math.min(midiLog.length, 8);
    uiDirty.midi = true; uiDirty.led = true;
  },
  devices: () => { uiDirty.midi = true; uiDirty.led = true; },
  learn: (L) => {
    $("#learnBox").hidden = !L;
    if (L) $("#learnText").textContent = L.kind === "pads" ? `Hit pad ${L.index + 1} on the LPD8` : `Turn knob ${L.index + 1} on the LPD8`;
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
  const names = midi.inputs().map((i) => i.name);
  const dev = esc(names.find((n) => /lpd/i.test(n || "")) || names[0] || "Device");
  const msgs = {
    unsupported: `No MIDI in this browser. Safari on iPhone can't receive MIDI from a website, so the LPD8 can't reach this page here. The screen pads work.<ul><li>For the LPD8, open this page in <a href="${HELP_URL}" target="_blank" rel="noopener">MIDIWeb Browser</a> (free) and use its "Open Site as App".</li><li>On a Mac, use Chrome or Edge.</li></ul>`,
    denied: `MIDI access was refused. Allow MIDI for this site in the browser's settings, then reload.`,
    idle: `Starting MIDI…`,
    none: `No MIDI device found.<ul><li>Plug the LPD8 into the iPhone's USB-C port.</li><li>Its pads light up when it has power.</li><li>Unplug it and plug it back in. This screen updates by itself.</li></ul>`,
    off: `A device is there but disconnected. Tap Connect below.`,
    waiting: `${dev} connected. Hit a pad or turn a knob.`,
    silent: `Connected, but nothing is coming in.<ul><li>Press the LPD8's PAD button (not PROG CHNG or CC) so the pads send notes.</li><li>Press PROG SELECT, then pad 1, to load program 1.</li><li>Try another cable; some charging cables carry no data.</li><li>Unplug, wait three seconds, plug back in.</li></ul>`,
    ok: `${dev} connected.`,
    active: `${dev} connected, receiving.`,
  };
  $("#midiStatus").innerHTML = msgs[h] || "";
  const dv = $("#devices"); dv.innerHTML = "";
  midi.inputs().forEach((inp, k) => {
    const on = midi.isOn(inp);
    const li = el("li", on ? "sel" : "", `<span class="no">${k + 1}</span><div><p class="name">${esc(inp.name || "MIDI input")}</p><p class="meta">${on ? "Connected" : "Disconnected"}</p></div><div class="acts"></div>`);
    const b = el("button", null, on ? "Disconnect" : "Connect"); b.type = "button";
    b.addEventListener("click", () => midi.toggle(inp));
    li.querySelector(".acts").appendChild(b); dv.appendChild(li);
  });
  const m = midi.describe();
  $("#mapView").innerHTML = `<b>PAD</b>${m.pads.map((x) => `<span>${x}</span>`).join("")}<b>KNOB</b>${m.knobs.map((x) => `<span>${x}</span>`).join("")}`;
  $("#monitor").innerHTML = midiLog.map((l) => `<div>${esc(l)}</div>`).join("") || `<div>MIDI activity shows here.</div>`;
}

// ---------- render loop ----------
const uiDirty = { knobs: true, transport: true, grid: true, midi: true, led: true, sel: true };
let lastHealth = "";
function frame() {
  seq.poll();
  if (uiDirty.knobs) { renderKnobs(); uiDirty.knobs = false; }
  if (uiDirty.sel) {
    padEls.forEach((p, i) => p.classList.toggle("sel", i === state.sel));
    $("#selPadNum").textContent = state.sel + 1;
    $$("#knobMode button").forEach((b) => press(b, b.dataset.mode === state.knobMode));
    uiDirty.grid = true; uiDirty.sel = false;
    if ($("#tab-sample").classList.contains("on")) renderWave();
  }
  if (uiDirty.grid) { renderGrid(); uiDirty.grid = false; }
  if (uiDirty.transport) { renderTransport(); uiDirty.transport = false; }
  const h = midi.health();
  if (h !== lastHealth) { uiDirty.led = true; uiDirty.midi = true; lastHealth = h; }
  if (uiDirty.led) { $("#led").dataset.h = h; uiDirty.led = false; }
  if (uiDirty.midi && $("#tab-midi").classList.contains("on")) { renderMidi(); uiDirty.midi = false; }
  if (smp.rec) $("#recInfo").textContent = `Recording ${((performance.now() - smp.rec.startedAt) / 1000).toFixed(1)} s ${"|".repeat(Math.round(smp.rec.level() * 12))}`;
  const ts = takeRec.seconds;
  $("#takeTime").textContent = takeRec.active ? `${Math.floor(ts / 60)}:${String(Math.floor(ts % 60)).padStart(2, "0")}` : "Take";
  requestAnimationFrame(frame);
}
setInterval(() => { if (midi.health() !== $("#led").dataset.h) uiDirty.led = true; }, 300);

// computer keyboard, handy on a Mac
const KEYS = { z: 0, x: 1, c: 2, v: 3, a: 4, s: 5, d: 6, f: 7 };
window.addEventListener("keydown", (e) => {
  if (e.repeat || /SELECT|INPUT|TEXTAREA/.test(e.target.tagName) || e.target.isContentEditable) return;
  if (e.key in KEYS) hit(KEYS[e.key], 0.85, "touch");
  if (e.key === " ") { e.preventDefault(); $("#play").click(); }
});

document.addEventListener("pointerdown", () => engine.resume(), { capture: true });

// No zooming and no page scrolling: it's an instrument. Pinch (Safari's gesture events),
// double-tap (touch-action in the CSS), ctrl+wheel on a Mac, and the page bounce are all off.
for (const ev of ["gesturestart", "gesturechange", "gestureend"]) document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
document.addEventListener("dblclick", (e) => e.preventDefault(), { passive: false });
document.addEventListener("wheel", (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
document.addEventListener("touchmove", (e) => {
  if (e.touches.length > 1) return e.preventDefault();
  // let a panel or the tab row scroll when it really overflows; nothing else moves
  for (let n = e.target; n && n !== document.body; n = n.parentElement) {
    if ((n.classList?.contains("panel") && n.scrollHeight > n.clientHeight + 1) || (n.classList?.contains("tabs") && n.scrollWidth > n.clientWidth + 1)) return;
  }
  e.preventDefault();
}, { passive: false });
document.addEventListener("visibilitychange", () => { if (!document.hidden) engine.resume(); else save(); });

// Some full-screen browsers report no safe area: keep the top clear of the Dynamic Island anyway.
function topRoom() {
  const full = navigator.standalone || matchMedia("(display-mode: standalone), (display-mode: fullscreen)").matches || Math.abs(innerHeight - screen.height) < 4;
  const portrait = innerHeight > innerWidth;
  document.documentElement.style.setProperty("--top-min", full && portrait ? "56px" : "8px");
}
topRoom(); addEventListener("resize", topRoom);

// ---------- start ----------
async function boot() {
  load();
  engine.limiter = localStorage.getItem("royalakai.limiter") !== "0";
  press($("#limiter"), engine.limiter);
  $("#limiter").addEventListener("click", () => {
    engine.setLimiter(!engine.limiter); localStorage.setItem("royalakai.limiter", engine.limiter ? "1" : "0");
    press($("#limiter"), engine.limiter); toast(engine.limiter ? "Limiter on" : "Limiter off: the sound is untouched, watch the level");
  });
  buildPads(); buildKnobs(); buildGrid(); buildKitList(); buildAssign();
  $("#kitName").textContent = KITS[state.kit].name;
  labelPads();
  requestAnimationFrame(frame);
  // sounds are built ahead, so the first touch plays at once
  getKit(state.kit);
  // MIDI needs no tap, so the LPD8 is found straight away
  midi.start();
  // iPhones only allow sound after a touch: the first touch anywhere turns it on
  const first = () => { start(); };
  document.addEventListener("pointerdown", first, { capture: true, once: true });
  document.addEventListener("keydown", first, { capture: true, once: true });
}

let starting = null;
function start() {
  starting ||= (async () => {
    await engine.init();
    engine.resume();
    for (const k in engine.global) engine.set(k, engine.global[k], true);
    engine.setBpm(seq.bpm);
    try { userSamples = await loadSamples(engine.ctx); } catch (e) { console.warn(e); }
    await selectKit(state.kit);
    ready = true;
    if (pending) { const [i, v, src] = pending; pending = null; hit(i, v, src); }
    takeRec.init().catch((e) => console.warn("take recorder", e));
    Object.keys(uiDirty).forEach((k) => (uiDirty[k] = true));
  })();
  return starting;
}

boot();

if ("serviceWorker" in navigator && location.protocol === "https:") {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then((r) => r.update()).catch(() => {});
  // a new version took over: reload once so the screen shows it
  let reloaded = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (hadController && !reloaded && !seq.playing && !takeRec.active) { reloaded = true; location.reload(); } });
}

window.__ra = { engine, seq, midi, state, hit, setParam, selectKit, takeRec, stopTake, song, songUI, turnKnob };
