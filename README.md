# Royal Akai

A pocket MPC for the iPhone and the Akai LPD8. Eight pads, eight knobs, six built-in hip-hop kits, filter, resonance, reverb, delay, drive and bitcrusher, a 16-step sequencer with swing and live recording, and a sampler that records from the mic.

It's a plain web app: no build step, no accounts, no API keys. Open it once, save it to the home screen, and it also works offline.

**Open it:** https://theroyalstudio.github.io/royal-akai/

## Why a web app, and the one catch on iPhone

A native iOS app gives the most direct USB MIDI (Core MIDI), but needs Xcode, a developer account and re-signing. A web app needs none of that.

The catch: Safari on iPhone has no Web MIDI, and every iPhone browser uses Safari's engine. So:

- **In Safari** (home-screen icon): pads, sounds, effects, sequencer and sampler all work by touch.
- **With the LPD8:** open the same address in **MIDIWeb Browser** (free on the App Store), a browser made for Web MIDI sites. It passes the iPhone's USB MIDI into the page. Use its "Open Site as App" to get a full-screen icon.
- On a Mac or PC, Chrome and Edge read the LPD8 directly.

## Play it on the iPhone 17 Pro

1. Install **MIDIWeb Browser** from the App Store (free).
2. Plug the LPD8 into the iPhone's USB-C port. It's USB-powered and class-compliant, so no driver or hub is needed. Use a USB-C to Mini-USB cable (LPD8 MK1) or USB-C to USB-B cable (LPD8 MK2), or Apple's USB-C adapter with the LPD8's own cable.
3. In MIDIWeb Browser, open https://theroyalstudio.github.io/royal-akai/ and choose "Open Site as App".
4. Tap **TAP TO START**. The MIDI light at top right turns green when the LPD8 is found.
5. Hit the pads. If a pad lights the wrong virtual pad, go to **MIDI → LEARN PADS** and hit pads 1 to 8 in order. Do the same with **LEARN KNOBS**.

If there's no sound: turn the ringer volume up and check that silent mode isn't muting it (Safari ignores the silent switch; some other browsers don't).

## The LPD8's MIDI numbers

The app doesn't trust fixed numbers. It starts from the factory defaults (pads: notes 36–43; knobs: CC 1–8 on the MK1, CC 70–77 on the MK2), assigns anything else it receives to the next free pad or knob, and shows every incoming message on the MIDI tab so you can see what your unit really sends. LEARN PADS / LEARN KNOBS lock in your unit's numbers. Pads in CC mode are learned too. PROG CHNG mode on the LPD8 switches kits.

## Controls

| | |
| --- | --- |
| Knobs 1–8 | Filter, Reso, Reverb, Delay, Pitch, Start, Decay, Volume. Tap a knob's name to assign it to anything else: Hi-pass, Drive, Crush, Echo feedback, Swing, Tempo. Double-tap a knob to reset it. |
| ALL PADS / PAD n | Whether Pitch, Start and Decay change every pad or only the last one you hit. |
| ▶ / ● | Play the sequencer / record pad hits into it (quantized to 1/16 when QUANT is on). |
| BPM, SWING | Drag up or down. TAP sets tempo from three or more taps. |
| SEQ | 8×16 grid, four patterns A–D. Tap a pad's number to select it, double-tap to mute it. |
| SAMPLE | Record (up to 10 s) or load an audio file, drag the handles to trim, tap a pad number to assign it. Samples are saved on the phone, per kit. |

## Files

`index.html`, `app.css`, and `js/`: `audio.js` (engine and effects), `kits.js` (all sounds, synthesised in the browser), `midi.js`, `seq.js`, `sampler.js`, `app.js` (interface). `sw.js` caches everything for offline use.
