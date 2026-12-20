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

export class Recorder {
  constructor(ctx) { this.ctx = ctx; this.stream = null; this.rec = null; }

  async start() {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    const types = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", ""];
    const type = types.find((t) => !t || (window.MediaRecorder && MediaRecorder.isTypeSupported(t)));
    this.chunks = [];
    this.rec = new MediaRecorder(this.stream, type ? { mimeType: type } : undefined);
    this.rec.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
    this.rec.start();
    this.startedAt = performance.now();
    // live level for the meter
    this.src = this.ctx.createMediaStreamSource(this.stream);
    this.an = this.ctx.createAnalyser(); this.an.fftSize = 512;
    this.src.connect(this.an);
  }

  level() {
    if (!this.an) return 0;
    const d = new Float32Array(this.an.fftSize); this.an.getFloatTimeDomainData(d);
    let m = 0; for (const x of d) m = Math.max(m, Math.abs(x)); return m;
  }

  stop() {
    return new Promise((res, rej) => {
      if (!this.rec) return rej(new Error("not recording"));
      this.rec.onstop = async () => {
        try {
          const blob = new Blob(this.chunks, { type: this.rec.mimeType });
          const buf = await decode(this.ctx, await blob.arrayBuffer());
          res(buf);
        } catch (e) { rej(e); }
        finally { this.release(); }
      };
      this.rec.stop();
    });
  }

  release() {
    try { this.src?.disconnect(); } catch {}
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null; this.rec = null; this.an = null;
  }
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

export function crop(ctx, buf, s, e) {
  const a = Math.floor(s * buf.length), b = Math.max(a + 64, Math.floor(e * buf.length));
  const len = b - a;
  const out = ctx.createBuffer(1, len, buf.sampleRate);
  const o = out.getChannelData(0);
  const chans = buf.numberOfChannels;
  for (let c = 0; c < chans; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < len; i++) o[i] += d[a + i] / chans;
  }
  // short fades so the cut points don't click; then normalize
  const f = Math.min(len >> 2, Math.floor(buf.sampleRate * 0.003));
  for (let i = 0; i < f; i++) { o[i] *= i / f; o[len - 1 - i] *= i / f; }
  let peak = 0; for (const x of o) peak = Math.max(peak, Math.abs(x));
  if (peak > 0) for (let i = 0; i < len; i++) o[i] *= 0.92 / peak;
  return out;
}

export function drawWave(canvas, buf, s, e, color) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  canvas.width = w * dpr; canvas.height = h * dpr;
  const g = canvas.getContext("2d"); g.scale(dpr, dpr);
  g.clearRect(0, 0, w, h);
  if (!buf) return;
  const d = buf.getChannelData(0), step = d.length / w;
  for (let x = 0; x < w; x++) {
    let mn = 1, mx = -1;
    const i0 = Math.floor(x * step), i1 = Math.floor((x + 1) * step);
    for (let i = i0; i < i1; i += 4) { const v = d[i]; if (v < mn) mn = v; if (v > mx) mx = v; }
    const inside = x / w >= s && x / w <= e;
    g.fillStyle = inside ? color : "rgba(255,255,255,.18)";
    g.fillRect(x, h / 2 - (mx * h) / 2, 1, Math.max(1, ((mx - mn) * h) / 2));
  }
  g.fillStyle = "rgba(0,0,0,.45)";
  g.fillRect(0, 0, s * w, h); g.fillRect(e * w, 0, w - e * w, h);
}
