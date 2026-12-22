// Royal Akai — song mode: named song projects. Each has a long backing song (a synth jam,
// a full track) and the tracks you record over it with the pads. The song and its tracks
// never pass through the pad effects or the take recorder, so each new track holds only
// what you played. The song and every track have their own live effects: a DJ-style
// filter, resonance, echo and volume. Everything stays in IndexedDB.

import { decode, extractByPlaying } from "./sampler.js";
import { sampleF } from "./take.js";

const CURRENT = "royalakai.song.current";
export const FX_DEFAULT = { filter: 0.5, res: 0.15, echo: 0, vol: 0.8 };
export const FX_KEYS = ["filter", "res", "echo", "vol"];

// ---------- effects ----------
// filter: below the middle is a low-pass closing down, above it a high-pass opening up
export function filterLabel(f) {
  if (f < 0.47) return "LP " + hzStr(lpHz(f));
  if (f > 0.53) return "HP " + hzStr(hpHz(f));
  return "Off";
}
const lpHz = (f) => 60 * Math.pow(2, (f / 0.47) * 8.3);
const hpHz = (f) => 20 * Math.pow(2, ((f - 0.53) / 0.47) * 9.2);
const hzStr = (x) => (x >= 1000 ? (x / 1000).toFixed(x >= 10000 ? 0 : 1) + "k" : Math.round(x) + "");

export function makeChain(ctx, dest) {
  const input = ctx.createGain();
  const hp = ctx.createBiquadFilter(); hp.type = "highpass";
  const lp = ctx.createBiquadFilter(); lp.type = "lowpass";
  const vol = ctx.createGain();
  const send = ctx.createGain(), delay = ctx.createDelay(2), fb = ctx.createGain(), tone = ctx.createBiquadFilter();
  tone.type = "lowpass"; tone.frequency.value = 3500; fb.gain.value = 0.42;
  input.connect(hp).connect(lp).connect(vol).connect(dest);
  vol.connect(send).connect(delay).connect(tone).connect(fb).connect(delay);
  tone.connect(dest);
  const groups = { tone: [lp.frequency, lp.Q, hp.frequency, hp.Q], vol: [vol.gain], echo: [send.gain] };
  return {
    input,
    // only: which groups to set (tone = filter + reso, vol, echo); all when left out
    set(fx, bpm, now, only) {
      const at = (p, v) => (now == null ? (p.value = v) : p.setTargetAtTime(v, now, 0.015));
      if (!only || only.has("tone")) {
        const f = fx.filter, q = 0.7 + fx.res * 16;
        at(lp.frequency, f < 0.47 ? lpHz(f) : 20000); at(lp.Q, f < 0.47 ? q : 0.7);
        at(hp.frequency, f > 0.53 ? hpHz(f) : 10); at(hp.Q, f > 0.53 ? q : 0.7);
      }
      if (!only || only.has("vol")) at(vol.gain, Math.pow(fx.vol / 0.8, 2));
      if (!only || only.has("echo")) at(send.gain, fx.echo * 0.8);
      if (!only) at(delay.delayTime, Math.min(1.9, (60 / (bpm || 90)) * 0.75)); // dotted eighth
    },
    cancel(now, only) {
      for (const [g, ps] of Object.entries(groups)) if (!only || only.has(g)) for (const p of ps) { const v = p.value; p.cancelScheduledValues(0); p.setValueAtTime(v, now); }
    },
  };
}

// ---------- recorded effect moves (automation) ----------
// moves: { filter: [[songTime, value], ...], res: [...], echo: [...], vol: [...] }
export const GROUP = { filter: "tone", res: "tone", vol: "vol", echo: "echo" };
function valueAt(pts, t) {
  let lo = 0, hi = pts.length - 1, k = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (pts[m][0] <= t) { k = m; lo = m + 1; } else hi = m - 1; }
  return k < 0 ? null : pts[k][1];
}
export function hasMoves(m) { return !!m && FX_KEYS.some((n) => m[n]?.length); }
// the effect settings at a moment of the song: the dial setting, replaced by recorded moves
export function fxAt(fx, moves, t) {
  const o = { ...fx };
  if (moves) for (const n of FX_KEYS) { const pts = moves[n]; if (pts?.length) { const v = valueAt(pts, t); if (v != null) o[n] = v; } }
  return o;
}
// schedule a channel's moves from song time `from`, which sounds at audio time `at`
function scheduleMoves(chain, fx, moves, bpm, from, at, skip) {
  const only = skip ? new Set(["tone", "vol", "echo"].filter((g) => !skip.has(g))) : null;
  if (only && !only.size) return;
  chain.set(fxAt(fx, moves, from), bpm, at, only);
  if (!hasMoves(moves)) return;
  const times = new Set();
  for (const n of FX_KEYS) if (moves[n] && (!only || only.has(GROUP[n]))) for (const [t] of moves[n]) if (t > from) times.add(t);
  for (const t of [...times].sort((a, b) => a - b)) chain.set(fxAt(fx, moves, t), bpm, at + (t - from), only);
}

// ---------- storage ----------
function db() {
  return new Promise((res, rej) => {
    const r = indexedDB.open("royalakai-song", 2);
    r.onupgradeneeded = (ev) => {
      const d = r.result, t = r.transaction;
      if (!d.objectStoreNames.contains("meta")) d.createObjectStore("meta");
      if (!d.objectStoreNames.contains("tracks")) d.createObjectStore("tracks", { keyPath: "id" });
      d.createObjectStore("projects", { keyPath: "id" });
      if (ev.oldVersion === 1) {
        // the one song from version 10 becomes the first project
        t.objectStore("meta").get("song").onsuccess = (e) => {
          const m = e.target.result;
          const tracks = t.objectStore("tracks");
          tracks.getAll().onsuccess = (e2) => {
            const all = e2.target.result || [];
            if (!m && !all.length) return;
            t.objectStore("projects").put({ id: "p1", name: "Song 1", created: Date.now(), songName: m?.name || "", blob: m?.blob || null, fx: { ...FX_DEFAULT, vol: 0.8 * Math.sqrt(m?.level ?? 1) } });
            for (const tr of all) { tr.projectId = "p1"; tracks.put(tr); }
            localStorage.setItem(CURRENT, "p1");
          };
        };
      }
    };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode); const out = fn(t.objectStore(store));
    t.oncomplete = () => res(out instanceof IDBRequest ? out.result : out); t.onerror = () => rej(t.error);
  });
}

export class Song {
  constructor(engine) {
    this.e = engine;
    this.project = null;      // { id, name, created, songName, blob, fx }
    this.buf = null;
    this.tracks = [];
    this.playing = false; this.pos = 0; this.t0 = 0;
    this.srcs = []; this.bufCache = new Map(); this.chains = new Map();
    this.onEnd = null;
    this.bpm = 90;
  }

  get ctx() { return this.e.ctx; }
  get name() { return this.project?.songName || ""; }
  get fx() { return this.project?.fx || FX_DEFAULT; }
  // with no song loaded, the tracks sit on an empty timeline: at least 10 minutes, and 5 more after the last track
  get duration() {
    if (this.buf) return this.buf.duration;
    let end = 0; for (const t of this.tracks) end = Math.max(end, t.offset + t.pcm.length / 2 / t.sr);
    return Math.max(600, end + 300);
  }
  get position() { return this.playing ? Math.min(this.duration, this.ctx.currentTime - this.t0) : this.pos; }
  timeAt(t) { return t - this.t0; }

  // ---------- projects ----------
  async list() { return ((await tx("projects", "readonly", (st) => st.getAll()).catch(() => [])) || []).sort((a, b) => a.created - b.created); }

  async restore() {
    await db(); // runs the upgrade from version 10 if needed
    const all = await this.list();
    const id = localStorage.getItem(CURRENT);
    const p = all.find((x) => x.id === id) || all[all.length - 1];
    if (p) await this.open(p.id); else await this.create("Song 1");
  }

  async create(name) {
    const p = { id: "p" + Date.now().toString(36), name, created: Date.now(), songName: "", blob: null, fx: { ...FX_DEFAULT } };
    await tx("projects", "readwrite", (st) => st.put(p));
    await this.open(p.id, p);
    return p;
  }

  async open(id, given) {
    this.stop(); this.pos = 0;
    const p = given || (await tx("projects", "readonly", (st) => st.get(id)));
    if (!p) return false;
    p.fx ||= { ...FX_DEFAULT };
    this.project = p; localStorage.setItem(CURRENT, p.id);
    this.buf = null; this.peaks = null; this.bufCache.clear(); this.chains.clear();
    const all = (await tx("tracks", "readonly", (st) => st.getAll()).catch(() => [])) || [];
    this.tracks = all.filter((t) => t.projectId === p.id).sort((a, b) => a.created - b.created);
    for (const t of this.tracks) t.fx ||= { ...FX_DEFAULT };
    if (p.blob) {
      try { this.buf = await decode(this.ctx, await p.blob.arrayBuffer()); }
      catch { try { this.buf = await extractByPlaying(this.ctx, p.blob, null, 30 * 60); } catch (e) { console.warn(e); } }
    }
    return true;
  }

  saveProject() { if (this.project) return tx("projects", "readwrite", (st) => st.put(this.project)).catch((e) => console.warn(e)); }
  async rename(name) { if (!this.project) return; this.project.name = name; await this.saveProject(); }

  async deleteProject() {
    if (!this.project) return;
    const id = this.project.id;
    this.stop();
    for (const t of this.tracks) await tx("tracks", "readwrite", (st) => st.delete(t.id)).catch(() => {});
    await tx("projects", "readwrite", (st) => st.delete(id)).catch(() => {});
    this.project = null; this.tracks = []; this.buf = null;
    const rest = await this.list();
    if (rest.length) await this.open(rest[rest.length - 1].id); else await this.create("Song 1");
  }

  async load(file, onProgress) {
    const ctx = this.ctx;
    let buf;
    try { buf = await decode(ctx, await file.arrayBuffer()); }
    catch (e) { console.warn("song decode failed, playing it instead", e); buf = await extractByPlaying(ctx, file, onProgress, 30 * 60); }
    this.stop(); this.pos = 0;
    this.buf = buf; this.peaks = null;
    this.project.blob = file; this.project.songName = (file.name || "Song").replace(/\.[^.]+$/, "");
    await this.saveProject();
  }

  // ---------- live effects ----------
  chain(key) {
    let c = this.chains.get(key);
    if (!c) { c = makeChain(this.ctx, this.ctx.destination); this.chains.set(key, c); c.set(this.fxOf(key), this.bpm); }
    return c;
  }
  fxOf(key) { return key === "song" ? this.fx : this.tracks.find((t) => t.id === key)?.fx || FX_DEFAULT; }
  movesOf(key) { return key === "song" ? this.project?.moves : this.tracks.find((t) => t.id === key)?.moves; }
  setMoves(key, m) { if (key === "song") { if (this.project) this.project.moves = m; } else { const t = this.tracks.find((x) => x.id === key); if (t) t.moves = m; } this.saveFx(key); }
  // what the dials of a channel are doing right now (recorded moves included)
  fxNow(key) { return this.playing ? fxAt(this.fxOf(key), this.movesOf(key), this.position) : this.fxOf(key); }
  // (re)start a channel's recorded moves from now; skip = groups being played by hand
  reschedule(key, skip) {
    if (!this.ctx || !this.playing) return;
    const c = this.chain(key), now = this.ctx.currentTime;
    c.cancel(now);
    scheduleMoves(c, this.fxOf(key), this.movesOf(key), this.bpm, this.position, now, skip);
  }
  setFx(key, name, v) {
    const fx = this.fxOf(key); if (fx === FX_DEFAULT) return;
    fx[name] = Math.min(1, Math.max(0, v));
    if (this.ctx) this.chain(key).set(fx, this.bpm, this.ctx.currentTime);
    clearTimeout(this.fxSave); this.fxSave = setTimeout(() => this.saveFx(key), 400);
  }
  saveFx(key) { if (key === "song") this.saveProject(); else { const t = this.tracks.find((x) => x.id === key); if (t) this.updateTrack(t); } }
  setBpm(b) { this.bpm = b; if (this.ctx) for (const [k, c] of this.chains) c.set(this.fxOf(k), b, this.ctx.currentTime); }

  // ---------- transport ----------
  play(from = this.pos, at = this.ctx.currentTime + 0.06) {
    if (!this.project) return;
    this.stop(true);
    from = Math.max(0, Math.min(from, this.duration - 0.01));
    this.t0 = at - from; this.playing = true;
    for (const key of ["song", ...this.tracks.map((t) => t.id)]) {
      const c = this.chain(key); c.cancel(this.ctx.currentTime);
      scheduleMoves(c, this.fxOf(key), this.movesOf(key), this.bpm, from, at);
    }
    let s;
    if (this.buf) { s = this.ctx.createBufferSource(); s.buffer = this.buf; s.start(at, from); }
    else { s = this.ctx.createConstantSource(); s.offset.value = 0; s.start(at); s.stop(at + this.duration - from); } // silent clock
    s.connect(this.chain("song").input);
    s.onended = () => { if (this.srcs[0] === s && this.playing) { this.stop(); this.pos = 0; this.onEnd?.(); } };
    this.srcs = [s];
    for (const tr of this.tracks) if (!tr.muted) this.startTrack(tr, from, at);
  }

  startTrack(tr, from, at) {
    const b = this.trackBuffer(tr);
    const s = this.ctx.createBufferSource(); s.buffer = b; s.connect(this.chain(tr.id).input);
    const into = from - tr.offset;
    if (into >= b.duration) return;
    if (into >= 0) s.start(at, into); else s.start(at - into, 0);
    this.srcs.push(s);
  }

  stop(keepPos) {
    if (this.playing && !keepPos) this.pos = this.position;
    for (const s of this.srcs) { try { s.onended = null; s.stop(); } catch {} }
    this.srcs = []; this.playing = false;
    // stopped: the dials go back to their settings
    if (!keepPos && this.ctx) for (const [k, c] of this.chains) { c.cancel(this.ctx.currentTime); c.set(this.fxOf(k), this.bpm, this.ctx.currentTime); }
  }

  seek(t) {
    t = Math.max(0, Math.min(t, this.duration));
    if (this.playing) this.play(t); else this.pos = t;
  }

  trackBuffer(tr) {
    let b = this.bufCache.get(tr.id);
    if (!b) {
      const n = tr.pcm.length / 2; b = this.ctx.createBuffer(2, Math.max(1, n), tr.sr);
      const L = b.getChannelData(0), R = b.getChannelData(1);
      for (let i = 0; i < n; i++) { L[i] = sampleF(tr.pcm, 2 * i); R[i] = sampleF(tr.pcm, 2 * i + 1); }
      this.bufCache.set(tr.id, b);
    }
    return b;
  }

  // ---------- tracks ----------
  async addTrack(tr) {
    tr.projectId = this.project.id; tr.fx ||= { ...FX_DEFAULT };
    this.tracks.push(tr);
    try { await tx("tracks", "readwrite", (st) => st.put(tr)); return true; } catch (e) { console.warn(e); return false; }
  }
  async updateTrack(tr) { await tx("tracks", "readwrite", (st) => st.put(tr)).catch(() => {}); }
  async deleteTrack(tr) {
    this.tracks = this.tracks.filter((t) => t !== tr); this.bufCache.delete(tr.id); this.chains.delete(tr.id);
    await tx("tracks", "readwrite", (st) => st.delete(tr.id)).catch(() => {});
  }

  // ---------- rendering (faster than real time, effects included) ----------
  async render({ withSong = true, tracks = this.tracks.filter((t) => !t.muted) } = {}) {
    const sr = this.buf?.sampleRate || this.ctx.sampleRate;
    let len = withSong && this.buf ? this.buf.duration : 0;
    for (const tr of tracks) len = Math.max(len, tr.offset + tr.pcm.length / 2 / tr.sr);
    const echoes = (fx, m) => fx.echo > 0.01 || (m?.echo || []).some((p) => p[1] > 0.01);
    if (tracks.some((t) => echoes(t.fx, t.moves)) || (withSong && echoes(this.fx, this.project?.moves))) len += 2; // let echoes ring out
    const oc = new OfflineAudioContext(2, Math.ceil(len * sr) + 1, sr);
    if (withSong && this.buf) {
      const c = makeChain(oc, oc.destination); scheduleMoves(c, this.fx, this.project?.moves, this.bpm, 0, 0);
      const s = oc.createBufferSource(); s.buffer = this.buf; s.connect(c.input); s.start(0);
    }
    for (const tr of tracks) {
      const c = makeChain(oc, oc.destination); scheduleMoves(c, tr.fx, tr.moves, this.bpm, 0, 0);
      const s = oc.createBufferSource(); s.buffer = this.trackBuffer(tr); s.connect(c.input);
      if (tr.offset >= 0) s.start(tr.offset); else s.start(0, -tr.offset);
    }
    const out = await oc.startRendering();
    const L = out.getChannelData(0), R = out.numberOfChannels > 1 ? out.getChannelData(1) : L;
    let peak = 0; for (let i = 0; i < L.length; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
    const k = peak > 0.99 ? 0.99 / peak : 1; // never clip the file
    const pcm = new Float32Array(L.length * 2); // full resolution: the WAV is 24-bit
    for (let i = 0; i < L.length; i++) { pcm[2 * i] = L[i] * k; pcm[2 * i + 1] = R[i] * k; }
    return { pcm, sr };
  }
  mix() { return this.render(); }
  // one track with its effects, starting at 0:00 of the song so stems line up at bar 1
  stem(tr) { return this.render({ withSong: false, tracks: [tr] }); }

  peaksFor(w) {
    if (!this.buf) return null;
    if (this.peaks?.length === w) return this.peaks;
    const d0 = this.buf.getChannelData(0), d1 = this.buf.numberOfChannels > 1 ? this.buf.getChannelData(1) : d0;
    const per = d0.length / w, p = new Float32Array(w);
    const stride = Math.max(1, Math.floor(per / 400));
    for (let x = 0; x < w; x++) {
      let m = 0; const a = Math.floor(x * per), b = Math.floor((x + 1) * per);
      for (let i = a; i < b; i += stride) { const v = Math.max(Math.abs(d0[i]), Math.abs(d1[i])); if (v > m) m = v; }
      p[x] = m;
    }
    let m = 0; for (const v of p) m = Math.max(m, v);
    if (m > 0) for (let x = 0; x < w; x++) p[x] /= m; // quiet songs still fill the view
    return (this.peaks = p);
  }
}
