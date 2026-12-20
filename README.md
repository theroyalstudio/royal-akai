# Royal Akai

A pocket MPC for the iPhone and the Akai LPD8. Eight pads, eight knobs, six built-in hip-hop kits, filter, resonance, reverb, delay, drive and bitcrusher, a 16-step sequencer with swing and live recording, and a sampler that records from the mic.

It's a plain web app on GitHub Pages: no build step, no server, no accounts, no API keys. Everything you make stays on the phone. Open it once, save it to the home screen, and it also works offline.

It uses the family design of the Matéria Prima apps, dark like Royal Meditation: Helvetica, white on black, lines only where needed. The only colour is the pads', and each pad keeps its colour in the sequencer and on the knobs.

22 kits. Hip-hop: Boom Bap, Old School, Lo-Fi, Trap, 90s, Experimental, Jazz Dust, West Coast, Drill, Phonk, Neo Soul, Dembow. Electronic and techno: Warehouse, Peak Time, Dub Techno, Minimal, Cosmic Jazz, Euphoric, Modular Grit, Acid House, Electro, Glitch IDM. Tap the kit name at the top for the full list. Zoom and page scrolling are locked, so it behaves like an instrument.

**Open it:** https://theroyalstudio.github.io/royal-akai/

## Why a web app, and the one catch on iPhone

A native iOS app gives the most direct USB MIDI (Core MIDI), but needs Xcode, a developer account and re-signing. A web app needs none of that.

The catch: Safari on iPhone has no Web MIDI, and every iPhone browser uses Safari's engine. So:

- **In Safari** (home-screen icon): pads, sounds, effects, sequencer and sampler all work by touch.
- **With the LPD8:** open the same address in **MIDIWeb Browser** (free on the App Store), a browser made for Web MIDI sites. It passes the iPhone's USB MIDI into the page. Use its "Open Site as App" to get a full-screen icon.
- On a Mac or PC, Chrome and Edge read the LPD8 directly.

## Play it on the iPhone 17 Pro

1. Install **MIDIWeb Browser** from the App Store (free).
2. Plug the LPD8 into the iPhone's USB-C port. It's USB-powered and class-compliant, so no driver or hub is needed. Use a cable that goes from the LPD8's USB socket straight to USB-C, or Apple's USB-C to USB adapter with the LPD8's own cable.
3. In MIDIWeb Browser, open https://theroyalstudio.github.io/royal-akai/ and choose "Open Site as App".
4. Tap **TAP TO START**. The MIDI light at top right turns green when the LPD8 is found.
5. Hit the pads. If a pad lights the wrong virtual pad, go to **MIDI → LEARN PADS** and hit pads 1 to 8 in order. Do the same with **LEARN KNOBS**.

If there's no sound: turn the volume up, and switch off silent mode (Safari plays through it; other browsers may not).

## The LPD8's MIDI numbers

The app doesn't trust fixed numbers. It starts from the factory defaults (pads: notes 36–43; knobs: CC 1–8 on the MK1, CC 70–77 on the MK2), assigns anything else it receives to the next free pad or knob, and shows every incoming message on the MIDI tab so you can see what your unit really sends. LEARN PADS / LEARN KNOBS lock in your unit's numbers. Pads in CC mode are learned too. PROG CHNG mode on the LPD8 switches kits.

## Controls

| | |
| --- | --- |
| Knobs 1–8 | Filter, Reso, Reverb, Delay, Pitch, Start, Decay, Volume. Tap a knob's name to assign it to anything else: Hi-pass, Drive, Crush, Echo feedback, Swing, Tempo. Double-tap a knob to reset it. |
| ALL PADS / PAD n | Whether Pitch, Start and Decay change every pad or only the last one you hit. |
| ▶ / red ● / white ◎ | Play the sequencer / record pad hits into the sequence (quantized when Quantize is on) / record a take (audio + MIDI). |
| BPM, SWING | Drag up or down. TAP sets tempo from three or more taps. |
| SEQ | 8×16 grid, four patterns A–D. Tap a pad's number to select it, double-tap to mute it. |
| Sample | Record from the mic (up to 30 s, on iPhone or Mac), or load the sound of a video from Photos, or a sound file or voice memo from Files (Voice Memos → ··· → Save to Files). Drag the two lines to trim (Zoom helps on long files), tap a pad number to assign it. Samples are saved on the device, per kit. |

## Saving and sharing

Everything is on the **Save** tab, and every file goes through the iPhone share sheet, so AirDrop to the Mac, Save to Files, or Messages all work.

- **Take**: press TAKE (bottom right), play, press it again. The take keeps the audio and the MIDI of everything you heard, pads, sequencer and knob turns. Each take shares as **WAV**, **MP3** (192 kbps; it encodes on the phone first, then tap Share MP3) and **MIDI**.
- **Bounce**: records 1 to 16 bars of the sequence as a take, with the reverb and echo tails.
- **Sequence as MIDI**: the current pattern, or the chain, exactly on the grid with swing.
- **Chain** (Seq tab): plays the patterns that have notes, A to D, one bar each, as a song.
- **Sessions**: save the kit, patterns, tempo, swing and knobs under a name, open them later, or share one as a `.royalakai.json` file (it carries your recorded samples) and open it on another device.

MIDI files are format 0 at 480 ticks per beat, tempo included. Pads 1–8 are notes 36–43 (C1–G1) on channel 10, which land on pads 1–8 of an Ableton Drum Rack or Logic Drum Machine Designer. Knob turns are CC 70–77.

Takes and sessions live in the browser's storage on the phone. Safari and MIDIWeb Browser each keep their own, so share anything you want to keep.

## Files

`index.html`, `app.css`, and `js/`: `audio.js` (engine and effects), `kits.js` (all sounds, synthesised in the browser), `midi.js`, `seq.js`, `sampler.js`, `take.js` (takes, WAV/MP3/MIDI export, sharing), `app.js` (interface). `vendor/lame.min.js` is the LAME MP3 encoder ([lamejs](https://github.com/zhuker/lamejs), LGPL). `sw.js` caches everything for offline use.
