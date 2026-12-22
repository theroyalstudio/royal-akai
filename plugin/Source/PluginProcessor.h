#pragma once
#include <juce_audio_processors/juce_audio_processors.h>
#include "Fx.h"
#include "Kits.h"
#include "Tempo.h"
#include <array>
#include <atomic>

// What a knob can control. Pad keys act on the selected pad (the last one hit).
struct KnobKey { const char* id; const char* label; bool perPad; float def; };
const std::vector<KnobKey>& knobKeys();
int knobKeyIndex (const juce::String& id);
juce::String formatParam (const juce::String& key, float v);

class RoyalAkaiProcessor : public juce::AudioProcessor,
                           private juce::AsyncUpdater,
                           private juce::Timer
{
public:
    static constexpr int numPads = 8, maxVoices = 48;

    RoyalAkaiProcessor();
    ~RoyalAkaiProcessor() override;

    void prepareToPlay (double sampleRate, int samplesPerBlock) override;
    void releaseResources() override {}
    bool isBusesLayoutSupported (const BusesLayout&) const override;
    void processBlock (juce::AudioBuffer<float>&, juce::MidiBuffer&) override;

    juce::AudioProcessorEditor* createEditor() override;
    bool hasEditor() const override { return true; }
    const juce::String getName() const override { return "Royal Akai"; }
    bool acceptsMidi() const override { return true; }
    bool producesMidi() const override { return false; }
    bool isMidiEffect() const override { return false; }
    double getTailLengthSeconds() const override { return 3.0; }
    int getNumPrograms() override { return 1; }
    int getCurrentProgram() override { return 0; }
    void setCurrentProgram (int) override {}
    const juce::String getProgramName (int) override { return {}; }
    void changeProgramName (int, const juce::String&) override {}
    void getStateInformation (juce::MemoryBlock&) override;
    void setStateInformation (const void*, int) override;

    juce::AudioProcessorValueTreeState apvts;

    // pads (message thread)
    SamplePtr getPad (int i) const;
    void setPad (int i, SamplePtr s, bool resetParams = true); // user sound; resets the pad's pitch/start/decay
    void revertPad (int i);                     // back to the kit sound
    void setKit (int k);
    int getKit() const { return kit.load(); }
    std::atomic<int> padsVersion { 0 };         // bumps when any pad's sound changes

    // playing from the UI
    void triggerPad (int i, float velocity);
    void preview (SamplePtr s);
    void stopPad (int i) { pendingStop.fetch_or (1u << i); }
    std::atomic<juce::uint32> playingMask { 0 };   // pads sounding now

    // knobs: 8 slots, each pointing at a knob key
    juce::String getKnobKey (int slot) const;
    void setKnobKey (int slot, const juce::String& key);
    juce::RangedAudioParameter* knobParam (int slot) const;      // for the selected pad
    juce::RangedAudioParameter* param (const juce::String& key, int pad) const;

    std::atomic<int> selectedPad { 0 };
    std::array<std::atomic<int>, numPads> hits {};             // counts, for flashing pads
    std::atomic<int> lastKnob { -1 }, knobMoves { 0 };          // LPD8 knob activity

    // tempo detection: times of pad hits (seconds on the plugin's own clock)
    std::vector<double> recentHits() const;
    double clockNow() const { return (double) samplesDone.load() / sr; }
    std::atomic<double> setTempo { 0.0 };   // detected tempo you pressed Set on (used when the host gives none)

private:
    struct Voice
    {
        bool active = false;
        std::shared_ptr<const Play> s;
        int pad = -1, choke = 0;
        double pos = 0, rate = 1;
        float amp = 1, env = 1, decayMul = 1, fadeGain = 1, fadeMul = 1;
        int age = 0, holdAt = 0, endAt = 0, fadeInLen = 0, fadeLeft = -1;
        bool shortened = false;
    };

    void startVoice (int pad, float vel);
    void startPreview (const std::shared_ptr<const Play>& s);
    Voice& freeVoice();
    void fade (Voice& v);
    void render (juce::AudioBuffer<float>& out, int start, int num);
    void handleMidi (const juce::MidiMessage& m);
    void handleAsyncUpdate() override;
    void timerCallback() override;
    void retire (std::shared_ptr<const Play> s);
    void install (int i, SamplePtr s);           // make the playable version and swap it in

    juce::SpinLock padLock;
    std::array<std::shared_ptr<const Play>, numPads> pads;
    std::shared_ptr<const Play> pendingPreview;
    std::vector<std::shared_ptr<const Play>> graveyard;   // old sounds, freed off the audio thread
    std::array<std::atomic<double>, 128> hitTimes {};
    std::atomic<int> hitWrite { 0 };
    std::atomic<juce::int64> samplesDone { 0 };
    std::atomic<float>* compP = nullptr;
    std::array<std::atomic<float>, numPads> pendingHit;
    std::atomic<int> kit { 0 }, pendingKit { -1 };
    std::atomic<juce::uint32> pendingStop { 0 };

    std::array<std::atomic<int>, 8> knobSlot;   // index into knobKeys()
    std::vector<std::array<juce::RangedAudioParameter*, numPads>> paramTable;
    std::array<std::atomic<float>*, numPads> pitchP {}, startP {}, decayP {};
    std::atomic<float>* gp[9] {};

    std::array<Voice, maxVoices> voices;
    double sr = 48000;
    Fx fx;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR (RoyalAkaiProcessor)
};
