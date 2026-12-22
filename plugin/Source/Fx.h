#pragma once
#include <juce_dsp/juce_dsp.h>

// The Royal Akai FX chain, ported from js/audio.js:
// drive (parallel) -> bitcrusher -> high-pass -> low-pass/resonance -> master,
// with reverb and tempo-synced (dotted eighth) delay sends after the filters,
// then volume and a gentle bus compressor.
struct FxParams
{
    float cutoff = 1, res = 0.1f, reverb = 0.15f, delay = 0, delayFb = 0.4f,
          volume = 0.8f, hp = 0, drive = 0, crush = 0;
    double bpm = 120;
    bool comp = true;   // the bus compressor (off = the sound passes untouched after volume)
};

struct Biquad
{
    float b0 = 1, b1 = 0, b2 = 0, a1 = 0, a2 = 0, z1[2] {}, z2[2] {};
    // Q in dB, like a Web Audio BiquadFilterNode
    void lowpass (double f, double qDb, double sr)  { set (f, qDb, sr, false); }
    void highpass (double f, double qDb, double sr) { set (f, qDb, sr, true); }
    void set (double f, double qDb, double sr, bool hp);
    inline float process (float x, int ch)
    {
        const float y = b0 * x + z1[ch];
        z1[ch] = b1 * x - a1 * y + z2[ch];
        z2[ch] = b2 * x - a2 * y;
        return y;
    }
    void reset() { z1[0] = z1[1] = z2[0] = z2[1] = 0; }
};

class Fx
{
public:
    void prepare (double sampleRate, int maxBlock);
    void reset();
    void process (juce::AudioBuffer<float>& buf, const FxParams& p);

private:
    struct Smooth { float v = 0, target = 0; bool init = false; };
    double sr = 48000;
    float k = 0.9f; // one-pole coefficient per sub-block (15 ms time constant)
    Smooth sPre, sWet, sDry, sCrushMix, sCrushBits, sCrushDown, sHp, sLp, sQ, sRev, sDly, sFb, sVol, sTime;
    Biquad hp, lp, dlyTone;
    float hold[2] {}, count[2] {};
    juce::AudioBuffer<float> delayBuf, revIn;
    int dlyWrite = 0;
    juce::dsp::Convolution reverb;
    float compEnvDb = 0;
    float shaperIn (float x) const;
    float step (Smooth& s, float target);
};
