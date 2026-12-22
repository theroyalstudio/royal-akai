// Royal Akai — sampling: record from the mic (or load a file), trim, assign to a pad.
// Samples are kept on the phone in IndexedDB.

const DB = "royalakai", SAMPLE_STORE = "samples";

function db() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(SAMPLE_STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

export async function saveSample(key, buf, name) {
  const d = await db();
  const chans = [];
  for (let c = 0; c < buf.numberOfChannels; c++) chans.push(buf.getChannelData(c).slice());
  return new Promise((res, rej) => {
    const tx = d.transaction(SAMPLE_STORE, "readwrite");
    tx.objectStore(SAMPLE_STORE).put({ sr: buf.sampleRate, chans, name }, key);
    tx.oncomplete = res; tx.onerror = () => rej(tx.error);
  });
}

export async function loadSamples(ctx) {
  const d = await db();
  return new Promise((res) => {
    const out = {};
    const tx = d.transaction(SAMPLE_STORE, "readonly");
    const st = tx.objectStore(SAMPLE_STORE);
    const req = st.openCursor();
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur) return res(out);
      const v = cur.value;
      const b = ctx.createBuffer(v.chans.length, v.chans[0].length, v.sr);
      v.chans.forEach((c, i) => b.copyToChannel(c, i));
      out[cur.key] = { buf: b, name: v.name };
      cur.continue();
    };
    req.onerror = () => res(out);
  });
}

export async function deleteSample(key) {
  const d = await db();
  return new Promise((res) => { const tx = d.transaction(SAMPLE_STORE, "readwrite"); tx.objectStore(SAMPLE_STORE).delete(key); tx.oncomplete = res; tx.onerror = res; });
}

// Mic recording captures raw samples with an AudioWorklet (no codecs), so it works the
// same in Safari, Chrome and on the Mac.
const GRAB = `
class Grab extends AudioWorkletProcessor {
  constructor() { super(); this.on = true; this.port.onmessage = () => { this.on = false; }; }
  process(inputs) {
    const i = inputs[0];
    if (this.on && i && i.length) this.port.postMessage(i.slice(0, 2).map((c) => c.slice(0)));
    return this.on;
  }
}
registerProcessor('grab', Grab);
`;
let grabReady = null;

export class Recorder {
  constructor(ctx) { this.ctx = ctx; this.stream = null; this.chunks = []; this.peak = 0; }

  async start() {
    if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error("no mic api"), { name: "NotSupportedError" });
    // iPhone: the "playback" session (sound with the silent switch on) can't use the mic,
    // so switch to play-and-record while recording, and back afterwards
    const as = navigator.audioSession;
    const want = { audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } };
    try { if (as) as.type = "play-and-record"; } catch {}
    try { this.stream = await navigator.mediaDevices.getUserMedia(want); }
    catch (e) {
      if (!as || !/audiosession|audio session/i.test(e?.message || "")) { this.restoreSession(); throw e; }
      try { as.type = "auto"; } catch {}
      try { this.stream = await navigator.mediaDevices.getUserMedia(want); } catch (e2) { this.restoreSession(); throw e2; }
    }
    grabReady ||= this.ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([GRAB], { type: "application/javascript" })));
    await grabReady;
    this.src = this.ctx.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(this.ctx, "grab", { numberOfOutputs: 0 });
    this.node.port.onmessage = (e) => {
      const c = e.data[0]; // the mic: first channel
      this.chunks.push(c);
      let m = 0; for (const x of c) m = Math.max(m, Math.abs(x)); this.peak = m;
    };
    this.src.connect(this.node);
    this.startedAt = performance.now();
  }

  level() { return this.peak; }

  async stop() {
    this.node?.port.postMessage("stop");
    const len = this.chunks.reduce((a, c) => a + c.length, 0);
    this.release();
    if (!len) throw new Error("nothing recorded");
    const b = this.ctx.createBuffer(1, len, this.ctx.sampleRate), d = b.getChannelData(0);
    let o = 0; for (const c of this.chunks) { d.set(c, o); o += c.length; }
    this.chunks = [];
    return b;
  }

  release() {
    try { this.src?.disconnect(); } catch {}
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null; this.node = null;
    this.restoreSession();
  }

  restoreSession() {
    setTimeout(() => { try { if (navigator.audioSession && !this.stream) navigator.audioSession.type = "playback"; } catch {} }, 300);
  }
}

export function micError(e) {
  if (location.protocol !== "https:" && location.hostname !== "localhost") return "The mic needs the https address";
  if (window.self !== window.top) return "The mic is blocked in this preview. Open the real site";
  if (e?.name === "NotAllowedError") return "Mic blocked. Allow it for this site in settings";
  if (e?.name === "NotFoundError") return "No microphone found";
  if (e?.name === "NotSupportedError") return "This browser can't record";
  return "Can't record: " + (e?.message || e);
}

// Sound from a video (or any file the browser can play but not decode directly):
// play it silently through Web Audio and capture what comes out. Up to maxSec seconds.
export function extractByPlaying(ctx, file, onProgress, maxSec = 60) {
  return new Promise(async (res, rej) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement(file.type.startsWith("video") ? "video" : "audio");
    v.src = url; v.playsInline = true; v.preload = "auto"; v.setAttribute("playsinline", "");
    const done = (err, buf) => { try { v.pause(); } catch {} URL.revokeObjectURL(url); err ? rej(err) : res(buf); };
    v.onerror = () => done(new Error("can't open file"));
    try {
      grabReady ||= ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([GRAB], { type: "application/javascript" })));
      await grabReady;
      await new Promise((r, j) => { v.onloadedmetadata = r; setTimeout(() => j(new Error("timeout")), 8000); });
      const s = ctx.createMediaElementSource(v);
      const node = new AudioWorkletNode(ctx, "grab", { numberOfOutputs: 0 });
      const chunks = [];
      node.port.onmessage = (e) => chunks.push(e.data);
      s.connect(node);
      const total = Math.min(maxSec, v.duration || maxSec);
      const finish = () => {
        node.port.postMessage("stop"); s.disconnect();
        const len = chunks.reduce((a, c) => a + c[0].length, 0);
        if (!len) return done(new Error("no sound in file"));
        const nch = chunks.some((c) => c.length > 1) ? 2 : 1;
        const b = ctx.createBuffer(nch, len, ctx.sampleRate);
        for (let ch = 0; ch < nch; ch++) {
          const d = b.getChannelData(ch);
          let o = 0; for (const c of chunks) { d.set(c[ch] || c[0], o); o += c[0].length; }
        }
        done(null, b);
      };
      v.ontimeupdate = () => { onProgress?.(v.currentTime / total); if (v.currentTime >= total) finish(); };
      v.onended = finish;
      await v.play();
    } catch (e) { done(e); }
  });
}

export function decode(ctx, ab) {
  return new Promise((res, rej) => {
    const p = ctx.decodeAudioData(ab, res, rej);
    if (p && p.then) p.then(res, rej);
  });
}

// Find where the sound starts and ends (skips silence at both ends).
export function autoTrim(buf) {
  const d = buf.getChannelData(0);
  let peak = 0; for (const x of d) peak = Math.max(peak, Math.abs(x));
  const th = Math.max(0.01, peak * 0.06);
  let a = 0, b = d.length - 1;
  while (a < d.length && Math.abs(d[a]) < th) a++;
  while (b > a && Math.abs(d[b]) < th * 0.5) b--;
  a = Math.max(0, a - Math.floor(buf.sampleRate * 0.004));
  b = Math.min(d.length - 1, b + Math.floor(buf.sampleRate * 0.05));
  return [a / d.length, (b + 1) / d.length];
}

// the part between s and e (0..1), in stereo when the source is stereo, at its own sample rate
export function crop(ctx, buf, s, e) {
  const a = Math.floor(s * buf.length), b = Math.min(buf.length, Math.max(a + 64, Math.floor(e * buf.length)));
  const len = b - a, nch = Math.min(2, buf.numberOfChannels);
  const out = ctx.createBuffer(nch, len, buf.sampleRate);
  const f = Math.min(len >> 2, Math.floor(buf.sampleRate * 0.003));
  let peak = 0;
  for (let c = 0; c < nch; c++) {
    const o = out.getChannelData(c);
    o.set(buf.getChannelData(c).subarray(a, b));
    // short fades so the cut points don't click
    for (let i = 0; i < f; i++) { o[i] *= i / f; o[len - 1 - i] *= i / f; }
    for (const x of o) peak = Math.max(peak, Math.abs(x));
  }
  // normalize, the same gain on both sides so the stereo picture stays
  if (peak > 0) for (let c = 0; c < nch; c++) { const o = out.getChannelData(c); for (let i = 0; i < len; i++) o[i] *= 0.92 / peak; }
  return out;
}

export function drawWave(canvas, buf, s, e, color, vs = 0, ve = 1) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  canvas.width = w * dpr; canvas.height = h * dpr;
  const g = canvas.getContext("2d"); g.scale(dpr, dpr);
  g.clearRect(0, 0, w, h);
  if (!buf) return;
  const d = buf.getChannelData(0), step = (d.length * (ve - vs)) / w, off = d.length * vs;
  const stride = Math.max(1, Math.floor(step / 64));
  for (let x = 0; x < w; x++) {
    let mn = 1, mx = -1;
    const i0 = Math.floor(off + x * step), i1 = Math.max(i0 + 1, Math.floor(off + (x + 1) * step));
    for (let i = i0; i < i1 && i < d.length; i += stride) { const v = d[i]; if (v < mn) mn = v; if (v > mx) mx = v; }
    if (mx < mn) continue;
    const pos = vs + (x / w) * (ve - vs);
    g.fillStyle = pos >= s && pos <= e ? color : "#444";
    g.fillRect(x, h / 2 - (mx * h) / 2, 1, Math.max(1, ((mx - mn) * h) / 2));
  }
  // trim markers: a line with a tab; a marker outside the zoomed view is pinned to the edge
  const M = 9;
  for (const [v, side] of [[s, 0], [e, 1]]) {
    let x = ((v - vs) / (ve - vs)) * w;
    const out = x < 0 || x > w;
    x = Math.min(w - 1, Math.max(1, x));
    g.fillStyle = "#fff";
    g.globalAlpha = out ? 0.45 : 1;
    g.fillRect(Math.round(x) - (side ? 1 : 0), 0, 1.5, h);
    const tx = side ? x - M * 2 : x;
    g.fillRect(tx, 0, M * 2, M * 2);
    g.fillStyle = "#000";
    g.font = "bold 11px Helvetica, Arial, sans-serif";
    g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(side ? "E" : "S", tx + M, M + 0.5);
    g.globalAlpha = 1;
  }
}
