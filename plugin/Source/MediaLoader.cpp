#include "MediaLoader.h"

namespace media
{
bool isVideo (const juce::File& f)
{
    return f.hasFileExtension ("mov;mp4;m4v;avi;mkv;webm;3gp;mpg;mpeg;mts");
}

bool canTry (const juce::File& f)
{
    return isVideo (f) || f.hasFileExtension ("wav;aif;aiff;flac;mp3;m4a;aac;caf;ogg;alac");
}

static bool loadWithJuce (const juce::File& f, juce::AudioBuffer<float>& out, double& sr)
{
    juce::AudioFormatManager fm;
    fm.registerBasicFormats();
    std::unique_ptr<juce::AudioFormatReader> r (fm.createReaderFor (f));
    if (r == nullptr || r->lengthInSamples <= 0 || r->sampleRate <= 0) return false;
    const auto len = (int) std::min<juce::int64> (r->lengthInSamples, (juce::int64) (maxSeconds * r->sampleRate));
    const int chans = (int) std::min (2u, r->numChannels);
    out.setSize (chans, len);
    r->read (&out, 0, len, 0, true, chans > 1);
    sr = r->sampleRate;
    return true;
}

bool load (const juce::File& f, juce::AudioBuffer<float>& out, double& sr, juce::String& error)
{
   #if JUCE_MAC
    if (isVideo (f))
        return loadWithAVFoundation (f, out, sr, error);
    if (loadWithJuce (f, out, sr)) return true;
    return loadWithAVFoundation (f, out, sr, error);
   #else
    if (loadWithJuce (f, out, sr)) return true;
    error = isVideo (f) ? "Videos open in the Mac version" : "Can't read that file";
    return false;
   #endif
}

juce::Image frame (const juce::File& f, double seconds, int maxSize)
{
   #if JUCE_MAC
    if (isVideo (f)) return frameWithAVFoundation (f, seconds, maxSize);
   #endif
    juce::ignoreUnused (f, seconds, maxSize);
    return {};
}
}
