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

    // FLAC (16-bit) for saving user sounds inside the Ableton set.
    juce::MemoryBlock encode (const Sample& s);
    bool decode (const void* data, size_t size, juce::AudioBuffer<float>& out, double& sr);
}
