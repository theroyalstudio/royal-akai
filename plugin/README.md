# Royal Akai plugin

The Royal Akai pocket MPC as a VST3 / Audio Unit instrument for Ableton (Mac), built with JUCE.
The web app in the repo root stays the iPhone sketchpad; this is the studio version.

- 8 pads, 8 knobs, played from an Akai LPD8 (notes 36–43, CC 70–77 or 1–8, program change = kit).
- The 22 web app kits, rendered from `js/kits.js` into `Resources/kits` (`node plugin/tools/render-kits.mjs` after changing kits).
- The web app's FX chain (`js/audio.js`): drive, crush, hi-pass, filter + reso, reverb, tempo-synced delay, bus compressor.
- Video sampling: drop a video or sound on a pad, trim with S/E, see the frame, use it. Sounds are saved in the Ableton set.

Builds: GitHub Actions (`.github/workflows/plugin.yml`) on a macOS runner, published as the `plugin-latest` release.
See `INSTALL.txt` for installing and LPD8 setup.

Local build (Linux or Mac): `cmake -S plugin -B build -DRA_TESTS=ON && cmake --build build`.
Self-test: `build/RoyalAkaiTest_artefacts/Release/RoyalAkaiTest out [video.mp4]` (on Linux run it under `xvfb-run`).
