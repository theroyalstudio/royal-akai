// Royal Akai — takes: record what you play (audio and MIDI together), then
// export WAV, MP3 or a MIDI file and hand it to the iPhone share sheet (AirDrop, Files…).
// Everything stays on the phone: takes live in IndexedDB.

const TAP = `
class Tap extends AudioWorkletProcessor {
  constructor() { super(); this.on = false; this.port.onmessage = (e) => { this.on = e.data; }; }
  process(inputs, outputs) {
    const i = inputs[0];
    if (outputs[0]) for (let c = 0; c < outputs[0].length; c++) outputs[0][c].fill(0);
    if (this.on && i && i.length) {
      const l = i[0], r = i[1] || i[0];
      const out = new Float32Array(l.length * 2);
      for (let n = 0; n < l.length; n++) { out[2 * n] = l[n]; out[2 * n + 1] = r[n]; }
      this.port.postMessage({ t: currentTime, pcm: out }, [out.buffer]);
    }
    return true;
  }
}
registerProcessor('tap', Tap);
`;

const MAX_SEC = 15 * 60;

export class TakeRecorder {
  constructor(engine) { this.e = engine; this.node = null; this.active = false; }

  async init() {
    if (this.node) return;
    const c = this.e.ctx;
    const url = URL.createObjectURL(new Blob([TAP], { type: "application/javascript" }));
    await c.audioWorklet.addModule(url);
    this.node = new AudioWorkletNode(c, "tap", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: "explicit" });
    (this.e.out || this.e.comp).connect(this.node);
    // keep the node pulled by the graph without making a sound
    const mute = c.createGain(); mute.gain.value = 0;
    this.node.connect(mute).connect(c.destination);
    this.node.port.onmessage = (ev) => {
      if (!this.active) return;
      if (this.t0 == null) this.t0 = ev.data.t;
      this.chunks.push(ev.data.pcm);
      this.frames += ev.data.pcm.length / 2;
      if (this.frames > MAX_SEC * c.sampleRate) this.onLimit?.();
    };
  }

  async start() {
    await this.init();
    this.chunks = []; this.frames = 0; this.t0 = null; this.events = [];
    this.startedAt = this.e.ctx.currentTime;
    this.active = true;
    this.node.port.postMessage(true);
  }

  // called for every note that sounds and every knob turn, with AudioContext time
  note(pad, vel, t) { if (this.active) this.events.push({ k: "n", pad, vel, t }); }
  cc(knob, v, t) { if (this.active) this.events.push({ k: "c", knob, v, t }); }

  stop(meta) {
    this.active = false;
    this.node.port.postMessage(false);
    const pcm = new Float32Array(this.frames * 2); // full resolution; saved as 24-bit WAV
    let o = 0; for (const ch of this.chunks) { pcm.set(ch, o); o += ch.length; }
    const t0 = this.t0 ?? this.startedAt;
    const events = this.events.map((ev) => ({ ...ev, t: Math.max(0, ev.t - t0) }));
    this.chunks = [];
    return { id: Date.now().toString(36), created: Date.now(), sr: this.e.ctx.sampleRate, pcm, events, ...meta, dur: this.frames / this.e.ctx.sampleRate };
  }

  get seconds() { return this.active ? this.frames / this.e.ctx.sampleRate : 0; }
}

// ---------- storage ----------

function db() {
  return new Promise((res, rej) => {
    const r = indexedDB.open("royalakai-takes", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("takes", { keyPath: "id" });
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction("takes", mode); const st = t.objectStore("takes");
    const out = fn(st); t.oncomplete = () => res(out?.result ?? out); t.onerror = () => rej(t.error);
  });
}
export const saveTake = (take) => tx("readwrite", (st) => st.put(take));
export const deleteTake = (id) => tx("readwrite", (st) => st.delete(id));
export async function listTakes() {
  const all = await tx("readonly", (st) => st.getAll());
  return (all || []).sort((a, b) => b.created - a.created);
}

// ---------- encoders ----------

// one stereo sample as -1..1, whether it was kept as float (new) or 16-bit (takes from before)
export const sampleF = (pcm, i) => (pcm instanceof Float32Array ? pcm[i] : pcm[i] / 32768);

// stereo WAV: 24-bit from full-resolution audio, 16-bit for older takes that were kept at 16
export function wavBlob(take) {
  const { pcm, sr } = take, deep = pcm instanceof Float32Array, bps = deep ? 3 : 2, bytes = pcm.length * bps;
  const b = new ArrayBuffer(44 + bytes), v = new DataView(b);
  const s = (o, str) => [...str].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  s(0, "RIFF"); v.setUint32(4, 36 + bytes, true); s(8, "WAVE"); s(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * 2 * bps, true); v.setUint16(32, 2 * bps, true); v.setUint16(34, bps * 8, true);
  s(36, "data"); v.setUint32(40, bytes, true);
  if (!deep) { new Int16Array(b, 44).set(pcm); return new Blob([b], { type: "audio/wav" }); }
  const u = new Uint8Array(b, 44);
  for (let i = 0, o = 0; i < pcm.length; i++, o += 3) {
    let x = Math.round(Math.max(-1, Math.min(1, pcm[i])) * 8388607);
    if (x < 0) x += 16777216;
    u[o] = x & 255; u[o + 1] = (x >> 8) & 255; u[o + 2] = (x >> 16) & 255;
  }
  return new Blob([b], { type: "audio/wav" });
}

let lameLoading;
function loadLame() {
  if (window.lamejs) return Promise.resolve();
  lameLoading ||= new Promise((res, rej) => {
    const sc = document.createElement("script"); sc.src = "vendor/lame.min.js";
    sc.onload = res; sc.onerror = rej; document.head.appendChild(sc);
  });
  return lameLoading;
}

export async function mp3Blob(take, onProgress) {
  await loadLame();
  const { pcm, sr } = take;
  const rate = [48000, 44100, 32000].includes(sr) ? sr : 44100;
  const enc = new lamejs.Mp3Encoder(2, rate, 192);
  const n = pcm.length / 2, block = 1152, L = new Int16Array(block), R = new Int16Array(block);
  const parts = [];
  for (let i = 0; i < n; i += block) {
    const m = Math.min(block, n - i);
    for (let k = 0; k < m; k++) { L[k] = Math.max(-1, Math.min(1, sampleF(pcm, 2 * (i + k)))) * 32767; R[k] = Math.max(-1, Math.min(1, sampleF(pcm, 2 * (i + k) + 1))) * 32767; }
    const out = enc.encodeBuffer(m === block ? L : L.subarray(0, m), m === block ? R : R.subarray(0, m));
    if (out.length) parts.push(new Uint8Array(out));
    if (i % (block * 200) === 0) { onProgress?.(i / n); await new Promise((r) => setTimeout(r)); }
  }
  const end = enc.flush(); if (end.length) parts.push(new Uint8Array(end));
  return new Blob(parts, { type: "audio/mpeg" });
}

// Standard MIDI file, format 0. Pads are notes 36–43 (C1–G1) on channel 10, the drum channel,
// so they land on pads 1–8 of a Drum Rack or any drum instrument. Knob turns are CC 70–77.
export function midiBlob({ bpm, notes, ccs = [], name = "Royal Akai" }) {
  const PPQ = 480, tickPerSec = (PPQ * bpm) / 60;
  const ev = [];
  for (const n of notes) {
    const on = Math.round(n.t * tickPerSec);
    ev.push({ tick: on, d: [0x99, 36 + n.pad, Math.max(1, Math.min(127, Math.round(n.vel * 127)))] });
    ev.push({ tick: on + (n.len ?? PPQ / 4) - 1, d: [0x89, 36 + n.pad, 0] });
  }
  for (const c of ccs) ev.push({ tick: Math.round(c.t * tickPerSec), d: [0xb9, 70 + c.knob, Math.round(c.v * 127)] });
  ev.sort((a, b) => a.tick - b.tick || (a.d[0] & 0xf0) - (b.d[0] & 0xf0));
  const bytes = [];
  const vlq = (x) => { const s = [x & 0x7f]; while ((x >>= 7)) s.unshift((x & 0x7f) | 0x80); bytes.push(...s); };
  const txt = [...new TextEncoder().encode(name)];
  vlq(0); bytes.push(0xff, 0x03); vlq(txt.length); bytes.push(...txt);
  const us = Math.round(60000000 / bpm);
  vlq(0); bytes.push(0xff, 0x51, 0x03, (us >> 16) & 255, (us >> 8) & 255, us & 255);
  vlq(0); bytes.push(0xff, 0x58, 0x04, 4, 2, 24, 8);
  let last = 0;
  for (const e of ev) { vlq(e.tick - last); last = e.tick; bytes.push(...e.d); }
  vlq(0); bytes.push(0xff, 0x2f, 0x00);
  const head = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, (PPQ >> 8) & 255, PPQ & 255];
  const len = bytes.length;
  const trk = [0x4d, 0x54, 0x72, 0x6b, (len >>> 24) & 255, (len >> 16) & 255, (len >> 8) & 255, len & 255];
  return new Blob([new Uint8Array([...head, ...trk, ...bytes])], { type: "audio/midi" });
}

export function takeMidi(take) {
  return midiBlob({
    bpm: take.bpm, name: take.name,
    notes: take.events.filter((e) => e.k === "n"),
    ccs: take.events.filter((e) => e.k === "c"),
  });
}

// The sequencer's patterns as MIDI, quantised exactly to the grid, swing included.
export function patternMidi(seq, which, name) {
  const notes = [];
  const stepSec = 60 / seq.bpm / 4;
  which.forEach((pi, bar) => {
    const p = seq.patterns[pi];
    for (let t = 0; t < 8; t++) for (let s = 0; s < 16; s++) {
      const v = p.vel[t][s]; if (!v) continue;
      const sw = s % 2 ? seq.swing * 0.5 : 0;
      notes.push({ pad: t, vel: v, t: (bar * 16 + s + sw + p.off[t][s]) * stepSec });
    }
  });
  return midiBlob({ bpm: seq.bpm, notes, name });
}

// ---------- hand a file to the phone ----------

export async function shareFile(blob, filename) {
  const file = new File([blob], filename, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: filename }); return "shared"; }
    catch (e) { if (e.name === "AbortError") return "cancelled"; }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return "downloaded";
}

export function fileStamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}`;
}
