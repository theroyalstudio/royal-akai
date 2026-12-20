// Royal Akai — MIDI input.
// Uses the standard Web MIDI API (Chrome, Edge, Android, and iPhone MIDI browsers
// such as MIDIWeb Browser, which pass USB MIDI from Core MIDI into the page).
//
// Mapping: nothing is assumed blindly. The LPD8's factory numbers are only a first
// guess (pads: notes 36–43 on both MK1 and MK2; knobs: CC 1–8 on MK1, CC 70–77 on MK2).
// Any note or CC that arrives and isn't mapped yet is assigned to the next free
// pad or knob, and the Learn wizard records your unit's real numbers.

const STORE = "royalakai.midimap.v1";
const OFF_STORE = "royalakai.midioff.v1";

export class Midi {
  constructor(h) {
    this.h = h; // { pad(i, vel, src), knob(i, v), program(n), activity(msg), devices() }
    this.access = null;
    this.status = "idle"; // idle | unsupported | denied | ready
    this.disabled = new Set(JSON.parse(localStorage.getItem(OFF_STORE) || "[]"));
    this.attached = new Set();
    this.lastMsgAt = 0;
    this.connectedAt = 0;
    this.learn = null; // { kind: 'pads'|'knobs', index }
    const saved = JSON.parse(localStorage.getItem(STORE) || "null");
    this.map = saved || { notes: {}, padCC: {}, knobCC: {}, learned: false };
  }

  save() { localStorage.setItem(STORE, JSON.stringify(this.map)); }

  get supported() { return typeof navigator.requestMIDIAccess === "function"; }

  async start() {
    if (!this.supported) { this.status = "unsupported"; this.h.devices(); return; }
    try {
      this.access = await navigator.requestMIDIAccess({ sysex: false });
      this.status = "ready";
      this.access.onstatechange = () => this.refresh();
      this.refresh();
      // some MIDI browsers don't fire statechange on hot-plug; check now and then
      clearInterval(this.poll);
      this.poll = setInterval(() => this.refresh(), 2500);
    } catch (e) {
      console.warn(e);
      this.status = "denied";
      this.h.devices();
    }
  }

  inputs() {
    const list = [];
    if (!this.access) return list;
    this.access.inputs.forEach((inp) => list.push(inp));
    return list;
  }

  refresh() {
    const ids = new Set();
    for (const inp of this.inputs()) {
      ids.add(inp.id);
      const on = !this.disabled.has(inp.name || inp.id) && inp.state !== "disconnected";
      if (on && !this.attached.has(inp.id)) {
        inp.onmidimessage = (e) => this.onMessage(e, inp);
        if (inp.open) { try { inp.open(); } catch {} }
        this.attached.add(inp.id);
        this.connectedAt = performance.now();
      } else if (!on && this.attached.has(inp.id)) {
        inp.onmidimessage = null;
        this.attached.delete(inp.id);
      }
    }
    for (const id of [...this.attached]) if (!ids.has(id)) this.attached.delete(id);
    this.h.devices();
  }

  toggle(inp) {
    const key = inp.name || inp.id;
    if (this.disabled.has(key)) this.disabled.delete(key); else this.disabled.add(key);
    localStorage.setItem(OFF_STORE, JSON.stringify([...this.disabled]));
    this.refresh();
  }

  isOn(inp) { return this.attached.has(inp.id); }

  // Health for the troubleshooting light.
  health() {
    if (this.status === "unsupported") return "unsupported";
    if (this.status === "denied") return "denied";
    if (this.status !== "ready") return "idle";
    if (!this.attached.size) return this.inputs().length ? "off" : "none";
    if (this.lastMsgAt && performance.now() - this.lastMsgAt < 1500) return "active";
    if (this.lastMsgAt) return "ok";
    return performance.now() - this.connectedAt > 8000 ? "silent" : "waiting";
  }

  startLearn(kind) {
    this.learn = { kind, index: 0 };
    if (kind === "pads") { this.map.notes = {}; this.map.padCC = {}; }
    else this.map.knobCC = {};
    this.h.learn?.(this.learn);
  }

  stopLearn() { this.learn = null; this.save(); this.h.learn?.(null); }

  freePad() {
    const used = new Set([...Object.values(this.map.notes), ...Object.values(this.map.padCC)]);
    for (let i = 0; i < 8; i++) if (!used.has(i)) return i;
    return -1;
  }

  freeKnob(cc) {
    const used = new Set(Object.values(this.map.knobCC));
    // factory-number guess first
    for (const base of [70, 1, 16, 20]) {
      const i = cc - base;
      if (i >= 0 && i < 8 && !used.has(i)) return i;
    }
    for (let i = 0; i < 8; i++) if (!used.has(i)) return i;
    return -1;
  }

  onMessage(e, inp) {
    const d = e.data;
    if (!d || !d.length) return;
    const st = d[0] & 0xf0, ch = (d[0] & 0x0f) + 1;
    if (st === 0xf0 || d[0] >= 0xf8) return; // clock / sysex
    this.lastMsgAt = performance.now();
    const msg = { ch, device: inp.name || "MIDI", raw: [...d] };

    if (st === 0x90 && d[2] > 0) {
      const note = d[1], vel = d[2];
      let pad = this.map.notes[note];
      if (this.learn?.kind === "pads") { pad = this.learnPad("note", note); }
      else if (pad == null) {
        const guess = note - 36;
        const used = new Set(Object.values(this.map.notes));
        pad = guess >= 0 && guess < 8 && !used.has(guess) ? guess : this.freePad();
        if (pad >= 0) { this.map.notes[note] = pad; this.save(); }
      }
      Object.assign(msg, { type: "note", num: note, val: vel, pad });
      if (pad >= 0) this.h.pad(pad, vel / 127);
    } else if (st === 0x80 || (st === 0x90 && d[2] === 0)) {
      return; // note off: one-shot samples ignore it
    } else if (st === 0xb0) {
      const cc = d[1], val = d[2];
      if (this.learn?.kind === "pads") {
        if (val > 0) { const pad = this.learnPad("cc", cc); this.h.pad(pad, val / 127); Object.assign(msg, { type: "cc", num: cc, val, pad }); }
        else return;
      } else if (this.learn?.kind === "knobs") {
        let knob = this.map.knobCC[cc];
        if (knob == null) { knob = this.learn.index; this.map.knobCC[cc] = knob; this.learn.index++; this.h.learn?.(this.learn); if (this.learn.index >= 8) this.stopLearn(); }
        this.h.knob(knob, val / 127);
        Object.assign(msg, { type: "cc", num: cc, val, knob });
      } else if (this.map.padCC[cc] != null) {
        const pad = this.map.padCC[cc];
        if (val > 0) this.h.pad(pad, val / 127);
        else return;
        Object.assign(msg, { type: "cc", num: cc, val, pad });
      } else {
        let knob = this.map.knobCC[cc];
        if (knob == null) { knob = this.freeKnob(cc); if (knob >= 0) { this.map.knobCC[cc] = knob; this.save(); } }
        if (knob >= 0) this.h.knob(knob, val / 127);
        Object.assign(msg, { type: "cc", num: cc, val, knob });
      }
    } else if (st === 0xc0) {
      Object.assign(msg, { type: "pc", num: d[1] });
      this.h.program(d[1]);
    } else if (st === 0xa0 || st === 0xd0) {
      return; // pad pressure: not used, and it floods the monitor
    } else {
      Object.assign(msg, { type: "other" });
    }
    this.h.activity(msg);
  }

  learnPad(kind, num) {
    const L = this.learn;
    const table = kind === "note" ? this.map.notes : this.map.padCC;
    let pad = table[num];
    if (pad == null) {
      pad = L.index; table[num] = pad; L.index++;
      this.h.learn?.(L);
      if (L.index >= 8) this.stopLearn();
    }
    return pad;
  }

  describe() {
    const pads = Array(8).fill("–"), knobs = Array(8).fill("–");
    for (const [n, i] of Object.entries(this.map.notes)) pads[i] = "N" + n;
    for (const [n, i] of Object.entries(this.map.padCC)) pads[i] = (pads[i] === "–" ? "" : pads[i] + "/") + "CC" + n;
    for (const [n, i] of Object.entries(this.map.knobCC)) knobs[i] = "CC" + n;
    return { pads, knobs };
  }

  reset() { this.map = { notes: {}, padCC: {}, knobCC: {} }; this.save(); }
}
