// Royal Akai — audio engine.
// Voices: AudioBufferSource -> per-voice gain -> shared FX chain.
// Chain: drive (parallel) -> bitcrusher -> high-pass -> low-pass/resonance -> master,
// with reverb and tempo-synced delay sends taken after the filters.

const CRUSHER = `
class Crusher extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'bits', defaultValue: 16, minValue: 1, maxValue: 16, automationRate: 'k-rate' },
      { name: 'down', defaultValue: 1, minValue: 1, maxValue: 64, automationRate: 'k-rate' },
      { name: 'mix', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
    ];
  }
  constructor() { super(); this.hold = [0, 0]; this.count = [0, 0]; }
  process(inputs, outputs, p) {
    const inp = inputs[0], out = outputs[0];
    if (!inp || !inp.length) return true;
    const mix = p.mix[0], down = p.down[0], step = Math.pow(0.5, p.bits[0] - 1);
    for (let ch = 0; ch < out.length; ch++) {
      const x = inp[ch] || inp[0], y = out[ch];
      if (mix <= 0.0001) { y.set(x); continue; }
      let h = this.hold[ch] || 0, c = this.count[ch] || 0;
      for (let n = 0; n < y.length; n++) {
        if (c <= 0) { h = Math.round(x[n] / step) * step; c += down; }
        c -= 1;
        y[n] = x[n] * (1 - mix) + h * mix;
      }
      this.hold[ch] = h; this.count[ch] = c;
    }
    return true;
  }
}
registerProcessor('crusher', Crusher);
`;

export const PARAMS = {
  cutoff: { label: "Filter", fmt: (v) => hz(cutoffHz(v)), def: 1 },
  res: { label: "Reso", fmt: (v) => (v * 100).toFixed(0), def: 0.1 },
  reverb: { label: "Reverb", fmt: pct, def: 0.15 },
  delay: { label: "Delay", fmt: pct, def: 0 },
  pitch: { label: "Pitch", fmt: (v) => { const s = semis(v); return (s > 0 ? "+" : "") + s + "st"; }, def: 0.5, pad: true },
  start: { label: "Start", fmt: pct, def: 0, pad: true },
  decay: { label: "Decay", fmt: pct, def: 1, pad: true },
  volume: { label: "Volume", fmt: pct, def: 0.8 },
  hp: { label: "Hi-pass", fmt: (v) => (v < 0.01 ? "OFF" : hz(hpHz(v))), def: 0 },
  drive: { label: "Drive", fmt: pct, def: 0 },
  crush: { label: "Crush", fmt: (v) => (v < 0.01 ? "OFF" : (16 - Math.round(v * 12)) + "bit"), def: 0 },
  delayfb: { label: "Echo FB", fmt: pct, def: 0.4 },
  swing: { label: "Swing", fmt: (v) => Math.round(50 + v * 25) + "%", def: 0 },
  bpm: { label: "Tempo", fmt: (v) => bpmOf(v) + "", def: (90 - 60) / 120 },
};

export const cutoffHz = (v) => 40 * Math.pow(2, v * 9);
export const hpHz = (v) => 20 * Math.pow(2, v * 8.6);
export const semis = (v) => Math.round((v - 0.5) * 24);
export const bpmOf = (v) => Math.round(60 + v * 120);
function pct(v) { return Math.round(v * 100) + "%"; }
function hz(f) { return f >= 1000 ? (f / 1000).toFixed(f >= 10000 ? 0 : 1) + "k" : Math.round(f) + ""; }

export class Engine {
  constructor() {
    this.ctx = null;
    this.buffers = new Array(8).fill(null);
    this.chokes = new Array(8).fill(null);
    this.pad = Array.from({ length: 8 }, () => ({ pitch: 0.5, start: 0, decay: 1 }));
    this.global = {};
    for (const k in PARAMS) if (!PARAMS[k].pad) this.global[k] = PARAMS[k].def;
    this.voices = [];
    this.bpm = 90;
  }

  async init() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    try { this.ctx = new AC({ latencyHint: "interactive" }); } catch { this.ctx = new AC(); }
    // Let Web Audio play with the iPhone's silent switch on (Safari 16.4+).
    try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch {}
    const c = this.ctx;

    this.input = c.createGain();
    // drive, in parallel so it can be blended in without clicks
    this.dry = c.createGain();
    this.pre = c.createGain();
    this.shaper = c.createWaveShaper();
    const n = 2048, curve = new Float32Array(n);
    for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; curve[i] = Math.tanh(3 * x) / Math.tanh(3); }
    this.shaper.curve = curve; this.shaper.oversample = "2x";
    this.wet = c.createGain();
    this.sum = c.createGain();
    this.input.connect(this.dry).connect(this.sum);
    this.input.connect(this.pre).connect(this.shaper).connect(this.wet).connect(this.sum);

    this.hp = c.createBiquadFilter(); this.hp.type = "highpass"; this.hp.Q.value = 0.7;
    this.lp = c.createBiquadFilter(); this.lp.type = "lowpass";
    this.post = c.createGain();
    this.master = c.createGain();
    this.comp = c.createDynamicsCompressor();
    this.comp.threshold.value = -8; this.comp.knee.value = 6; this.comp.ratio.value = 8;
    this.comp.attack.value = 0.002; this.comp.release.value = 0.12;

    // crusher (falls back to a straight wire if AudioWorklet is missing)
    this.crusher = null;
    try {
      const url = URL.createObjectURL(new Blob([CRUSHER], { type: "application/javascript" }));
      await c.audioWorklet.addModule(url);
      this.crusher = new AudioWorkletNode(c, "crusher", { outputChannelCount: [2] });
    } catch (e) { console.warn("crusher off", e); }
    if (this.crusher) this.sum.connect(this.crusher).connect(this.hp); else this.sum.connect(this.hp);
    // out: after the limiter, or straight from the master when the limiter is off. Takes record from here.
    this.out = c.createGain();
    this.out.connect(c.destination);
    this.comp.connect(this.out);
    this.hp.connect(this.lp).connect(this.post).connect(this.master);
    this.setLimiter(this.limiter ?? true);

    // reverb
    this.revSend = c.createGain();
    this.conv = c.createConvolver();
    this.conv.buffer = this.impulse(2.6);
    this.post.connect(this.revSend).connect(this.conv).connect(this.master);

    // delay, synced to tempo (dotted eighth), with a darker repeat each time
    this.dlySend = c.createGain();
    this.dly = c.createDelay(2);
    this.fb = c.createGain();
    this.dlyTone = c.createBiquadFilter(); this.dlyTone.type = "lowpass"; this.dlyTone.frequency.value = 3200;
    this.post.connect(this.dlySend).connect(this.dly).connect(this.dlyTone).connect(this.fb).connect(this.dly);
    this.dlyTone.connect(this.master);

    for (const k in this.global) this.set(k, this.global[k], true);
    this.setBpm(this.bpm);
  }

  impulse(sec) {
    const c = this.ctx, len = Math.floor(c.sampleRate * sec), b = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch); let y = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        y += 0.45 * ((Math.random() * 2 - 1) - y); // darken the tail a little
        d[i] = y * Math.pow(1 - t, 3.2) * (i < 200 ? i / 200 : 1);
      }
    }
    return b;
  }

  resume() {
    if (!this.ctx) return;
    if (this.ctx.state !== "running") this.ctx.resume();
    // iOS sometimes needs a sound to start inside the tap that unlocks audio
    if (!this.unlocked) {
      const s = this.ctx.createBufferSource(); s.buffer = this.ctx.createBuffer(1, 1, 22050);
      s.connect(this.ctx.destination); s.start(0); this.unlocked = true;
    }
  }

  ramp(param, value) {
    const t = this.ctx.currentTime;
    param.cancelScheduledValues(t);
    param.setTargetAtTime(value, t, 0.015);
  }

  // v is always 0..1
  set(key, v, now = false) {
    if (PARAMS[key]?.pad) return;
    this.global[key] = v;
    if (!this.ctx) return;
    const r = now ? (p, x) => { p.value = x; } : (p, x) => this.ramp(p, x);
    switch (key) {
      case "cutoff": r(this.lp.frequency, Math.min(cutoffHz(v), this.ctx.sampleRate / 2 - 100)); break;
      case "res": r(this.lp.Q, 0.5 + v * v * 18); break;
      case "reverb": r(this.revSend.gain, v * 1.1); break;
      case "delay": r(this.dlySend.gain, v * 0.9); break;
      case "delayfb": r(this.fb.gain, v * 0.82); break;
      case "volume": r(this.master.gain, v * v * 1.3); break;
      case "hp": r(this.hp.frequency, v < 0.01 ? 10 : hpHz(v)); break;
      case "drive": r(this.pre.gain, 1 + v * 14); r(this.wet.gain, v * 0.6); r(this.dry.gain, 1 - v * 0.6); break;
      case "crush":
        if (this.crusher) {
          const P = this.crusher.parameters;
          P.get("mix").value = Math.min(1, v * 5);
          P.get("bits").value = 16 - v * 12;
          P.get("down").value = 1 + Math.round(v * v * 20);
        }
        break;
    }
  }

  setPad(i, key, v) { this.pad[i][key] = v; }

  setBpm(bpm) {
    this.bpm = bpm;
    if (this.ctx) this.ramp(this.dly.delayTime, Math.min(1.9, (60 / bpm) * 0.75));
  }

  // vel is 0..1. when is AudioContext time (0 = now).
  setLimiter(on) {
    this.limiter = !!on;
    if (!this.master) return;
    try { this.master.disconnect(); } catch {}
    this.master.connect(on ? this.comp : this.out);
  }

  play(i, vel = 0.8, when = 0) {
    const c = this.ctx, buf = this.buffers[i];
    if (!c || !buf) return;
    const t = Math.max(when, c.currentTime);
    const p = this.pad[i];
    const rate = Math.pow(2, semis(p.pitch) / 12);
    const offset = p.start * buf.duration * 0.92;
    const natural = (buf.duration - offset) / rate;
    const len = p.decay >= 0.995 ? natural : Math.max(0.02, natural * (0.03 + 0.97 * p.decay * p.decay));

    // choke group (closed hat cuts the open hat)
    if (this.chokes[i] != null) {
      for (const v of this.voices) {
        if (v.pad !== i && this.chokes[v.pad] === this.chokes[i] && v.end > t) this.fade(v, t);
      }
    }

    const s = c.createBufferSource(); s.buffer = buf; s.playbackRate.value = rate;
    const g = c.createGain();
    const amp = 0.08 + 0.92 * Math.pow(vel, 1.5);
    if (offset > 0) { g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(amp, t + 0.003); }
    else g.gain.setValueAtTime(amp, t);
    if (len < natural) {
      g.gain.setValueAtTime(amp, t + len * 0.25);
      g.gain.exponentialRampToValueAtTime(0.0008, t + len);
    }
    s.connect(g).connect(this.input);
    s.start(t, offset);
    const end = t + Math.min(len, natural) + 0.02;
    s.stop(end);
    this.onNote?.(i, vel, t);
    const voice = { pad: i, s, g, end };
    s.onended = () => { const k = this.voices.indexOf(voice); if (k >= 0) this.voices.splice(k, 1); g.disconnect(); };
    this.voices.push(voice);
    // keep the voice count sane on fast rolls
    if (this.voices.length > 48) this.fade(this.voices[0], c.currentTime);
  }

  fade(v, t) {
    try {
      v.g.gain.cancelScheduledValues(t);
      v.g.gain.setTargetAtTime(0, t, 0.008);
      v.s.stop(t + 0.06);
      v.end = t;
    } catch {}
  }
}
