#pragma once
#include <juce_audio_utils/juce_audio_utils.h>
#include "PluginProcessor.h"

class RoyalAkaiEditor;

// One of the 8 knobs. Drag up/down, double-click to reset, click the label to choose what it controls.
class KnobView : public juce::Component
{
public:
    KnobView (RoyalAkaiEditor& e, int knobSlot) : ed (e), slot (knobSlot) {}
    void paint (juce::Graphics&) override;
    void mouseDown (const juce::MouseEvent&) override;
    void mouseDrag (const juce::MouseEvent&) override;
    void mouseUp (const juce::MouseEvent&) override;
    void mouseDoubleClick (const juce::MouseEvent&) override;
    void mouseWheelMove (const juce::MouseEvent&, const juce::MouseWheelDetails&) override;
    float flash = 0;
private:
    RoyalAkaiEditor& ed;
    int slot;
    float startV = 0;
    bool dragging = false;
};

// One pad. Click to play; drop a video or sound on it to sample; right-click for more.
class PadView : public juce::Component
{
public:
    PadView (RoyalAkaiEditor& e, int i) : ed (e), index (i) {}
    void paint (juce::Graphics&) override;
    void mouseDown (const juce::MouseEvent&) override;
    float flash = 0;
    bool dropHover = false;
private:
    RoyalAkaiEditor& ed;
    int index;
};

// Waveform: shows the selected pad's sound, or a loaded file with start/end markers to trim it.
class WaveView : public juce::Component
{
public:
    explicit WaveView (RoyalAkaiEditor& e) : ed (e) {}
    void paint (juce::Graphics&) override;
    void mouseDown (const juce::MouseEvent&) override;
    void mouseDrag (const juce::MouseEvent&) override;
    void mouseUp (const juce::MouseEvent&) override;
    void mouseWheelMove (const juce::MouseEvent&, const juce::MouseWheelDetails&) override;
    bool dropHover = false;
private:
    RoyalAkaiEditor& ed;
    int dragging = -1; // 0 = start, 1 = end
    double xToPos (float x) const;
    float posToX (double p) const;
};

class RoyalAkaiEditor : public juce::AudioProcessorEditor,
                        public juce::FileDragAndDropTarget,
                        private juce::Timer
{
public:
    explicit RoyalAkaiEditor (RoyalAkaiProcessor&);
    ~RoyalAkaiEditor() override;
    void paint (juce::Graphics&) override;
    void resized() override;
    void mouseDown (const juce::MouseEvent&) override;

    bool isInterestedInFileDrag (const juce::StringArray&) override;
    void fileDragEnter (const juce::StringArray&, int, int) override;
    void fileDragMove (const juce::StringArray&, int, int) override;
    void fileDragExit (const juce::StringArray&) override;
    void filesDropped (const juce::StringArray&, int, int) override;

    RoyalAkaiProcessor& proc;

    // the sound being trimmed
    struct Edit
    {
        bool active = false, loading = false;
        std::shared_ptr<juce::AudioBuffer<float>> buf;
        double sr = 44100, s = 0, e = 1, vs = 0, ve = 1;
        int pad = 0;
        juce::String name;
        juce::File file;
        juce::Image frame;
        double frameAt = -1;
        SamplePtr previous;   // the pad's sound before the drop, for Undo
    } edit;

    // Loads a video or sound and puts it straight on the pad (auto-trimmed).
    // The trim view then stays open on that pad; moving S/E updates the pad.
    void loadFile (const juce::File& f, int pad, bool showTrim = true);
    void chooseFile (int pad);
    void playEdit();      // play the pad, or stop it if it's sounding
    void applyEdit();     // put the S/E region on the pad
    void undoEdit();      // give the pad its old sound back
    void doneEdit();
    void toggleZoom();
    void updateFrame();
    void padMenu (int pad);
    void kitMenu();
    void hitPad (int pad, float vel);
    void setStatus (const juce::String& s) { status = s; repaint (statusArea); }
    juce::String padName (int i) const { return names[(size_t) i]; }
    bool padIsUser (int i) const { return userPad[(size_t) i]; }
    bool padHasSound (int i) const { return hasSound[(size_t) i]; }

private:
    void timerCallback() override;
    void refreshPads();
    int padAt (juce::Point<int> p) const;
    void setDropHover (int x, int y, bool on);

    juce::OwnedArray<KnobView> knobs;
    juce::OwnedArray<PadView> padViews;
    WaveView wave { *this };
    std::array<juce::String, 8> names;
    std::array<bool, 8> userPad {}, hasSound {};
    std::array<int, 8> lastHits {};
    int lastPadsVersion = -1, lastKnobMoves = 0, lastSel = -1, lastKit = -1;
    juce::Rectangle<int> kitPrev, kitName, kitNext, loadBtn, statusArea, waveBar;
    std::vector<std::pair<juce::Rectangle<int>, std::function<void()>>> barButtons, headButtons;
    // tempo detection (same method as the web app, see Tempo.h)
    void updateTempo();
    void setDetectedTempo();
    void scaleTempo (double k);
    int liveBpm = 0, lastHitCount = 0;
    double liveSmooth = 0, liveConf = 0;
    juce::String status;
    std::unique_ptr<juce::FileChooser> chooser;
    SamplePtr previewing;
    int frameJob = 0, loadJob = 0, tempoTick = 0;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR (RoyalAkaiEditor)
};
