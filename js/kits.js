// Royal Akai — built-in sounds.
// Every sound is synthesised once into an AudioBuffer with OfflineAudioContext,
// so the app ships with no sample files and plays them back like real samples.

const SR = 44100;

function render(dur, build, channels = 1) {
  const ctx = new OfflineAudioContext(channels, Math.ceil(dur * SR), SR);
  build(ctx, ctx.destination);
  return ctx.startRendering();
}

function noise(ctx, dur, color = "white") {
  const b = ctx.createBuffer(1, Math.ceil(dur * SR), SR);
  const d = b.getChannelData(0);
  let last = 0;
  for (let i = 0; i < d.length; i++) {
    const w = Math.random() * 2 - 1;
    if (color === "brown") { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; }
    else d[i] = w;
  }
  return b;
}

function src(ctx, buf, t = 0) { const s = ctx.createBufferSource(); s.buffer = buf; s.start(t); return s; }

function osc(ctx, type, freq, t = 0, stop) {
  const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq; o.start(t); if (stop) o.stop(stop); return o;
}

function filt(ctx, type, freq, q = 0.7) {
  const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q; return f;
}

function gainEnv(ctx, peak, attack, decay, t = 0, hold = 0) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(peak, t + attack);
  if (hold) g.gain.setValueAtTime(peak, t + attack + hold);
  g.gain.exponentialRampToValueAtTime(0.0005, t + attack + hold + decay);
  return g;
}

function shaper(ctx, k) {
  const s = ctx.createWaveShaper();
  const n = 2048, c = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.tanh(k * x) / Math.tanh(k); }
  s.curve = c; s.oversample = "2x";
  return s;
}

// ---------- drum voices ----------

const kick = (o) => render(o.decay + 0.15, (c, out) => {
  const g = gainEnv(c, 1, 0.002, o.decay, 0, o.hold || 0);
  const sh = shaper(c, o.drive || 1.2);
  const lp = filt(c, "lowpass", o.tone || 4000);
  const ob = osc(c, "sine", o.f0);
  ob.frequency.setValueAtTime(o.f0, 0);
  ob.frequency.exponentialRampToValueAtTime(o.f1, o.sweep);
  ob.connect(g).connect(sh).connect(lp).connect(out);
  if (o.click) {
    const n = src(c, noise(c, 0.03)); const hp = filt(c, "highpass", 2500);
    n.connect(hp).connect(gainEnv(c, o.click, 0.0005, 0.012)).connect(out);
  }
  if (o.sub) {
    const s = osc(c, "sine", o.f1); s.connect(gainEnv(c, o.sub, 0.01, o.decay * 1.3)).connect(out);
  }
});

const snare = (o) => render(o.decay + 0.2, (c, out) => {
  const body = osc(c, "triangle", o.tone || 190);
  body.frequency.setValueAtTime((o.tone || 190) * 1.6, 0);
  body.frequency.exponentialRampToValueAtTime(o.tone || 190, 0.03);
  body.connect(gainEnv(c, o.body ?? 0.7, 0.001, o.bodyDecay || 0.09)).connect(out);
  const n = src(c, noise(c, o.decay + 0.1));
  const hp = filt(c, "highpass", o.hp || 1200);
  const bp = filt(c, "peaking", o.snap || 5000, 1); bp.gain.value = 6;
  const sh = shaper(c, o.drive || 1.5);
  n.connect(hp).connect(bp).connect(gainEnv(c, o.noise ?? 0.9, 0.001, o.decay)).connect(sh).connect(out);
});

const clap = (o) => render(o.decay + 0.25, (c, out) => {
  const n = src(c, noise(c, o.decay + 0.2));
  const bp = filt(c, "bandpass", o.freq || 1200, o.q || 1.2);
  const g = c.createGain(); g.gain.setValueAtTime(0, 0);
  const bursts = o.bursts || [0, 0.011, 0.022];
  bursts.forEach((t) => {
    g.gain.setValueAtTime(1, t);
    g.gain.exponentialRampToValueAtTime(0.15, t + 0.009);
  });
  const last = bursts[bursts.length - 1] + 0.009;
  g.gain.setValueAtTime(0.9, last);
  g.gain.exponentialRampToValueAtTime(0.0005, last + o.decay);
  n.connect(bp).connect(g).connect(shaper(c, 1.6)).connect(out);
});

const METAL = [2, 3, 4.16, 5.43, 6.79, 8.21];
const hat = (o) => render(o.decay + 0.1, (c, out) => {
  const mix = c.createGain(); mix.gain.value = 0.25;
  METAL.forEach((r) => osc(c, "square", (o.base || 40) * r).connect(mix));
  const bp = filt(c, "bandpass", o.bp || 10000, 0.8);
  const hp = filt(c, "highpass", o.hp || 7000);
  const g = gainEnv(c, 1, 0.001, o.decay);
  mix.connect(bp).connect(hp).connect(g).connect(out);
  if (o.noise) {
    const n = src(c, noise(c, o.decay + 0.05));
    n.connect(filt(c, "highpass", 8000)).connect(gainEnv(c, o.noise, 0.001, o.decay)).connect(out);
  }
});

const rim = (o) => render(0.12, (c, out) => {
  const t = osc(c, "triangle", o.freq || 1700);
  t.connect(gainEnv(c, 0.9, 0.0005, 0.03)).connect(filt(c, "highpass", 400)).connect(out);
  const s = osc(c, "sine", (o.freq || 1700) * 0.29);
  s.connect(gainEnv(c, 0.6, 0.0005, 0.04)).connect(out);
  src(c, noise(c, 0.02)).connect(filt(c, "bandpass", 3000, 2)).connect(gainEnv(c, 0.5, 0.0005, 0.01)).connect(out);
});

const cowbell = (o) => render(o.decay + 0.1, (c, out) => {
  const m = c.createGain(); m.gain.value = 0.5;
  osc(c, "square", o.f || 540).connect(m); osc(c, "square", (o.f || 540) * 1.48).connect(m);
  m.connect(filt(c, "bandpass", (o.f || 540) * 1.5, 3)).connect(gainEnv(c, 1, 0.001, o.decay)).connect(out);
});

const shaker = (o) => render(o.decay + 0.1, (c, out) => {
  const n = src(c, noise(c, o.decay + 0.1));
  n.connect(filt(c, "highpass", o.hp || 5500)).connect(gainEnv(c, 1, o.attack || 0.012, o.decay)).connect(out);
  if (o.jingle) {
    const m = c.createGain(); m.gain.value = 0.15;
    [5200, 7100, 9300, 11800].forEach((f) => osc(c, "square", f).connect(m));
    m.connect(filt(c, "highpass", 6000)).connect(gainEnv(c, o.jingle, 0.004, o.decay * 0.9)).connect(out);
  }
});

const tom = (o) => render(o.decay + 0.1, (c, out) => {
  const s = osc(c, "sine", o.f);
  s.frequency.setValueAtTime(o.f * 1.5, 0); s.frequency.exponentialRampToValueAtTime(o.f, 0.04);
  s.connect(gainEnv(c, 1, 0.001, o.decay)).connect(shaper(c, 1.3)).connect(out);
  src(c, noise(c, 0.03)).connect(filt(c, "bandpass", o.f * 4, 2)).connect(gainEnv(c, 0.25, 0.0005, 0.02)).connect(out);
});

const bass808 = (o) => render(o.decay + 0.2, (c, out) => {
  const s = osc(c, "sine", o.f);
  s.frequency.setValueAtTime(o.f * (o.drop || 2.2), 0);
  s.frequency.exponentialRampToValueAtTime(o.f, o.sweep || 0.07);
  if (o.glide) s.frequency.exponentialRampToValueAtTime(o.f * o.glide, o.decay * 0.9);
  const g = gainEnv(c, 1, 0.003, o.decay, 0, o.hold || 0.05);
  s.connect(g).connect(shaper(c, o.drive || 2.2)).connect(filt(c, "lowpass", 2200)).connect(out);
  if (o.click !== 0) src(c, noise(c, 0.01)).connect(filt(c, "highpass", 3000)).connect(gainEnv(c, 0.3, 0.0005, 0.006)).connect(out);
});

// Vinyl scratch: the speed of a "hand" moving the record drives pitch, filter and loudness.
const scratch = (o) => render(o.len || 0.55, (c, out) => {
  const len = o.len || 0.55, N = 256;
  const strokes = o.strokes || 2;
  const speed = new Float32Array(N), freq = new Float32Array(N), bpf = new Float32Array(N), amp = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const p = i / (N - 1);
    const v = Math.abs(Math.sin(p * Math.PI * strokes * 2)) ** 0.7;
    const fade = Math.min(1, (1 - p) * 8);
    speed[i] = v; freq[i] = (o.f || 110) + 520 * v; bpf[i] = 500 + 2600 * v; amp[i] = v * fade;
  }
  const saw = osc(c, "sawtooth", o.f || 110);
  saw.frequency.setValueCurveAtTime(freq, 0, len);
  const n = src(c, noise(c, len));
  const bp = filt(c, "bandpass", 1000, 1.5); bp.frequency.setValueCurveAtTime(bpf, 0, len);
  const g = c.createGain(); g.gain.setValueCurveAtTime(amp, 0, len);
  const ng = c.createGain(); ng.gain.value = 0.5;
  saw.connect(bp); n.connect(ng).connect(bp);
  bp.connect(g).connect(shaper(c, 2)).connect(out);
});

// Formant "vocal chop": a buzzing source pushed through vowel formants.
const VOWELS = {
  a: [800, 1150, 2900], e: [400, 1700, 2600], i: [300, 2300, 3000], o: [450, 800, 2830], u: [325, 700, 2530],
};
const vox = (o) => render(o.len + 0.1, (c, out) => {
  const len = o.len;
  const src1 = osc(c, "sawtooth", o.f);
  if (o.f2) src1.frequency.exponentialRampToValueAtTime(o.f2, len);
  const vib = osc(c, "sine", 5.5); const vg = c.createGain(); vg.gain.value = o.f * 0.012; vib.connect(vg).connect(src1.frequency);
  const pre = c.createGain(); pre.gain.value = 0.6; src1.connect(pre);
  const sum = c.createGain(); sum.gain.value = 1;
  const seq = o.vowels.map((v) => VOWELS[v]);
  [0, 1, 2].forEach((k) => {
    const f = filt(c, "bandpass", seq[0][k], [9, 11, 13][k]);
    seq.forEach((fv, idx) => f.frequency.linearRampToValueAtTime(fv[k], (len * idx) / Math.max(1, seq.length - 1) + 0.001));
    const g = c.createGain(); g.gain.value = [1, 0.6, 0.3][k];
    pre.connect(f).connect(g).connect(sum);
  });
  const env = gainEnv(c, 1, o.attack || 0.015, len * 0.6, 0, len * 0.35);
  sum.connect(env).connect(shaper(c, 1.4)).connect(out);
  if (o.breath) src(c, noise(c, 0.08)).connect(filt(c, "bandpass", 2500, 1)).connect(gainEnv(c, o.breath, 0.005, 0.05)).connect(out);
});

const mtof = (n) => 440 * 2 ** ((n - 69) / 12);

// Chords: "atmos" pads, keys and horn stabs.
const chord = (o) => render(o.len + 0.2, (c, out) => {
  const sum = c.createGain(); sum.gain.value = 0.5 / Math.sqrt(o.notes.length);
  o.notes.forEach((n) => {
    [-1, 1].forEach((d) => {
      const x = osc(c, o.wave || "sawtooth", mtof(n));
      x.detune.value = d * (o.detune ?? 8);
      x.connect(sum);
    });
    if (o.tine) { const t = osc(c, "sine", mtof(n) * 14); t.connect(gainEnv(c, 0.06, 0.001, 0.05)).connect(out); }
  });
  const lp = filt(c, "lowpass", o.cut || 1400, o.q || 1);
  if (o.sweep) lp.frequency.exponentialRampToValueAtTime(o.sweep, o.len);
  const env = gainEnv(c, 1, o.attack || 0.01, o.len * 0.7, 0, o.len * 0.3);
  sum.connect(lp).connect(env).connect(out);
  if (o.crackle) {
    const n = src(c, noise(c, o.len + 0.1));
    n.connect(filt(c, "bandpass", 3000, 0.5)).connect(gainEnv(c, o.crackle, 0.02, o.len)).connect(out);
  }
});

const laser = (o) => render(o.len + 0.05, (c, out) => {
  const s = osc(c, o.wave || "square", o.f0);
  s.frequency.exponentialRampToValueAtTime(o.f1, o.len);
  s.connect(filt(c, "lowpass", 4000)).connect(gainEnv(c, 0.7, 0.001, o.len)).connect(out);
});

const metal = (o) => render(o.decay + 0.1, (c, out) => {
  const car = osc(c, "sine", o.f);
  const mod = osc(c, "sine", o.f * (o.ratio || 1.41));
  const mg = c.createGain(); mg.gain.setValueAtTime(o.f * (o.index || 6), 0); mg.gain.exponentialRampToValueAtTime(1, o.decay);
  mod.connect(mg).connect(car.frequency);
  car.connect(gainEnv(c, 0.8, 0.001, o.decay)).connect(out);
});

const drone = (o) => render(o.len + 0.2, (c, out) => {
  const sum = c.createGain(); sum.gain.value = 0.25;
  o.notes.forEach((n, i) => { const x = osc(c, "sawtooth", mtof(n)); x.detune.value = (i % 2 ? 1 : -1) * 12; x.connect(sum); });
  const lp = filt(c, "lowpass", 300, 6);
  const lfo = osc(c, "sine", 0.7); const lg = c.createGain(); lg.gain.value = 500; lfo.connect(lg).connect(lp.frequency);
  sum.connect(lp).connect(gainEnv(c, 1, o.attack || 0.4, o.len * 0.6, 0, o.len * 0.3)).connect(out);
});

const vinyl = (o) => render(o.len, (c, out) => {
  const b = c.createBuffer(1, Math.ceil(o.len * SR), SR);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) {
    let x = (Math.random() * 2 - 1) * 0.02;
    if (Math.random() < 0.0009) x += (Math.random() * 2 - 1) * 0.9;
    d[i] = x;
  }
  const s = src(c, b);
  s.connect(filt(c, "bandpass", 2500, 0.4)).connect(gainEnv(c, 1, 0.05, o.len * 0.5, 0, o.len * 0.4)).connect(out);
  // a soft tonal bed
  const notes = o.notes || [57, 60, 64, 67];
  const bed = c.createGain(); bed.gain.value = 0.05;
  notes.forEach((n) => osc(c, "triangle", mtof(n)).connect(bed));
  bed.connect(filt(c, "lowpass", 900)).connect(gainEnv(c, 1, 0.3, o.len * 0.5, 0, o.len * 0.3)).connect(out);
});


// Ride cymbal: long metallic wash with a bell.
const ride = (o) => render(o.decay + 0.1, (c, out) => {
  const mix = c.createGain(); mix.gain.value = 0.2;
  METAL.forEach((r) => osc(c, "square", (o.base || 60) * r * 1.07).connect(mix));
  mix.connect(filt(c, "bandpass", 7000, 0.6)).connect(filt(c, "highpass", 4000)).connect(gainEnv(c, 0.8, 0.002, o.decay)).connect(out);
  const bell = osc(c, "sine", o.bell || 2400);
  bell.connect(gainEnv(c, 0.25, 0.001, 0.4)).connect(out);
  src(c, noise(c, o.decay)).connect(filt(c, "highpass", 9000)).connect(gainEnv(c, 0.15, 0.002, o.decay * 0.8)).connect(out);
});

// Plucked string (Karplus-Strong), for upright and finger bass.
function pluck(o) {
  const n = Math.ceil(o.len * SR), b = new AudioBuffer({ length: n, sampleRate: SR, numberOfChannels: 1 });
  const d = b.getChannelData(0), period = Math.round(SR / o.f), ring = new Float32Array(period);
  for (let i = 0; i < period; i++) ring[i] = (Math.random() * 2 - 1) * (o.dark ? 0.6 : 1);
  let k = 0, prev = 0;
  for (let i = 0; i < n; i++) {
    const x = ring[k];
    const y = (o.damp || 0.996) * (0.5 * (x + prev));
    prev = x; ring[k] = y; d[i] = x; k = (k + 1) % period;
  }
  const att = Math.floor(SR * 0.003);
  for (let i = 0; i < att; i++) d[i] *= i / att;
  // gentle low-pass for a round, thumby tone
  let lp = 0; for (let i = 0; i < n; i++) { lp += (o.tone || 0.25) * (d[i] - lp); d[i] = lp; }
  return Promise.resolve(b);
}

// A gliding whistle lead (the G-funk kind).
const whistle = (o) => render(o.len + 0.1, (c, out) => {
  const s = osc(c, "sine", o.f0);
  s.frequency.setValueAtTime(o.f0, 0); s.frequency.exponentialRampToValueAtTime(o.f1, o.glide || 0.12);
  const vib = osc(c, "sine", 6); const vg = c.createGain(); vg.gain.setValueAtTime(0, 0); vg.gain.linearRampToValueAtTime(o.f1 * 0.02, o.len * 0.5);
  vib.connect(vg).connect(s.frequency);
  s.connect(gainEnv(c, 0.8, 0.03, o.len * 0.5, 0, o.len * 0.4)).connect(out);
});

// Sliding 808 for drill: the pitch bends up or down after the hit.
const slide808 = (o) => render(o.decay + 0.2, (c, out) => {
  const s = osc(c, "sine", o.f);
  s.frequency.setValueAtTime(o.f * 2, 0);
  s.frequency.exponentialRampToValueAtTime(o.f, 0.05);
  s.frequency.setValueAtTime(o.f, o.at || 0.25);
  s.frequency.exponentialRampToValueAtTime(o.to, (o.at || 0.25) + 0.12);
  s.connect(gainEnv(c, 1, 0.003, o.decay, 0, 0.15)).connect(shaper(c, o.drive || 3)).connect(filt(c, "lowpass", 2500)).connect(out);
});

// Guiro scrape.
const guiro = (o) => render(o.len + 0.05, (c, out) => {
  const g = c.createGain(); g.gain.setValueAtTime(0, 0);
  const ticks = o.ticks || 9;
  for (let i = 0; i < ticks; i++) { const t = (i / ticks) * o.len; g.gain.setValueAtTime(0.9, t); g.gain.exponentialRampToValueAtTime(0.05, t + o.len / ticks * 0.8); }
  src(c, noise(c, o.len + 0.05)).connect(filt(c, "bandpass", 3500, 2)).connect(g).connect(out);
});


// ---------- electronic voices ----------

// Techno kick with a dark, filtered rumble tail.
const rumble = (o) => render(o.len + 0.2, (c, out) => {
  const g = gainEnv(c, 1, 0.002, o.decay || 0.35);
  const k = osc(c, "sine", o.f0 || 160);
  k.frequency.setValueAtTime(o.f0 || 160, 0); k.frequency.exponentialRampToValueAtTime(o.f1 || 48, 0.05);
  k.connect(g).connect(shaper(c, o.drive || 2.5)).connect(out);
  src(c, noise(c, 0.02)).connect(filt(c, "highpass", 3000)).connect(gainEnv(c, 0.5, 0.0005, 0.01)).connect(out);
  // rumble: a low sine and dark noise that swell in after the hit
  const r = osc(c, "sine", o.f1 || 48);
  const rg = c.createGain(); rg.gain.setValueAtTime(0, 0); rg.gain.linearRampToValueAtTime(o.rumble || 0.45, 0.08); rg.gain.exponentialRampToValueAtTime(0.001, o.len);
  r.connect(rg).connect(shaper(c, 3)).connect(out);
  const n = src(c, noise(c, o.len + 0.1, "brown"));
  const ng = c.createGain(); ng.gain.setValueAtTime(0, 0); ng.gain.linearRampToValueAtTime(o.rumble || 0.45, 0.1); ng.gain.exponentialRampToValueAtTime(0.001, o.len);
  n.connect(filt(c, "lowpass", 140, 4)).connect(ng).connect(out);
});

// 303-style acid note: saw through a resonant low-pass with a snappy envelope.
const acid = (o) => render(o.len + 0.05, (c, out) => {
  const s = osc(c, o.wave || "sawtooth", o.f);
  if (o.slide) { s.frequency.setValueAtTime(o.f * o.slide, 0); s.frequency.exponentialRampToValueAtTime(o.f, 0.08); }
  const lp = filt(c, "lowpass", o.cut || 300, o.q || 14);
  lp.frequency.setValueAtTime(o.peak || 3200, 0);
  lp.frequency.exponentialRampToValueAtTime(o.cut || 300, o.env || 0.18);
  s.connect(lp).connect(gainEnv(c, 0.8, 0.003, o.len * 0.6, 0, o.len * 0.3)).connect(shaper(c, o.drive || 2)).connect(out);
});

// Riser or down-sweep: noise through a band-pass that climbs (or falls).
const riser = (o) => render(o.len + 0.05, (c, out) => {
  const n = src(c, noise(c, o.len + 0.05));
  const bp = filt(c, "bandpass", o.from || 300, o.q || 3);
  bp.frequency.exponentialRampToValueAtTime(o.to || 9000, o.len);
  const g = c.createGain();
  if (o.down) { g.gain.setValueAtTime(1, 0); g.gain.exponentialRampToValueAtTime(0.001, o.len); }
  else { g.gain.setValueAtTime(0.0001, 0); g.gain.exponentialRampToValueAtTime(1, o.len * 0.95); g.gain.linearRampToValueAtTime(0, o.len); }
  n.connect(bp).connect(g).connect(out);
});

// A short arpeggio, as one sample.
const arp = (o) => render(o.step * o.notes.length + (o.tail || 0.4), (c, out) => {
  o.notes.forEach((n, i) => {
    const t = i * o.step;
    const x = osc(c, o.wave || "triangle", mtof(n), t, t + o.step * 3 + 0.3);
    if (o.fm) {
      const m = osc(c, "sine", mtof(n) * o.fm, t, t + o.step * 3 + 0.3);
      const mg = c.createGain(); mg.gain.setValueAtTime(mtof(n) * 2, t); mg.gain.exponentialRampToValueAtTime(1, t + 0.25);
      m.connect(mg).connect(x.frequency);
    }
    x.connect(filt(c, "lowpass", o.cut || 3000, o.q || 2)).connect(gainEnv(c, 0.6, 0.002, o.step * (o.gate || 2.5), t)).connect(out);
  });
});

// Electric-piano / FM bell chord: soft, glassy, with a tine.
const fmKeys = (o) => render(o.len + 0.2, (c, out) => {
  const sum = c.createGain(); sum.gain.value = 0.35 / Math.sqrt(o.notes.length);
  o.notes.forEach((n) => {
    const f = mtof(n);
    const car = osc(c, "sine", f), mod = osc(c, "sine", f * (o.ratio || 1));
    const mg = c.createGain(); mg.gain.setValueAtTime(f * (o.index || 1.6), 0); mg.gain.exponentialRampToValueAtTime(f * 0.05, o.len * 0.6);
    mod.connect(mg).connect(car.frequency);
    car.connect(sum);
    osc(c, "sine", f * 7.1).connect(gainEnv(c, 0.05, 0.001, 0.08)).connect(sum);
  });
  sum.connect(gainEnv(c, 1, 0.004, o.len * 0.8, 0, o.len * 0.15)).connect(out);
});

// Gritty square/saw bass with a filter punch.
const pulseBass = (o) => render(o.len + 0.05, (c, out) => {
  const m = c.createGain(); m.gain.value = 0.4;
  osc(c, "square", o.f).connect(m);
  const s2 = osc(c, "sawtooth", o.f); s2.detune.value = 9; s2.connect(m);
  const lp = filt(c, "lowpass", 200, o.q || 6);
  lp.frequency.setValueAtTime(o.peak || 1800, 0); lp.frequency.exponentialRampToValueAtTime(200, o.len * 0.6);
  m.connect(lp).connect(gainEnv(c, 1, 0.003, o.len * 0.7, 0, o.len * 0.2)).connect(shaper(c, o.drive || 3)).connect(out);
});

// ---------- buffer post-processing ----------

function normalize(buf, peak = 0.92) {
  let max = 0;
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > max) max = a; }
  }
  if (max > 0) {
    const k = peak / max;
    for (let ch = 0; ch < buf.numberOfChannels; ch++) { const d = buf.getChannelData(ch); for (let i = 0; i < d.length; i++) d[i] *= k; }
  }
  return buf;
}

// Dusty sampler character: lower sample rate, fewer bits, gentle low-pass, crackle.
function dust(buf, { bits = 12, down = 2, lp = 0.35, crackle = 0 } = {}) {
  const step = 2 / 2 ** bits;
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch);
    let hold = 0, y = 0;
    for (let i = 0; i < d.length; i++) {
      if (i % down === 0) hold = Math.round(d[i] / step) * step;
      y += lp * (hold - y);
      let x = y;
      if (crackle && Math.random() < crackle) x += (Math.random() * 2 - 1) * 0.25;
      d[i] = x;
    }
  }
  return buf;
}

function reverse(buf) {
  for (let ch = 0; ch < buf.numberOfChannels; ch++) buf.getChannelData(ch).reverse();
  return buf;
}

// ---------- kits ----------
// Pad order follows the LPD8: pads 1–4 on the bottom row, 5–8 on the top row.

export const KITS = [
  {
    id: "boombap", name: "Boom Bap",
    pads: [
      { name: "Kick", make: () => kick({ f0: 150, f1: 48, sweep: 0.07, decay: 0.45, click: 0.5, drive: 2.2, tone: 3500 }) },
      { name: "Snare", make: () => snare({ tone: 185, decay: 0.22, drive: 2.5, snap: 4200 }) },
      { name: "Clap", make: () => clap({ decay: 0.18, freq: 1100 }) },
      { name: "Hat", make: () => hat({ decay: 0.05, base: 40, noise: 0.3 }), choke: 1 },
      { name: "Open Hat", make: () => hat({ decay: 0.38, base: 40, noise: 0.25 }), choke: 1 },
      { name: "Rim", make: () => rim({ freq: 1650 }) },
      { name: "Scratch", make: () => scratch({ strokes: 2, f: 105 }) },
      { name: "Hey!", make: () => vox({ f: 210, f2: 170, len: 0.32, vowels: ["e", "i"], breath: 0.5 }) },
    ],
    post: (b) => dust(b, { bits: 12, down: 2, lp: 0.55 }),
  },
  {
    id: "oldschool", name: "Old School",
    pads: [
      { name: "808 Kick", make: () => kick({ f0: 120, f1: 45, sweep: 0.05, decay: 0.9, click: 0.2, drive: 1.4, hold: 0.05 }) },
      { name: "808 Snare", make: () => snare({ tone: 240, decay: 0.16, body: 0.8, noise: 0.7, hp: 1800, drive: 1.2 }) },
      { name: "Clap", make: () => clap({ decay: 0.25, freq: 1000, bursts: [0, 0.009, 0.018, 0.027] }) },
      { name: "Hat", make: () => hat({ decay: 0.04, base: 44 }), choke: 1 },
      { name: "Open Hat", make: () => hat({ decay: 0.5, base: 44 }), choke: 1 },
      { name: "Cowbell", make: () => cowbell({ f: 560, decay: 0.35 }) },
      { name: "Scratch", make: () => scratch({ strokes: 3, f: 120, len: 0.6 }) },
      { name: "Ahh", make: () => vox({ f: 160, len: 0.5, vowels: ["a", "a", "o"] }) },
    ],
  },
  {
    id: "lofi", name: "Lo-Fi",
    pads: [
      { name: "Dusty Kick", make: () => kick({ f0: 120, f1: 50, sweep: 0.06, decay: 0.35, click: 0.15, drive: 1.6, tone: 1500 }) },
      { name: "Soft Snare", make: () => snare({ tone: 170, decay: 0.2, noise: 0.6, hp: 900, snap: 2500, drive: 1.2 }) },
      { name: "Snap", make: () => clap({ decay: 0.06, freq: 1800, q: 2, bursts: [0] }) },
      { name: "Hat", make: () => hat({ decay: 0.035, base: 36, bp: 8000, hp: 6000 }), choke: 1 },
      { name: "Shaker", make: () => shaker({ decay: 0.12, attack: 0.025, hp: 4500 }) },
      { name: "Rim", make: () => rim({ freq: 1400 }) },
      { name: "Keys", make: () => chord({ notes: [53, 57, 60, 64, 67], wave: "sine", detune: 4, cut: 2500, len: 1.4, tine: true }) },
      { name: "Vinyl Bed", make: () => vinyl({ len: 3.5, notes: [55, 58, 62, 65] }) },
    ],
    post: (b) => dust(b, { bits: 10, down: 3, lp: 0.3, crackle: 0.0004 }),
  },
  {
    id: "trap", name: "Trap",
    pads: [
      { name: "Kick", make: () => kick({ f0: 190, f1: 52, sweep: 0.04, decay: 0.35, click: 0.7, drive: 3 }) },
      { name: "Snare", make: () => snare({ tone: 210, decay: 0.18, hp: 2000, snap: 6000, drive: 2 }) },
      { name: "Clap", make: () => clap({ decay: 0.3, freq: 1300, bursts: [0, 0.008, 0.016, 0.024] }) },
      { name: "Hat", make: () => hat({ decay: 0.03, base: 46, bp: 11000, hp: 8500 }), choke: 1 },
      { name: "Open Hat", make: () => hat({ decay: 0.3, base: 46, bp: 11000 }), choke: 1 },
      { name: "Perc", make: () => tom({ f: 420, decay: 0.12 }) },
      { name: "808", make: () => bass808({ f: mtof(31), decay: 1.8, drive: 3.5, glide: 0.94 }) },
      { name: "Yeah", make: () => vox({ f: 150, f2: 120, len: 0.42, vowels: ["i", "e", "a"], breath: 0.3 }) },
    ],
  },
  {
    id: "nineties", name: "90s",
    pads: [
      { name: "Heavy Kick", make: () => kick({ f0: 140, f1: 46, sweep: 0.08, decay: 0.55, click: 0.6, drive: 3, sub: 0.3, tone: 3000 }) },
      { name: "Fat Snare", make: () => snare({ tone: 175, decay: 0.3, body: 0.9, drive: 3, snap: 3500 }) },
      { name: "Clap", make: () => clap({ decay: 0.2, freq: 950 }) },
      { name: "Hat", make: () => hat({ decay: 0.06, base: 38, noise: 0.4 }), choke: 1 },
      { name: "Open Hat", make: () => hat({ decay: 0.45, base: 38, noise: 0.35 }), choke: 1 },
      { name: "Tambourine", make: () => shaker({ decay: 0.2, attack: 0.004, hp: 6000, jingle: 0.8 }) },
      { name: "Scratch", make: () => scratch({ strokes: 1.5, f: 95, len: 0.45 }) },
      { name: "Horn Stab", make: () => chord({ notes: [58, 62, 65, 70], cut: 2400, q: 2, sweep: 900, len: 0.45, attack: 0.012 }) },
    ],
    post: (b) => dust(b, { bits: 12, down: 2, lp: 0.6 }),
  },
  {
    id: "experimental", name: "Experimental",
    pads: [
      { name: "Glitch Kick", make: () => kick({ f0: 400, f1: 40, sweep: 0.02, decay: 0.3, click: 1, drive: 6 }) },
      { name: "Noise Snare", make: () => snare({ tone: 300, decay: 0.35, body: 0.3, noise: 1, hp: 600, drive: 5 }) },
      { name: "Metal", make: () => metal({ f: 320, ratio: 1.41, index: 8, decay: 0.6 }) },
      { name: "Crush Hat", make: () => hat({ decay: 0.07, base: 52, noise: 0.6 }), choke: 1, post: (b) => dust(b, { bits: 5, down: 6, lp: 0.9 }) },
      { name: "Laser", make: () => laser({ f0: 3200, f1: 90, len: 0.25 }) },
      { name: "Swell", make: () => chord({ notes: [48, 55, 63, 70], cut: 3000, len: 1.6, detune: 15 }), post: reverse },
      { name: "Robot", make: () => vox({ f: 90, f2: 240, len: 0.6, vowels: ["o", "u", "i", "a"] }), post: (b) => dust(b, { bits: 6, down: 4, lp: 0.8 }) },
      { name: "Drone", make: () => drone({ notes: [33, 40, 45], len: 4 }) },
    ],
  },
  {
    id: "jazz", name: "Jazz Dust",
    pads: [
      { name: "Soft Kick", make: () => kick({ f0: 110, f1: 52, sweep: 0.06, decay: 0.3, click: 0.1, drive: 1.2, tone: 1200 }) },
      { name: "Brush", make: () => shaker({ decay: 0.28, attack: 0.04, hp: 2500 }) },
      { name: "Rim", make: () => rim({ freq: 1500 }) },
      { name: "Hat", make: () => hat({ decay: 0.06, base: 34, bp: 7000, hp: 5500 }), choke: 1 },
      { name: "Ride", make: () => ride({ decay: 1.6, base: 58, bell: 2300 }) },
      { name: "Upright", make: () => pluck({ f: mtof(40), len: 1.2, damp: 0.995, tone: 0.18 }) },
      { name: "Piano Stab", make: () => chord({ notes: [51, 55, 58, 62, 65], wave: "triangle", detune: 3, cut: 2200, len: 1.1, tine: true }) },
      { name: "Sax Chop", make: () => vox({ f: 233, f2: 220, len: 0.45, vowels: ["o", "a"], breath: 0.4 }) },
    ],
    post: (b) => dust(b, { bits: 11, down: 3, lp: 0.33, crackle: 0.0003 }),
  },
  {
    id: "westcoast", name: "West Coast",
    pads: [
      { name: "Kick", make: () => kick({ f0: 130, f1: 46, sweep: 0.06, decay: 0.6, click: 0.3, drive: 1.6, sub: 0.25 }) },
      { name: "Snare", make: () => snare({ tone: 220, decay: 0.2, hp: 1600, snap: 5000, drive: 1.6 }) },
      { name: "Clap", make: () => clap({ decay: 0.22, freq: 1150, bursts: [0, 0.01, 0.02, 0.03] }) },
      { name: "Hat", make: () => hat({ decay: 0.045, base: 42 }), choke: 1 },
      { name: "Open Hat", make: () => hat({ decay: 0.4, base: 42 }), choke: 1 },
      { name: "Shaker", make: () => shaker({ decay: 0.09, attack: 0.01 }) },
      { name: "Whistle", make: () => whistle({ f0: mtof(76), f1: mtof(79), len: 0.9 }) },
      { name: "Funk Bass", make: () => bass808({ f: mtof(36), decay: 0.6, drive: 4, sweep: 0.02, drop: 1.3 }) },
    ],
  },
  {
    id: "drill", name: "Drill",
    pads: [
      { name: "Kick", make: () => kick({ f0: 200, f1: 55, sweep: 0.03, decay: 0.25, click: 0.8, drive: 3 }) },
      { name: "Snare", make: () => snare({ tone: 260, decay: 0.15, hp: 2500, snap: 7000, drive: 2.5 }) },
      { name: "Rim", make: () => rim({ freq: 1900 }) },
      { name: "Hat", make: () => hat({ decay: 0.025, base: 48, bp: 11500, hp: 9000 }), choke: 1 },
      { name: "Perc", make: () => tom({ f: 520, decay: 0.08 }) },
      { name: "808 Up", make: () => slide808({ f: mtof(30), to: mtof(37), decay: 1.4, at: 0.3 }) },
      { name: "808 Down", make: () => slide808({ f: mtof(37), to: mtof(30), decay: 1.4, at: 0.3 }) },
      { name: "Dark Pad", make: () => chord({ notes: [49, 52, 56, 61], cut: 900, len: 2.2, attack: 0.3, detune: 12 }) },
    ],
  },
  {
    id: "phonk", name: "Phonk",
    pads: [
      { name: "Kick", make: () => kick({ f0: 170, f1: 48, sweep: 0.05, decay: 0.4, click: 0.6, drive: 5 }) },
      { name: "Snare", make: () => snare({ tone: 200, decay: 0.2, drive: 4, snap: 4000 }) },
      { name: "Clap", make: () => clap({ decay: 0.18, freq: 1250 }) },
      { name: "Hat", make: () => hat({ decay: 0.04, base: 44, noise: 0.4 }), choke: 1 },
      { name: "Cowbell", make: () => cowbell({ f: 587, decay: 0.45 }) },
      { name: "Cowbell Lo", make: () => cowbell({ f: 440, decay: 0.45 }) },
      { name: "Distorted 808", make: () => bass808({ f: mtof(33), decay: 1.2, drive: 7 }) },
      { name: "Memphis Vox", make: () => vox({ f: 95, f2: 85, len: 0.55, vowels: ["o", "u"], breath: 0.3 }) },
    ],
    post: (b) => dust(b, { bits: 9, down: 3, lp: 0.6 }),
  },
  {
    id: "neosoul", name: "Neo Soul",
    pads: [
      { name: "Kick", make: () => kick({ f0: 115, f1: 50, sweep: 0.07, decay: 0.4, click: 0.2, drive: 1.5, tone: 1800 }) },
      { name: "Snare", make: () => snare({ tone: 180, decay: 0.24, noise: 0.7, hp: 1000, snap: 3000, drive: 1.4 }) },
      { name: "Rim", make: () => rim({ freq: 1550 }) },
      { name: "Hat", make: () => hat({ decay: 0.05, base: 36, bp: 8500, noise: 0.2 }), choke: 1 },
      { name: "Shaker", make: () => shaker({ decay: 0.14, attack: 0.03, hp: 4500 }) },
      { name: "Keys Maj9", make: () => chord({ notes: [53, 57, 60, 64, 67], wave: "sine", detune: 5, cut: 2600, len: 1.6, tine: true }) },
      { name: "Keys Min9", make: () => chord({ notes: [50, 53, 57, 60, 64], wave: "sine", detune: 5, cut: 2600, len: 1.6, tine: true }) },
      { name: "Finger Bass", make: () => pluck({ f: mtof(38), len: 1, damp: 0.993, tone: 0.2 }) },
    ],
    post: (b) => dust(b, { bits: 12, down: 2, lp: 0.45 }),
  },
  {
    id: "dembow", name: "Dembow",
    pads: [
      { name: "Kick", make: () => kick({ f0: 160, f1: 50, sweep: 0.04, decay: 0.35, click: 0.5, drive: 2 }) },
      { name: "Snare", make: () => snare({ tone: 230, decay: 0.14, hp: 1800, snap: 5500, drive: 1.8 }) },
      { name: "Clap", make: () => clap({ decay: 0.15, freq: 1300 }) },
      { name: "Hat", make: () => hat({ decay: 0.04, base: 44 }), choke: 1 },
      { name: "Timbal Hi", make: () => tom({ f: 380, decay: 0.18 }) },
      { name: "Timbal Lo", make: () => tom({ f: 260, decay: 0.22 }) },
      { name: "Guiro", make: () => guiro({ len: 0.22 }) },
      { name: "Bass", make: () => bass808({ f: mtof(35), decay: 0.7, drive: 2.5 }) },
    ],
  },
  // ---------- electronic and techno ----------
  {
    id: "warehouse", name: "Warehouse",
    pads: [
      { name: "Rumble Kick", make: () => rumble({ f0: 170, f1: 47, decay: 0.32, len: 0.9, rumble: 0.5, drive: 3 }) },
      { name: "Clap", make: () => clap({ decay: 0.25, freq: 1400, bursts: [0, 0.008, 0.016, 0.024] }) },
      { name: "Hat", make: () => hat({ decay: 0.035, base: 46, noise: 0.3 }), choke: 1 },
      { name: "Open Hat", make: () => hat({ decay: 0.28, base: 46, noise: 0.3 }), choke: 1 },
      { name: "Ride", make: () => ride({ decay: 1.2, base: 64, bell: 2800 }) },
      { name: "Rim", make: () => rim({ freq: 1800 }) },
      { name: "Acid", make: () => acid({ f: mtof(36), len: 0.3, q: 16, peak: 3500 }) },
      { name: "Riser", make: () => riser({ len: 2, from: 300, to: 9000 }) },
    ],
  },
  {
    id: "peaktime", name: "Peak Time",
    pads: [
      { name: "Kick", make: () => kick({ f0: 200, f1: 50, sweep: 0.04, decay: 0.42, click: 0.8, drive: 4, sub: 0.3 }) },
      { name: "Clap", make: () => clap({ decay: 0.3, freq: 1250, bursts: [0, 0.01, 0.02, 0.03] }) },
      { name: "Hat", make: () => hat({ decay: 0.04, base: 48, bp: 11000 }), choke: 1 },
      { name: "Open Hat", make: () => hat({ decay: 0.32, base: 48, bp: 11000 }), choke: 1 },
      { name: "Shaker", make: () => shaker({ decay: 0.08, attack: 0.008, hp: 6000 }) },
      { name: "Stab", make: () => chord({ notes: [57, 60, 64, 67], cut: 5000, sweep: 400, len: 0.35, q: 4, detune: 14 }) },
      { name: "Sub", make: () => bass808({ f: mtof(33), decay: 0.5, drive: 2, drop: 1.4 }) },
      { name: "Down Sweep", make: () => riser({ len: 1.5, from: 9000, to: 200, down: true }) },
    ],
  },
  {
    id: "dubtechno", name: "Dub Techno",
    pads: [
      { name: "Soft Kick", make: () => kick({ f0: 120, f1: 46, sweep: 0.06, decay: 0.45, click: 0.1, drive: 1.4, tone: 1500 }) },
      { name: "Rim", make: () => rim({ freq: 1300 }) },
      { name: "Hat", make: () => hat({ decay: 0.05, base: 36, bp: 7500, hp: 5000 }), choke: 1 },
      { name: "Shaker", make: () => shaker({ decay: 0.16, attack: 0.03, hp: 3500 }) },
      { name: "Dub Chord", make: () => chord({ notes: [57, 60, 64, 67], cut: 1600, sweep: 500, len: 0.5, q: 6, detune: 8 }) },
      { name: "Dub Chord Lo", make: () => chord({ notes: [52, 55, 59, 62], cut: 1400, sweep: 450, len: 0.5, q: 6, detune: 8 }) },
      { name: "Sub", make: () => bass808({ f: mtof(33), decay: 0.9, drive: 1.3, drop: 1.2, click: 0 }) },
      { name: "Hiss Bed", make: () => vinyl({ len: 3.5, notes: [45, 52, 57, 60] }) },
    ],
    post: (b) => dust(b, { bits: 14, down: 1, lp: 0.5 }),
  },
  {
    id: "minimal", name: "Minimal",
    pads: [
      { name: "Click Kick", make: () => kick({ f0: 220, f1: 55, sweep: 0.02, decay: 0.2, click: 1, drive: 2 }) },
      { name: "Snap", make: () => clap({ decay: 0.05, freq: 2200, q: 3, bursts: [0] }) },
      { name: "Tick", make: () => hat({ decay: 0.015, base: 52, bp: 12000, hp: 9000 }), choke: 1 },
      { name: "Open Hat", make: () => hat({ decay: 0.18, base: 52, bp: 12000 }), choke: 1 },
      { name: "Wood", make: () => rim({ freq: 2600 }) },
      { name: "Bleep", make: () => arp({ notes: [84], step: 0.06, wave: "sine", gate: 1.5, tail: 0.1 }) },
      { name: "Tom", make: () => tom({ f: 180, decay: 0.25 }) },
      { name: "Sub Blip", make: () => bass808({ f: mtof(38), decay: 0.25, drive: 1.5, drop: 1.6 }) },
    ],
  },
  {
    id: "cosmic", name: "Cosmic Jazz",
    pads: [
      { name: "Soft Kick", make: () => kick({ f0: 110, f1: 50, sweep: 0.06, decay: 0.35, click: 0.1, drive: 1.2, tone: 1400 }) },
      { name: "Brush", make: () => shaker({ decay: 0.3, attack: 0.05, hp: 2500 }) },
      { name: "Rim", make: () => rim({ freq: 1450 }) },
      { name: "Hat", make: () => hat({ decay: 0.05, base: 34, bp: 7000, hp: 5000 }), choke: 1 },
      { name: "FM Keys", make: () => fmKeys({ notes: [53, 57, 60, 64, 69], len: 2.2, ratio: 1, index: 1.4 }) },
      { name: "Harp Arp", make: () => arp({ notes: [65, 69, 72, 76, 79, 84], step: 0.07, wave: "triangle", fm: 2, tail: 1.2, cut: 5000 }) },
      { name: "Modular Bell", make: () => metal({ f: 660, ratio: 3.5, index: 2, decay: 1.4 }) },
      { name: "Strings", make: () => chord({ notes: [53, 60, 64, 69], cut: 2200, len: 3, attack: 0.6, detune: 10 }) },
    ],
    post: (b) => dust(b, { bits: 14, down: 1, lp: 0.7, crackle: 0.00015 }),
  },
  {
    id: "euphoric", name: "Euphoric",
    pads: [
      { name: "Break Kick", make: () => kick({ f0: 150, f1: 50, sweep: 0.05, decay: 0.38, click: 0.6, drive: 2.5 }) },
      { name: "Break Snare", make: () => snare({ tone: 200, decay: 0.24, drive: 3, snap: 4800 }) },
      { name: "Hat", make: () => hat({ decay: 0.045, base: 44, noise: 0.35 }), choke: 1 },
      { name: "Open Hat", make: () => hat({ decay: 0.3, base: 44, noise: 0.35 }), choke: 1 },
      { name: "Glow Stab", make: () => chord({ notes: [56, 60, 63, 67, 72], cut: 3500, sweep: 900, len: 0.9, q: 3, detune: 18 }) },
      { name: "Choir", make: () => vox({ f: 220, f2: 220, len: 1.4, vowels: ["a", "o", "a"], attack: 0.15 }) },
      { name: "Sub", make: () => bass808({ f: mtof(32), decay: 0.8, drive: 1.6, drop: 1.3 }) },
      { name: "Arp", make: () => arp({ notes: [68, 72, 75, 79, 75, 72], step: 0.09, wave: "sawtooth", cut: 2200, q: 5, tail: 0.6 }) },
    ],
  },
  {
    id: "modular", name: "Modular Grit",
    pads: [
      { name: "Dist Kick", make: () => kick({ f0: 180, f1: 44, sweep: 0.05, decay: 0.4, click: 0.9, drive: 8 }) },
      { name: "Noise Snare", make: () => snare({ tone: 280, decay: 0.3, body: 0.4, noise: 1, hp: 500, drive: 6 }) },
      { name: "Metal", make: () => metal({ f: 410, ratio: 1.73, index: 9, decay: 0.5 }) },
      { name: "Crush Hat", make: () => hat({ decay: 0.06, base: 50, noise: 0.5 }), choke: 1, post: (b) => dust(b, { bits: 6, down: 5, lp: 0.9 }) },
      { name: "Pulse", make: () => pulseBass({ f: mtof(45), len: 0.25, peak: 4000, q: 9, drive: 5 }) },
      { name: "Swell", make: () => chord({ notes: [45, 52, 59, 64], cut: 4000, len: 2.2, detune: 25, q: 2 }), post: reverse },
      { name: "Grit Bass", make: () => pulseBass({ f: mtof(33), len: 0.6, peak: 1500, drive: 6 }) },
      { name: "Drone", make: () => drone({ notes: [33, 40, 47, 52], len: 4.5 }) },
    ],
  },
  {
    id: "acidhouse", name: "Acid House",
    pads: [
      { name: "808 Kick", make: () => kick({ f0: 130, f1: 47, sweep: 0.05, decay: 0.6, click: 0.3, drive: 1.8 }) },
      { name: "Clap", make: () => clap({ decay: 0.22, freq: 1150, bursts: [0, 0.009, 0.018, 0.027] }) },
      { name: "Hat", make: () => hat({ decay: 0.04, base: 44 }), choke: 1 },
      { name: "Open Hat", make: () => hat({ decay: 0.35, base: 44 }), choke: 1 },
      { name: "Cowbell", make: () => cowbell({ f: 560, decay: 0.3 }) },
      { name: "Acid Hi", make: () => acid({ f: mtof(48), len: 0.25, q: 18, peak: 4200, slide: 0.5 }) },
      { name: "Acid Lo", make: () => acid({ f: mtof(36), len: 0.35, q: 16, peak: 2600 }) },
      { name: "House Piano", make: () => chord({ notes: [57, 61, 64, 68], wave: "triangle", detune: 4, cut: 4000, len: 0.8, tine: true }) },
    ],
  },
  {
    id: "electro", name: "Electro",
    pads: [
      { name: "808 Kick", make: () => kick({ f0: 140, f1: 45, sweep: 0.05, decay: 0.8, click: 0.25, drive: 1.6 }) },
      { name: "Electro Snare", make: () => snare({ tone: 250, decay: 0.15, body: 0.9, noise: 0.6, hp: 2200, drive: 1.6 }) },
      { name: "Clap", make: () => clap({ decay: 0.2, freq: 1200 }) },
      { name: "Hat", make: () => hat({ decay: 0.03, base: 46 }), choke: 1 },
      { name: "Cowbell", make: () => cowbell({ f: 540, decay: 0.25 }) },
      { name: "Zap", make: () => laser({ f0: 2400, f1: 120, len: 0.18, wave: "sawtooth" }) },
      { name: "Robot", make: () => vox({ f: 110, f2: 110, len: 0.4, vowels: ["e", "o"] }), post: (b) => dust(b, { bits: 7, down: 3, lp: 0.9 }) },
      { name: "Bass", make: () => pulseBass({ f: mtof(33), len: 0.4, peak: 1200, q: 4, drive: 2.5 }) },
    ],
  },
  {
    id: "idm", name: "Glitch IDM",
    pads: [
      { name: "Glitch Kick", make: () => kick({ f0: 500, f1: 45, sweep: 0.015, decay: 0.22, click: 1, drive: 5 }), post: (b) => dust(b, { bits: 8, down: 2, lp: 0.95 }) },
      { name: "Crush Snare", make: () => snare({ tone: 320, decay: 0.12, body: 0.4, noise: 1, hp: 1500, drive: 3 }), post: (b) => dust(b, { bits: 5, down: 4, lp: 0.9 }) },
      { name: "Click", make: () => rim({ freq: 3200 }) },
      { name: "Micro Hat", make: () => hat({ decay: 0.012, base: 60, bp: 13000, hp: 10000 }), choke: 1 },
      { name: "Bleep Arp", make: () => arp({ notes: [84, 91, 79, 96, 86], step: 0.045, wave: "sine", gate: 1.2, tail: 0.15 }) },
      { name: "Grain Vox", make: () => vox({ f: 300, f2: 180, len: 0.35, vowels: ["i", "a", "u"] }), post: (b) => dust(b, { bits: 6, down: 6, lp: 0.8 }) },
      { name: "Reverse", make: () => fmKeys({ notes: [62, 66, 69, 73], len: 1.4, index: 3 }), post: reverse },
      { name: "Drone", make: () => drone({ notes: [38, 45, 50], len: 4 }) },
    ],
  },
];


export async function renderKit(kit) {
  const bufs = await Promise.all(kit.pads.map(async (p) => {
    let b = await p.make();
    if (p.post) b = p.post(b);
    if (kit.post) b = kit.post(b);
    return normalize(b);
  }));
  return bufs;
}

export const PAD_COLORS = ["#ff6a2b", "#ffb81f", "#ff4f7b", "#47d6a4", "#4aa8ff", "#b58cff", "#ff8fb1", "#c6e65a"];
