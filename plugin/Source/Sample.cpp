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
        (unsigned int) s.buf.getNumChannels(), 16, {}, 0));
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
