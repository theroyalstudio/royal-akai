// Royal Akai self-test. Usage: RoyalAkaiTest <outDir> [mediaFile]
#include "../Source/PluginProcessor.h"
#include "../Source/PluginEditor.h"
#include "../Source/Tempo.h"

static int failures = 0;
static void check (bool ok, const juce::String& what)
{
    std::cout << (ok ? "ok   " : "FAIL ") << what << std::endl;
    if (! ok) ++failures;
}

static void pump (int ms) { juce::MessageManager::getInstance()->runDispatchLoopUntil (ms); }

static void snap (juce::Component& c, const juce::File& f)
{
    auto img = c.createComponentSnapshot (c.getLocalBounds(), true, 2.0f);
    f.deleteFile();
    juce::FileOutputStream out (f);
    juce::PNGImageFormat().writeImageToStream (img, out);
    std::cout << "wrote " << f.getFullPathName() << std::endl;
}

static juce::AudioBuffer<float> renderNotes (RoyalAkaiProcessor& p, std::vector<std::pair<int, juce::MidiMessage>> events, int total)
{
    juce::AudioBuffer<float> out (2, total), block (2, 512);
    for (int pos = 0; pos < total; pos += 512)
    {
        const int n = std::min (512, total - pos);
        block.setSize (2, n, false, false, true);
        juce::MidiBuffer midi;
        for (auto& [t, m] : events) if (t >= pos && t < pos + n) midi.addEvent (m, t - pos);
        p.processBlock (block, midi);
        for (int c = 0; c < 2; ++c) out.copyFrom (c, pos, block, c, 0, n);
    }
    return out;
}

static void writeWav (const juce::AudioBuffer<float>& b, const juce::File& f)
{
    f.deleteFile();
    juce::WavAudioFormat wav;
    std::unique_ptr<juce::AudioFormatWriter> w (wav.createWriterFor (new juce::FileOutputStream (f), 48000, 2, 16, {}, 0));
    w->writeFromAudioSampleBuffer (b, 0, b.getNumSamples());
}

int main (int argc, char** argv)
{
    juce::ScopedJuceInitialiser_GUI init;
    const juce::File outDir = argc > 1 ? juce::File (argv[1]) : juce::File::getCurrentWorkingDirectory();
    outDir.createDirectory();
    const double sr = 48000;

    check (kits::all().size() >= 20, "kits found: " + juce::String ((int) kits::all().size()));

    RoyalAkaiProcessor p;
    p.setPlayConfigDetails (0, 2, sr, 512);
    p.prepareToPlay (sr, 512);
    pump (300); // the reverb impulse loads in the background

    // 1. every pad of the first kit plays (LPD8 notes 36-43)
    std::vector<std::pair<int, juce::MidiMessage>> ev;
    const int gap = (int) (0.5 * sr);
    for (int i = 0; i < 8; ++i) ev.push_back ({ i * gap, juce::MidiMessage::noteOn (1, 36 + i, (juce::uint8) 110) });
    auto out = renderNotes (p, ev, gap * 8 + (int) sr);
    writeWav (out, outDir.getChildFile ("pads.wav"));
    for (int i = 0; i < 8; ++i)
    {
        const float pk = out.getMagnitude (i * gap, gap / 2);
        check (pk > 0.05f && pk < 4.0f, "pad " + juce::String (i + 1) + " (" + p.getPad (i)->name + ") peak " + juce::String (pk, 3));
    }
    bool finite = true;
    for (int c = 0; c < 2; ++c) for (int i = 0; i < out.getNumSamples(); ++i) finite &= std::isfinite (out.getSample (c, i));
    check (finite, "output has no NaN/inf");

    // 2. LPD8 knob 1 (CC 70) moves the filter; MK1 CC 2 moves resonance
    renderNotes (p, { { 0, juce::MidiMessage::controllerEvent (1, 70, 0) }, { 1, juce::MidiMessage::controllerEvent (1, 2, 127) } }, 512);
    check (p.apvts.getParameter ("cutoff")->getValue() < 0.01f, "CC 70 -> filter");
    check (p.apvts.getParameter ("res")->getValue() > 0.99f, "CC 2 -> resonance");
    p.apvts.getParameter ("res")->setValueNotifyingHost (0.1f);
    renderNotes (p, {}, (int) sr * 4); // let tails die
    auto filtered = renderNotes (p, { { 0, juce::MidiMessage::noteOn (1, 37, (juce::uint8) 110) } }, gap);
    std::cout << "     rms closed " << filtered.getRMSLevel (0, 0, filtered.getNumSamples()) << " open " << out.getRMSLevel (0, gap, gap) << std::endl;
    check (filtered.getRMSLevel (0, 0, filtered.getNumSamples()) < 0.5f * out.getRMSLevel (0, gap, gap), "closed filter is quieter");
    p.apvts.getParameter ("cutoff")->setValueNotifyingHost (1.0f);
    p.apvts.getParameter ("res")->setValueNotifyingHost (0.1f);

    // pad knob follows the last pad hit: knob 5 = pitch of pad 4
    renderNotes (p, { { 0, juce::MidiMessage::noteOn (1, 39, (juce::uint8) 100) }, { 10, juce::MidiMessage::controllerEvent (1, 74, 127) } }, 512);
    check (p.apvts.getParameter ("pitch4")->getValue() > 0.99f, "knob 5 -> pitch of the last pad hit (4)");
    p.apvts.getParameter ("pitch4")->setValueNotifyingHost (0.5f);

    // 3. program change picks a kit
    renderNotes (p, { { 0, juce::MidiMessage::programChange (1, 3) } }, 512);
    pump (100);
    check (p.getKit() == 3, "program change 4 -> kit " + kits::all()[3].name);

    // 4. FX at full do not blow up
    for (auto id : { "drive", "crush", "reverb", "delay", "delayfb", "hp" }) p.apvts.getParameter (id)->setValueNotifyingHost (1.0f);
    auto wild = renderNotes (p, { { 0, juce::MidiMessage::noteOn (1, 36, (juce::uint8) 127) }, { 4000, juce::MidiMessage::noteOn (1, 37, (juce::uint8) 127) } }, (int) sr * 3);
    writeWav (wild, outDir.getChildFile ("fx.wav"));
    const float wp = wild.getMagnitude (0, wild.getNumSamples());
    check (std::isfinite (wp) && wp > 0.01f && wp < 4.0f, "all FX up: peak " + juce::String (wp, 3));
    for (auto id : { "drive", "crush", "reverb", "delay", "delayfb", "hp" })
        p.apvts.getParameter (id)->setValueNotifyingHost (p.apvts.getParameter (id)->getDefaultValue());

    // 5. editor: screenshot, then load a file into pad 3, trim view, use it
    std::unique_ptr<juce::AudioProcessorEditor> base (p.createEditor());
    auto* ed = dynamic_cast<RoyalAkaiEditor*> (base.get());
    check (ed != nullptr, "editor opens");
    pump (100);
    snap (*ed, outDir.getChildFile ("editor.png"));

    juce::File media = argc > 2 ? juce::File (argv[2]) : juce::File();
    if (! media.existsAsFile())
    {
        // make a test sound: 1 s silence, a 0.5 s chirp, 2 s silence
        media = outDir.getChildFile ("test-sound.wav");
        juce::AudioBuffer<float> t (2, (int) (3.5 * sr));
        t.clear();
        for (int i = 0; i < (int) (0.5 * sr); ++i)
        {
            const float x = std::sin ((float) i * (0.02f + i * 1e-6f)) * 0.7f * (1.0f - i / (float) (0.5 * sr));
            t.setSample (0, (int) sr + i, x); t.setSample (1, (int) sr + i, x);
        }
        writeWav (t, media);
    }
    // drop a video/sound on pad 3: it goes straight onto the pad
    auto padCentre = [&] (int i)
    {
        for (auto* c : ed->getChildren())
            if (auto* pv = dynamic_cast<PadView*> (c))
                if (i-- == 0) return pv->getBounds().getCentre();
        return juce::Point<int>();
    };
    ed->filesDropped (juce::StringArray (media.getFullPathName()), padCentre (2).x, padCentre (2).y);
    for (int i = 0; i < 300 && ed->edit.loading; ++i) pump (50);
    pump (100);
    auto s = p.getPad (2);
    check (s != nullptr && s->user, "dropped file is on pad 3 right away: " + (s ? s->name : juce::String()));
    check (ed->edit.active && ed->edit.pad == 2, "trim view open on pad 3");
    if (ed->edit.active)
    {
        const double len = ed->edit.buf->getNumSamples() / ed->edit.sr;
        std::cout << "     length " << len << " s, auto trim " << ed->edit.s * len << " to " << ed->edit.e * len << std::endl;
        auto hit = renderNotes (p, { { 0, juce::MidiMessage::noteOn (1, 38, (juce::uint8) 120) } }, (int) sr);
        check (hit.getMagnitude (0, hit.getNumSamples()) > 0.05f, "pad 3 plays the new sound");
        pump (1500); // video frame
        snap (*ed, outDir.getChildFile ("editor-trim.png"));

        // move E: the pad updates as you let go
        const int before = s->buf.getNumSamples();
        ed->edit.e = ed->edit.s + (ed->edit.e - ed->edit.s) * 0.5;
        ed->applyEdit();
        check (p.getPad (2)->buf.getNumSamples() < before * 0.6, "trimming updates the pad");

        // undo gives the kit sound back
        ed->undoEdit();
        check (p.getPad (2) != nullptr && ! p.getPad (2)->user, "undo brings back the kit sound");
    }

    // drop three files on pad 6: they fill pads 6, 7, 8
    {
        juce::StringArray three { media.getFullPathName(), media.getFullPathName(), media.getFullPathName() };
        ed->filesDropped (three, padCentre (5).x, padCentre (5).y);
        for (int i = 0; i < 100; ++i) { pump (50); if (p.getPad (5)->user && p.getPad (6)->user && p.getPad (7)->user) break; }
        check (p.getPad (5)->user && p.getPad (6)->user && p.getPad (7)->user, "three files fill pads 6, 7, 8");
        check (ed->edit.active && ed->edit.pad == 7, "trim view on the last one (pad 8)");
        pump (200);
        snap (*ed, outDir.getChildFile ("editor-after.png"));
    }

    // saved state brings the sounds back (as in a saved Ableton set)
    {
        juce::MemoryBlock state;
        p.getStateInformation (state);
        std::cout << "     state size " << state.getSize() << " bytes" << std::endl;
        RoyalAkaiProcessor q;
        q.setStateInformation (state.getData(), (int) state.getSize());
        auto r = q.getPad (7), o = p.getPad (7);
        check (r != nullptr && r->user && r->name == o->name && std::abs (r->buf.getNumSamples() - o->buf.getNumSamples()) < 2,
               "state restores the user sounds");
        check (q.getKit() == p.getKit(), "state restores the kit");
    }

    // 7. lossless path: compressor off, effects neutral, volume at unity -> the pad's samples come out untouched
    {
        RoyalAkaiProcessor q;
        q.setPlayConfigDetails (0, 2, 44100, 512);
        q.prepareToPlay (44100, 512);
        auto set = [&] (const char* id, float v) { q.apvts.getParameter (id)->setValueNotifyingHost (v); };
        set ("comp", 0.0f); set ("reverb", 0.0f); set ("delay", 0.0f); set ("volume", std::sqrt (1.0f / 1.3f));
        renderNotes (q, {}, 44100); // let the smoothing settle
        auto o = renderNotes (q, { { 0, juce::MidiMessage::noteOn (1, 36, (juce::uint8) 127) } }, 4096);
        auto src = q.getPad (0);
        float maxErr = 0;
        for (int i = 0; i < 4096 && i < src->buf.getNumSamples(); ++i)
            maxErr = std::max (maxErr, std::abs (o.getSample (0, i) - src->buf.getSample (0, i)));
        check (maxErr < 1e-5f, "compressor off + neutral FX: sound passes untouched (max diff " + juce::String (maxErr, 8) + ")");

        // sample rate conversion: a 44.1k sound in a 48k session keeps a 15 kHz tone clean
        juce::AudioBuffer<float> tone (1, 44100);
        for (int i = 0; i < 44100; ++i) tone.setSample (0, i, (float) (0.5 * std::sin (2.0 * juce::MathConstants<double>::pi * 15000.0 * i / 44100.0)));
        auto rs = sample::resample (tone, 44100, 48000);
        double err = 0, sig = 0;
        for (int i = 2000; i < rs.getNumSamples() - 2000; ++i)
        {
            const double ref = 0.5 * std::sin (2.0 * juce::MathConstants<double>::pi * 15000.0 * i / 48000.0);
            err += (rs.getSample (0, i) - ref) * (rs.getSample (0, i) - ref); sig += ref * ref;
        }
        const double snr = 10.0 * std::log10 (sig / std::max (1e-20, err));
        check (snr > 80.0, "44.1k -> 48k at 15 kHz: " + juce::String (snr, 1) + " dB clean");
    }

    // 8. tempo detection (same cases as the web app's test)
    {
        juce::Random rnd (7);
        juce::Array<juce::var> tempoCases;
        auto run = [&] (double bpm, std::vector<double> pattern /* in beats */, double jitter, double bars = 3)
        {
            std::vector<double> t;
            const double beat = 60.0 / bpm;
            for (int b = 0; b < (int) bars; ++b)
                for (double x : pattern) t.push_back (1.0 + (b * 4 + x) * beat + (rnd.nextDouble() * 2 - 1) * jitter);
            const auto r = tempo::detect (t, t.back() + 0.01, tempo::setWindow);
            juce::Array<juce::var> times;
            for (double x : t) times.add (x);
            auto* o = new juce::DynamicObject();
            o->setProperty ("times", times); o->setProperty ("now", t.back() + 0.01);
            o->setProperty ("bpm", r.bpm); o->setProperty ("confidence", r.confidence);
            tempoCases.add (juce::var (o));
            return r;
        };
        struct Case { const char* name; double bpm; std::vector<double> pat; double jitter; int expect; };
        std::vector<Case> cases = {
            { "92 eighths", 92, { 0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5 }, 0.012, 92 },
            { "92 dotted", 92, { 0, 0.75, 1.5, 2, 2.75, 3.5 }, 0.012, 92 },
            { "128 quarters", 128, { 0, 1, 2, 3 }, 0.012, 128 },
            { "128 eighths", 128, { 0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5 }, 0.012, 128 },
            { "140", 140, { 0, 1, 1.5, 2, 3, 3.5 }, 0.012, 140 },
            { "170 reads as 85", 170, { 0, 1, 2, 3 }, 0.012, 85 },
            { "sloppy 100 (20 ms)", 100, { 0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5 }, 0.020, 100 },
        };
        for (auto& c : cases)
        {
            const auto r = run (c.bpm, c.pat, c.jitter);
            check (r.ok && std::abs (r.bpm - c.expect) <= 1, juce::String ("tempo ") + c.name + " -> " + juce::String (r.bpm) + " (conf " + juce::String (r.confidence, 2) + ")");
        }
        check (! tempo::detect ({ 1.0, 1.5, 2.0 }, 2.1, tempo::setWindow).ok, "tempo needs 6 hits");
        // for the cross-check against the web app's js/tempo.js (plugin/tests/tempo-crosscheck.mjs)
        outDir.getChildFile ("tempo-cases.json").replaceWithText (juce::JSON::toString (juce::var (tempoCases)));
    }

    base.reset();

    std::cout << (failures ? "FAILED: " + juce::String (failures) : juce::String ("ALL OK")) << std::endl;
    return failures ? 1 : 0;
}
