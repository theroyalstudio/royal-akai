// Royal Akai — song mode: a long backing song (a synth jam, a full track) plays on its own,
// and what you play on the pads is recorded onto separate tracks that line up with it.
// The song and its tracks never pass through the pad effects or the take recorder,
// so each new track holds only what you played. Everything stays in IndexedDB.

import { decode, extractByPlaying } from "./sampler.js";

// ---------- storage ----------
function db() {
  return new Promise((res, rej) => {
    const r = indexedDB.open("royalakai-song", 1);
    r.onupgradeneeded = () => { r.result.createObjectStore("meta"); r.result.createObjectStore("tracks", { keyPath: "id" }); };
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
    this.buf = null; this.name = ""; this.blob = null;
    this.tracks = [];
    this.level = 1;
    this.playing = false; this.pos = 0; this.t0 = 0;
    this.srcs = []; this.bufCache = new Map();
    this.onEnd = null;
  }

  get ctx() { return this.e.ctx; }
  get duration() { return this.buf ? this.buf.duration : 0; }
  get position() { return this.playing ? Math.min(this.duration, this.ctx.currentTime - this.t0) : this.pos; }
  // song time of an audio-clock time, while playing
  timeAt(t) { return t - this.t0; }

  out() {
    if (!this.songGain) {
      this.songGain = this.ctx.createGain(); this.songGain.connect(this.ctx.destination);
      this.trackGain = this.ctx.createGain(); this.trackGain.connect(this.ctx.destination);
    }
    this.songGain.gain.value = this.level;
    return this.songGain;
  }

  async load(file, onProgress) {
    const ctx = this.ctx;
    let buf;
    try { buf = await decode(ctx, await file.arrayBuffer()); }
    catch (e) { console.warn("song decode failed, playing it instead", e); buf = await extractByPlaying(ctx, file, onProgress, 30 * 60); }
    this.stop(); this.pos = 0;
    this.buf = buf; this.blob = file; this.name = (file.name || "Song").replace(/\.[^.]+$/, "");
    this.peaks = null;
    await tx("meta", "readwrite", (st) => st.put({ name: this.name, blob: file, level: this.level }, "song")).catch((e) => console.warn(e));
  }

  async restore() {
    const m = await tx("meta", "readonly", (st) => st.get("song")).catch(() => null);
    this.tracks = ((await tx("tracks", "readonly", (st) => st.getAll()).catch(() => [])) || []).sort((a, b) => a.created - b.created);
    if (!m) return false;
    this.level = m.level ?? 1; this.name = m.name; this.blob = m.blob;
    try { this.buf = await decode(this.ctx, await m.blob.arrayBuffer()); }
    catch { try { this.buf = await extractByPlaying(this.ctx, m.blob, null, 30 * 60); } catch (e) { console.warn(e); return false; } }
    return true;
  }

  saveMeta() { if (this.blob) tx("meta", "readwrite", (st) => st.put({ name: this.name, blob: this.blob, level: this.level }, "song")).catch(() => {}); }

  async remove() {
    this.stop(); this.buf = null; this.blob = null; this.name = ""; this.pos = 0; this.peaks = null;
    await tx("meta", "readwrite", (st) => st.delete("song")).catch(() => {});
  }

  // ---------- transport ----------
  play(from = this.pos, at = this.ctx.currentTime + 0.06) {
    if (!this.buf) return;
    this.stop(true);
    from = Math.max(0, Math.min(from, this.duration - 0.01));
    this.out();
    this.t0 = at - from; this.playing = true;
    const s = this.ctx.createBufferSource(); s.buffer = this.buf; s.connect(this.songGain);
    s.start(at, from);
    s.onended = () => { if (this.srcs[0] === s && this.playing) { this.stop(); this.pos = 0; this.onEnd?.(); } };
    this.srcs = [s];
    for (const tr of this.tracks) if (!tr.muted) this.startTrack(tr, from, at);
  }

  startTrack(tr, from, at) {
    const b = this.trackBuffer(tr);
    const s = this.ctx.createBufferSource(); s.buffer = b; s.connect(this.trackGain);
    const into = from - tr.offset;
    if (into >= b.duration) return;
    if (into >= 0) s.start(at, into); else s.start(at - into, 0);
    this.srcs.push(s);
  }

  stop(keepPos) {
    if (this.playing && !keepPos) this.pos = this.position;
    for (const s of this.srcs) { try { s.onended = null; s.stop(); } catch {} }
    this.srcs = []; this.playing = false;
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
      for (let i = 0; i < n; i++) { L[i] = tr.pcm[2 * i] / 32768; R[i] = tr.pcm[2 * i + 1] / 32768; }
      this.bufCache.set(tr.id, b);
    }
    return b;
  }

  // ---------- tracks ----------
  async addTrack(tr) {
    this.tracks.push(tr);
    try { await tx("tracks", "readwrite", (st) => st.put(tr)); return true; } catch (e) { console.warn(e); return false; }
  }
  async updateTrack(tr) { await tx("tracks", "readwrite", (st) => st.put(tr)).catch(() => {}); }
  async deleteTrack(tr) {
    this.tracks = this.tracks.filter((t) => t !== tr); this.bufCache.delete(tr.id);
    await tx("tracks", "readwrite", (st) => st.delete(tr.id)).catch(() => {});
  }

  // a track as audio that starts at 0:00 of the song, so stems line up when dropped at bar 1
  stem(tr) {
    const pad = Math.round(tr.offset * tr.sr);
    const skip = pad < 0 ? -pad * 2 : 0;
    const pcm = new Int16Array(Math.max(0, pad) * 2 + tr.pcm.length - skip);
    pcm.set(skip ? tr.pcm.subarray(skip) : tr.pcm, Math.max(0, pad) * 2);
    return { pcm, sr: tr.sr };
  }

  // song + every track that isn't muted, rendered faster than real time
  async mix(onProgress) {
    const sr = this.buf?.sampleRate || this.ctx.sampleRate;
    let len = this.duration;
    for (const tr of this.tracks) if (!tr.muted) len = Math.max(len, tr.offset + tr.pcm.length / 2 / tr.sr);
    const oc = new OfflineAudioContext(2, Math.ceil(len * sr) + 1, sr);
    if (this.buf) {
      const g = oc.createGain(); g.gain.value = this.level; g.connect(oc.destination);
      const s = oc.createBufferSource(); s.buffer = this.buf; s.connect(g); s.start(0);
    }
    for (const tr of this.tracks) {
      if (tr.muted) continue;
      const s = oc.createBufferSource(); s.buffer = this.trackBuffer(tr); s.connect(oc.destination);
      if (tr.offset >= 0) s.start(tr.offset); else s.start(0, -tr.offset);
    }
    onProgress?.(0.1);
    const out = await oc.startRendering();
    const L = out.getChannelData(0), R = out.numberOfChannels > 1 ? out.getChannelData(1) : L;
    let peak = 0; for (let i = 0; i < L.length; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
    const k = peak > 0.99 ? 0.99 / peak : 1; // never clip the file
    const pcm = new Int16Array(L.length * 2);
    for (let i = 0; i < L.length; i++) { pcm[2 * i] = L[i] * k * 32767; pcm[2 * i + 1] = R[i] * k * 32767; }
    return { pcm, sr };
  }

  // overview of the song for drawing: max per column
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
