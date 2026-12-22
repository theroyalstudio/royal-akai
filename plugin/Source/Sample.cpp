#include "Sample.h"

namespace sample
{
std::pair<double, double> autoTrim (const juce::AudioBuffer<float>& b)
{
    const int n = b.getNumSamples();
    if (n < 2) return { 0.0, 1.0 };
    const float* d = b.getReadPointer (0);
    float peak = 0.0f;
    for (int i = 0; i < n; ++i) peak = std::max (peak, std::abs (d[i]));
    const float th = std::max (0.01f, peak * 0.06f);
    int a = 0, z = n - 1;
    while (a < n && std::abs (d[a]) < th) ++a;
    while (z > a && std::abs (d[z]) < th * 0.5f) --z;
    if (a >= n) return { 0.0, 1.0 };
    return { (double) std::max (0, a - 180) / n, (double) std::min (n, z + 2200) / n };
}

juce::AudioBuffer<float> crop (const juce::AudioBuffer<float>& b, double s, double e)
{
    const int n = b.getNumSamples();
    const int a = juce::jlimit (0, std::max (0, n - 1), (int) std::floor (s * n));
    const int z = juce::jlimit (std::min (n, a + 64), n, (int) std::floor (e * n));
    const int len = std::max (1, z - a);
    const int chans = std::min (2, b.getNumChannels());
    juce::AudioBuffer<float> out (chans, len);
    for (int c = 0; c < chans; ++c)
        out.copyFrom (c, 0, b, c, a, std::min (len, n - a));

    const int f = std::min (len / 4, 132);
    for (int c = 0; c < chans; ++c)
    {
        auto* o = out.getWritePointer (c);
        for (int i = 0; i < f; ++i)
        {
            const float g = (float) i / (float) f;
            o[i] *= g;
            o[len - 1 - i] *= g;
        }
    }
    const float peak = out.getMagnitude (0, len);
    if (peak > 0.0f) out.applyGain (0.92f / peak);
    return out;
}

juce::MemoryBlock encode (const Sample& s)
{
    juce::MemoryBlock mb;
    juce::FlacAudioFormat flac;
    auto* stream = new juce::MemoryOutputStream (mb, false);
    std::unique_ptr<juce::AudioFormatWriter> w (flac.createWriterFor (stream, s.sampleRate,
        (unsigned int) s.buf.getNumChannels(), 24, {}, 0));
    if (w == nullptr) { delete stream; return {}; }
    w->writeFromAudioSampleBuffer (s.buf, 0, s.buf.getNumSamples());
    w.reset(); // flushes into mb
    return mb;
}

bool decode (const void* data, size_t size, juce::AudioBuffer<float>& out, double& sr)
{
    juce::AudioFormatManager fm;
    fm.registerBasicFormats();
    std::unique_ptr<juce::AudioFormatReader> r (fm.createReaderFor (
        std::make_unique<juce::MemoryInputStream> (data, size, false)));
    if (r == nullptr || r->lengthInSamples <= 0) return false;
    const int chans = (int) std::min (2u, r->numChannels);
    out.setSize (chans, (int) r->lengthInSamples);
    r->read (&out, 0, (int) r->lengthInSamples, 0, true, chans > 1);
    sr = r->sampleRate;
    return true;
}
}

namespace sample
{
static double besselI0 (double x)
{
    double sum = 1, term = 1;
    for (int k = 1; k < 40; ++k) { term *= (x / (2.0 * k)) * (x / (2.0 * k)); sum += term; if (term < sum * 1e-12) break; }
    return sum;
}

juce::AudioBuffer<float> resample (const juce::AudioBuffer<float>& in, double fromRate, double toRate)
{
    static const double i0beta = besselI0 (10.0);
    const int n = in.getNumSamples(), chans = in.getNumChannels();
    const double ratio = fromRate / toRate;                // input samples per output sample
    const int outLen = std::max (1, (int) std::ceil (n / ratio));
    const double fc = std::min (1.0, 1.0 / ratio) * 0.95;  // cutoff, a little under Nyquist
    constexpr int zeros = 32;                              // sinc zero crossings each side
    const double half = zeros / fc;
    juce::AudioBuffer<float> out (chans, outLen);
    std::vector<double> w;
    for (int j = 0; j < outLen; ++j)
    {
        const double t = j * ratio;
        const int k0 = std::max (0, (int) std::ceil (t - half)), k1 = std::min (n - 1, (int) std::floor (t + half));
        w.assign ((size_t) std::max (0, k1 - k0 + 1), 0.0);
        double norm = 0;
        for (int k = k0; k <= k1; ++k)
        {
            const double x = t - k, a = juce::MathConstants<double>::pi * fc * x;
            const double sinc = std::abs (a) < 1e-9 ? 1.0 : std::sin (a) / a;
            const double r = x / half;                     // -1..1
            const double win = besselI0 (10.0 * std::sqrt (std::max (0.0, 1.0 - r * r))) / i0beta; // Kaiser, beta 10
            w[(size_t) (k - k0)] = fc * sinc * win;
            norm += w[(size_t) (k - k0)];
        }
        juce::ignoreUnused (norm);
        for (int c = 0; c < chans; ++c)
        {
            const float* d = in.getReadPointer (c);
            double acc = 0;
            for (int k = k0; k <= k1; ++k) acc += d[k] * w[(size_t) (k - k0)];
            out.setSample (c, j, (float) acc);
        }
    }
    return out;
}

PlayPtr makePlay (SamplePtr s, double hostRate)
{
    if (s == nullptr) return {};
    auto p = std::make_shared<Play>();
    p->choke = s->choke;
    if (std::abs (s->sampleRate - hostRate) < 0.5) p->data = &s->buf;
    else
    {
        p->resampled = resample (s->buf, s->sampleRate, hostRate);
        p->data = &p->resampled;
    }
    p->src = std::move (s);
    return p;
}
}
