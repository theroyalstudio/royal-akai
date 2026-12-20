// Royal Akai — 16-step sequencer on the audio clock (look-ahead scheduling).

const STEPS = 16, TRACKS = 8;

export function emptyPattern() {
  return { vel: Array.from({ length: TRACKS }, () => new Array(STEPS).fill(0)), off: Array.from({ length: TRACKS }, () => new Array(STEPS).fill(0)) };
}

function demo() {
  const p = emptyPattern();
  const put = (t, steps, v = 0.85) => steps.forEach((s) => (p.vel[t][s] = v));
  put(0, [0, 7, 10]);            // kick
  p.vel[0][10] = 0.7;
  put(1, [4, 12], 0.95);         // snare
  put(3, [0, 2, 4, 6, 8, 10, 12], 0.6); // hats
  p.vel[3][2] = 0.4; p.vel[3][6] = 0.4; p.vel[3][10] = 0.4;
  put(4, [14], 0.55);            // open hat
  put(5, [15], 0.5);
  return p;
}

export class Seq {
  constructor(engine, onStep) {
    this.e = engine;
    this.onStep = onStep;
    this.bpm = 90;
    this.swing = 0;      // 0..1 => 50%..75%
    this.patterns = [demo(), emptyPattern(), emptyPattern(), emptyPattern()];
    this.cur = 0;
    this.playing = false;
    this.rec = false;
    this.quant = true;
    this.step = 0;
    this.queue = [];
    this.skip = null;
    this.muted = new Array(TRACKS).fill(false);
    this.chain = false;   // play the patterns that have notes, one bar each, in order
    this.onBar = null;
  }

  empty(i) { return this.patterns[i].vel.every((r) => r.every((v) => !v)); }
  chainList() { const l = [0, 1, 2, 3].filter((i) => !this.empty(i)); return l.length ? l : [this.cur]; }

  get pat() { return this.patterns[this.cur]; }
  get stepDur() { return 60 / this.bpm / 4; }
  swingDelay(step) { return step % 2 ? this.swing * 0.5 * this.stepDur : 0; }

  toggle(t, s, v = 0.85) { this.pat.vel[t][s] = this.pat.vel[t][s] ? 0 : v; this.pat.off[t][s] = 0; }

  // at / step: start on a given audio-clock time and step (used to lock to a song)
  start(at, step = 0) {
    if (this.playing) return;
    const c = this.e.ctx; if (!c) return;
    this.playing = true;
    this.step = step % 16;
    this.bars = 0;
    if (this.chain) this.cur = this.chainList()[0];
    this.nextTime = at ?? c.currentTime + 0.05;
    this.queue = [];
    this.timer = setInterval(() => this.tick(), 20);
    this.tick();
  }

  stop() {
    this.playing = false;
    clearInterval(this.timer);
    this.queue = [];
    this.onStep(-1);
  }

  tick() {
    const c = this.e.ctx;
    // if the app was paused in the background, don't machine-gun the missed steps
    if (this.nextTime < c.currentTime - 0.2) this.nextTime = c.currentTime + 0.02;
    while (this.nextTime < c.currentTime + 0.12) {
      this.schedule(this.step, this.nextTime);
      this.nextTime += this.stepDur;
      this.step = (this.step + 1) % STEPS;
      if (this.step === 0) {
        this.bars = (this.bars || 0) + 1;
        if (this.chain) {
          const l = this.chainList();
          const k = l.indexOf(this.cur);
          this.cur = l[(k + 1) % l.length];
        }
        this.onBar?.(this.bars);
      }
    }
  }

  schedule(step, t) {
    const tt = t + this.swingDelay(step);
    const p = this.pat;
    for (let tr = 0; tr < TRACKS; tr++) {
      const v = p.vel[tr][step];
      if (!v || this.muted[tr]) continue;
      if (this.skip && this.skip.t === tr && this.skip.s === step && tt < this.skip.until) { this.skip = null; continue; }
      this.e.play(tr, v, Math.max(this.e.ctx.currentTime, tt + p.off[tr][step] * this.stepDur));
    }
    this.queue.push({ step, time: tt });
  }

  // called every animation frame: returns the step that is sounding now
  poll() {
    const c = this.e.ctx; if (!c || !this.playing) return;
    const now = c.currentTime - (c.outputLatency || 0);
    while (this.queue.length && this.queue[0].time <= now) {
      const q = this.queue.shift();
      this.lastStep = q;
      this.onStep(q.step);
    }
  }

  // live pad hit while recording
  record(track, vel) {
    if (!this.playing || !this.rec || !this.lastStep) return;
    const c = this.e.ctx;
    const now = c.currentTime - (c.outputLatency || 0) * 0.5;
    let pos = this.lastStep.step + (now - this.lastStep.time) / this.stepDur;
    let s = Math.round(pos);
    const off = pos - s;
    s = ((s % STEPS) + STEPS) % STEPS;
    this.pat.vel[track][s] = Math.max(0.15, vel);
    this.pat.off[track][s] = this.quant ? 0 : off;
    // the hit already sounded live; don't play it again a moment later on this pass
    this.skip = { t: track, s, until: c.currentTime + this.stepDur * 1.6 };
    return s;
  }

  clear(track) {
    if (track == null) this.patterns[this.cur] = emptyPattern();
    else { this.pat.vel[track].fill(0); this.pat.off[track].fill(0); }
  }

  toJSON() { return { bpm: this.bpm, swing: this.swing, patterns: this.patterns, cur: this.cur, quant: this.quant, chain: this.chain }; }
  load(o) {
    if (!o) return;
    if (o.patterns?.length === 4) this.patterns = o.patterns;
    this.bpm = o.bpm || 90; this.swing = o.swing || 0; this.cur = o.cur || 0; this.quant = o.quant ?? true; this.chain = !!o.chain;
  }
}
