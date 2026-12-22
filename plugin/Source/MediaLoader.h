#pragma once
#include <juce_audio_formats/juce_audio_formats.h>
#include <juce_graphics/juce_graphics.h>

// Reads the sound of a video or audio file. On the Mac, videos (and anything else
// Core Audio can't open) go through AVFoundation.
namespace media
{
    constexpr double maxSeconds = 600.0;

    bool isVideo (const juce::File& f);
    bool canTry (const juce::File& f);
    bool load (const juce::File& f, juce::AudioBuffer<float>& out, double& sampleRate, juce::String& error);

    // A still frame of a video at t seconds (empty image where not supported).
    juce::Image frame (const juce::File& f, double seconds, int maxSize);

   #if JUCE_MAC
    bool loadWithAVFoundation (const juce::File& f, juce::AudioBuffer<float>& out, double& sampleRate, juce::String& error);
    juce::Image frameWithAVFoundation (const juce::File& f, double seconds, int maxSize);
   #endif
}
