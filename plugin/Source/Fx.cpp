#include "Fx.h"

void Biquad::set (double f, double qDb, double sr, bool isHp)
{
    f = juce::jlimit (5.0, sr * 0.49, f);
    const double w0 = juce::MathConstants<double>::twoPi * f / sr;
    const double cw = std::cos (w0), alpha = std::sin (w0) / (2.0 * std::pow (10.0, qDb / 20.0));
    const double a0 = 1.0 + alpha;
    const double nb0 = isHp ? (1.0 + cw) / 2.0 : (1.0 - cw) / 2.0;
    const double nb1 = isHp ? -(1.0 + cw) : (1.0 - cw);
    b0 = (float) (nb0 / a0); b1 = (float) (nb1 / a0); b2 = (float) (nb0 / a0);
    a1 = (float) (-2.0 * cw / a0); a2 = (float) ((1.0 - alpha) / a0);
}

static constexpr int sub = 32;

void Fx::prepare (double sampleRate, int maxBlock)
{
    sr = sampleRate;
    k = (float) std::exp (-(double) sub / (0.015 * sr));
    delayBuf.setSize (2, (int) (2.0 * sr) + sub + 4);
    revIn.setSize (2, std::max (maxBlock, sub));

    // Reverb: the same decaying-noise impulse as the web app (2.6 s), scaled the way
    // a Web Audio ConvolverNode normalises it, so the reverb knob sits the same.
    const int len = (int) (sr * 2.6);
    juce::AudioBuffer<float> ir (2, len);
    juce::Random rnd (0x52a6);
    double power = 0;
    for (int ch = 0; ch < 2; ++ch)
    {
        auto* d = ir.getWritePointer (ch);
        float y = 0;
        for (int i = 0; i < len; ++i)
        {
            const float t = (float) i / (float) len;
            y += 0.45f * ((rnd.nextFloat() * 2.0f - 1.0f) - y);
            d[i] = y * std::pow (1.0f - t, 3.2f) * (i < 200 ? (float) i / 200.0f : 1.0f);
            power += (double) d[i] * d[i];
        }
    }
    power = std::max (0.000125, std::sqrt (power / (2.0 * len)));
    ir.applyGain ((float) ((1.0 / power) * 0.00125 * (44100.0 / sr)));

    juce::dsp::ProcessSpec spec { sr, (juce::uint32) std::max (maxBlock, sub), 2 };
    reverb.prepare (spec);
    reverb.loadImpulseResponse (std::move (ir), sr, juce::dsp::Convolution::Stereo::yes,
                                juce::dsp::Convolution::Trim::no, juce::dsp::Convolution::Normalise::no);
    reset();
}

void Fx::reset()
{
    hp.reset(); lp.reset(); dlyTone.reset();
    delayBuf.clear();
    dlyWrite = 0;
    hold[0] = hold[1] = count[0] = count[1] = 0;
    compEnvDb = 0;
    reverb.reset();
    for (auto* s : { &sPre, &sWet, &sDry, &sCrushMix, &sCrushBits, &sCrushDown, &sHp, &sLp, &sQ, &sRev, &sDly, &sFb, &sVol, &sTime })
        s->init = false;
}

float Fx::step (Smooth& s, float target)
{
    if (! s.init) { s.v = target; s.init = true; }
    s.v = target + (s.v - target) * k;
    return s.v;
}

float Fx::shaperIn (float x) const
{
    static const float norm = std::tanh (3.0f);
    return std::tanh (3.0f * juce::jlimit (-1.0f, 1.0f, x)) / norm;
}

void Fx::process (juce::AudioBuffer<float>& buf, const FxParams& p)
{
    const int n = buf.getNumSamples();
    if (buf.getNumChannels() < 2 || n == 0) return;
    if (revIn.getNumSamples() < n) revIn.setSize (2, n, false, false, true);
    auto* L = buf.getWritePointer (0);
    auto* R = buf.getWritePointer (1);
    auto* rvL = revIn.getWritePointer (0);
    auto* rvR = revIn.getWritePointer (1);
    auto* dL = delayBuf.getWritePointer (0);
    auto* dR = delayBuf.getWritePointer (1);
    const int dlen = delayBuf.getNumSamples();

    const float cutoffHz = 40.0f * std::pow (2.0f, p.cutoff * 9.0f);
    const float hpHz = p.hp < 0.01f ? 10.0f : 20.0f * std::pow (2.0f, p.hp * 8.6f);
    const float dTime = (float) std::min (1.9, (60.0 / std::max (20.0, p.bpm)) * 0.75) * (float) sr;

    // Delay feedback tone is fixed.
    dlyTone.lowpass (3200.0, 1.0, sr);

    // Compressor: threshold -8 dB, knee 6, ratio 8, attack 2 ms, release 120 ms,
    // plus the make-up gain a Web Audio compressor adds with these settings (+4.2 dB).
    const float att = std::exp (-1.0f / (0.002f * (float) sr));
    const float rel = std::exp (-1.0f / (0.12f * (float) sr));
    const float makeup = juce::Decibels::decibelsToGain (4.2f);

    for (int base = 0; base < n; base += sub)
    {
        const int m = std::min (sub, n - base);
        const float pre = step (sPre, 1.0f + p.drive * 14.0f);
        const float wet = step (sWet, p.drive * 0.6f);
        const float dry = step (sDry, 1.0f - p.drive * 0.6f);
        const float cMix = step (sCrushMix, std::min (1.0f, p.crush * 5.0f));
        const float cBits = step (sCrushBits, 16.0f - p.crush * 12.0f);
        const float cDown = 1.0f + std::round (p.crush * p.crush * 20.0f);
        const float hpF = step (sHp, hpHz);
        const float lpF = step (sLp, std::min (cutoffHz, (float) sr / 2.0f - 100.0f));
        const float q = step (sQ, 0.5f + p.res * p.res * 18.0f);
        const float rev = step (sRev, p.reverb * 1.1f);
        const float dly = step (sDly, p.delay * 0.9f);
        const float fb = step (sFb, p.delayFb * 0.82f);
        const float vol = step (sVol, p.volume * p.volume * 1.3f);
        const float time = step (sTime, dTime);
        hp.highpass (hpF, 0.7, sr);
        lp.lowpass (lpF, q, sr);
        const float qStep = std::pow (0.5f, cBits - 1.0f);
        // fully open filters pass the sound untouched (they keep running so turning them back on is smooth)
        const bool lpOff = p.cutoff >= 0.999f && lpF >= std::min (cutoffHz, (float) sr / 2.0f - 100.0f) - 1.0f;
        const bool hpOff = p.hp < 0.01f && hpF <= 10.5f;

        for (int j = 0; j < m; ++j)
        {
            const int i = base + j;
            float x[2] = { L[i], R[i] };
            for (int ch = 0; ch < 2; ++ch)
            {
                float s = x[ch] * dry + shaperIn (x[ch] * pre) * wet;
                if (cMix > 0.0001f)
                {
                    if (count[ch] <= 0) { hold[ch] = std::round (s / qStep) * qStep; count[ch] += cDown; }
                    count[ch] -= 1;
                    s = s * (1 - cMix) + hold[ch] * cMix;
                }
                const float h = hp.process (s, ch);
                if (! hpOff) s = h;
                const float lo = lp.process (s, ch);
                if (! lpOff) s = lo;
                x[ch] = s;
            }
            // sends
            rvL[i] = x[0] * rev;
            rvR[i] = x[1] * rev;

            float rp = (float) dlyWrite - time;
            while (rp < 0) rp += (float) dlen;
            const int r0 = (int) rp, r1 = (r0 + 1) % dlen;
            const float fr = rp - (float) r0;
            const float tapL = dlyTone.process (dL[r0] + (dL[r1] - dL[r0]) * fr, 0);
            const float tapR = dlyTone.process (dR[r0] + (dR[r1] - dR[r0]) * fr, 1);
            dL[dlyWrite] = x[0] * dly + tapL * fb;
            dR[dlyWrite] = x[1] * dly + tapR * fb;
            dlyWrite = (dlyWrite + 1) % dlen;

            L[i] = x[0] + tapL;
            R[i] = x[1] + tapR;
        }
        juce::ignoreUnused (vol);
    }

    // reverb return
    {
        juce::dsp::AudioBlock<float> block (revIn.getArrayOfWritePointers(), 2, (size_t) n);
        reverb.process (juce::dsp::ProcessContextReplacing<float> (block));
        buf.addFrom (0, 0, revIn, 0, 0, n);
        buf.addFrom (1, 0, revIn, 1, 0, n);
    }

    // volume + compressor
    const float volNow = sVol.v;
    for (int i = 0; i < n; ++i)
    {
        const float l = L[i] * volNow, r = R[i] * volNow;
        if (! p.comp) { L[i] = l; R[i] = r; compEnvDb = 0; continue; }
        const float lvl = juce::Decibels::gainToDecibels (std::max (std::abs (l), std::abs (r)), -100.0f);
        // soft-knee gain computer (threshold -8, knee 6, ratio 8)
        float over = lvl + 8.0f, red = 0;
        if (over > 3.0f) red = over * (1.0f - 1.0f / 8.0f);
        else if (over > -3.0f) red = (1.0f - 1.0f / 8.0f) * (over + 3.0f) * (over + 3.0f) / 12.0f;
        compEnvDb = red > compEnvDb ? att * compEnvDb + (1 - att) * red : rel * compEnvDb + (1 - rel) * red;
        const float g = juce::Decibels::decibelsToGain (-compEnvDb) * makeup;
        L[i] = l * g;
        R[i] = r * g;
    }
}
