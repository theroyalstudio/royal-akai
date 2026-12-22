#pragma once
#include <juce_audio_formats/juce_audio_formats.h>
#include <memory>

// One pad's sound. Immutable once made, shared between the UI and the audio thread.
struct Sample
{
    juce::AudioBuffer<float> buf;   // 1 or 2 channels
    double sampleRate = 44100.0;
    juce::String name;
    int choke = 0;                  // 0 = none; pads in the same group cut each other
    bool user = false;              // loaded by the user (kept when the kit changes)
};

using SamplePtr = std::shared_ptr<const Sample>;

namespace sample
{
    // Find the sound inside a recording: where it starts and ends (0..1), like the web app.
    std::pair<double, double> autoTrim (const juce::AudioBuffer<float>& b);

    // Cut [s, e) out of a buffer, keep up to 2 channels, add 3 ms fades and normalise to 0.92.
    juce::AudioBuffer<float> crop (const juce::AudioBuffer<float>& b, double s, double e);

    // FLAC (24-bit) for saving user sounds inside the Ableton set.
    juce::MemoryBlock encode (const Sample& s);
    bool decode (const void* data, size_t size, juce::AudioBuffer<float>& out, double& sr);
}

// A pad's sound as the audio thread plays it: at the host's sample rate.
// When the rates match it plays the original samples untouched.
struct Play
{
    SamplePtr src;
    juce::AudioBuffer<float> resampled;      // only used when the rates differ
    const juce::AudioBuffer<float>* data = nullptr;
    int choke = 0;
};
using PlayPtr = std::shared_ptr<const Play>;

namespace sample
{
    // High quality sample rate conversion (windowed sinc, anti-aliased).
    juce::AudioBuffer<float> resample (const juce::AudioBuffer<float>& in, double fromRate, double toRate);
    PlayPtr makePlay (SamplePtr s, double hostRate);
}
