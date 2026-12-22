#include "PluginEditor.h"
#include "MediaLoader.h"

namespace
{
const juce::Colour ink { 0xffffffff }, paper { 0xff000000 }, rule { 0xff333333 }, quiet { 0xff8a8a8a }, dim { 0xff1a1a1a };

juce::Font font (float size, bool bold = false)
{
   #if JUCE_MAC
    const juce::String face = "Helvetica Neue";
   #else
    const juce::String face = juce::Font::getDefaultSansSerifFontName();
   #endif
    return juce::Font (juce::FontOptions (face, size, bold ? juce::Font::bold : juce::Font::plain));
}

juce::Font label() { return font (11.0f).withExtraKerningFactor (0.08f); }

juce::String fmtSec (double s)
{
    if (s < 10.0) return juce::String (s, 2) + " s";
    if (s < 60.0) return juce::String (s, 1) + " s";
    const int m = (int) (s / 60.0);
    return juce::String (m) + ":" + juce::String ((int) s % 60).paddedLeft ('0', 2);
}

juce::String shortName (const juce::File& f)
{
    auto n = f.getFileNameWithoutExtension();
    for (auto pre : { "IMG_", "VID_", "IMG", "VID", "RPReplay_" })
        if (n.startsWithIgnoreCase (pre)) { n = n.substring ((int) strlen (pre)); break; }
    n = n.trim().substring (0, 12);
    return n.isEmpty() ? juce::String ("Sound") : n;
}

constexpr int W = 780, H = 572, M = 18;
}

// ---------------- knobs ----------------

void KnobView::paint (juce::Graphics& g)
{
    auto* p = ed.proc.knobParam (slot);
    const auto key = ed.proc.getKnobKey (slot);
    const int ki = knobKeyIndex (key);
    if (p == nullptr || ki < 0) return;
    const auto& info = knobKeys()[(size_t) ki];
    const float v = p->getValue();
    const int sel = ed.proc.selectedPad.load();
    const auto accent = info.perPad ? padColour (sel) : ink;

    auto r = getLocalBounds();
    g.setFont (label());
    g.setColour (quiet);
    juce::String text = juce::String (info.label).toUpperCase();
    if (info.perPad) text << " " << (sel + 1);
    g.drawText (text, r.removeFromTop (16), juce::Justification::centred);

    const float size = std::min ((float) r.getWidth(), (float) r.getHeight() - 16.0f) - 6.0f;
    const auto c = juce::Point<float> ((float) getWidth() / 2.0f, (float) r.getY() + size / 2.0f + 4.0f);
    const float rad = size / 2.0f;
    const float a0 = -juce::MathConstants<float>::pi * 0.75f, span = juce::MathConstants<float>::pi * 1.5f;
    juce::Path bg, fg;
    bg.addCentredArc (c.x, c.y, rad, rad, 0, a0, a0 + span, true);
    g.setColour (rule);
    g.strokePath (bg, juce::PathStrokeType (2.0f, juce::PathStrokeType::curved, juce::PathStrokeType::rounded));
    fg.addCentredArc (c.x, c.y, rad, rad, 0, a0, a0 + span * std::max (0.001f, v), true);
    g.setColour (accent.interpolatedWith (ink, flash * 0.5f));
    g.strokePath (fg, juce::PathStrokeType (2.0f + flash * 1.5f, juce::PathStrokeType::curved, juce::PathStrokeType::rounded));

    g.setColour (ink);
    g.setFont (font (13.0f));
    g.drawText (formatParam (key, v), juce::Rectangle<float> (c.x - rad, c.y - 8.0f, rad * 2.0f, 16.0f), juce::Justification::centred);
}

void KnobView::mouseDown (const juce::MouseEvent& e)
{
    if (e.y < 16 || e.mods.isPopupMenu())
    {
        juce::PopupMenu m;
        const auto cur = ed.proc.getKnobKey (slot);
        int id = 1;
        for (auto& k : knobKeys())
            m.addItem (id++, juce::String (k.label) + (k.perPad ? "  (pad)" : ""), true, cur == k.id);
        m.showMenuAsync (juce::PopupMenu::Options().withTargetComponent (this),
            [this] (int r) { if (r > 0) { ed.proc.setKnobKey (slot, knobKeys()[(size_t) r - 1].id); repaint(); } });
        return;
    }
    if (auto* p = ed.proc.knobParam (slot))
    {
        startV = p->getValue();
        p->beginChangeGesture();
        dragging = true;
    }
}

void KnobView::mouseDrag (const juce::MouseEvent& e)
{
    if (! dragging) return;
    if (auto* p = ed.proc.knobParam (slot))
    {
        const float speed = e.mods.isShiftDown() ? 0.0015f : 0.006f;
        p->setValueNotifyingHost (juce::jlimit (0.0f, 1.0f, startV - (float) e.getDistanceFromDragStartY() * speed));
        repaint();
    }
}

void KnobView::mouseUp (const juce::MouseEvent&)
{
    if (! dragging) return;
    dragging = false;
    if (auto* p = ed.proc.knobParam (slot)) p->endChangeGesture();
}

void KnobView::mouseDoubleClick (const juce::MouseEvent& e)
{
    if (e.y < 16) return;
    if (auto* p = ed.proc.knobParam (slot))
    {
        p->beginChangeGesture();
        p->setValueNotifyingHost (p->getDefaultValue());
        p->endChangeGesture();
        repaint();
    }
}

void KnobView::mouseWheelMove (const juce::MouseEvent&, const juce::MouseWheelDetails& w)
{
    if (auto* p = ed.proc.knobParam (slot))
    {
        p->beginChangeGesture();
        p->setValueNotifyingHost (juce::jlimit (0.0f, 1.0f, p->getValue() + w.deltaY * 0.1f));
        p->endChangeGesture();
        repaint();
    }
}

// ---------------- pads ----------------

void PadView::paint (juce::Graphics& g)
{
    auto r = getLocalBounds().toFloat().reduced (1.0f);
    const bool has = ed.padHasSound (index);
    auto c = padColour (index);
    if (! has) c = c.withMultipliedSaturation (0.25f).withMultipliedBrightness (0.35f);
    c = c.interpolatedWith (ink, flash * 0.45f);
    const float shrink = flash * 2.0f;
    g.setColour (c);
    g.fillRoundedRectangle (r.reduced (shrink), 6.0f);

    if (ed.proc.selectedPad.load() == index)
    {
        g.setColour (ink);
        g.drawRoundedRectangle (r.reduced (shrink - 0.5f), 7.0f, 2.0f);
    }
    if (dropHover)
    {
        g.setColour (paper.withAlpha (0.35f));
        g.fillRoundedRectangle (r, 6.0f);
        g.setColour (ink);
        g.setFont (label());
        g.drawText ("DROP TO SAMPLE", getLocalBounds(), juce::Justification::centred);
        return;
    }

    auto t = getLocalBounds().reduced (9, 7);
    g.setColour (paper);
    g.setFont (font (11.0f, true));
    g.drawText (juce::String (index + 1), t.removeFromTop (14), juce::Justification::topLeft);
    if (ed.padIsUser (index))
        g.fillEllipse ((float) getWidth() - 16.0f, 10.0f, 6.0f, 6.0f);
    g.setFont (font (14.0f));
    g.drawText (ed.padName (index), t.removeFromBottom (18), juce::Justification::bottomLeft, true);
}

void PadView::mouseDown (const juce::MouseEvent& e)
{
    if (e.mods.isPopupMenu()) { ed.padMenu (index); return; }
    // harder towards the top of the pad
    const float vel = juce::jlimit (0.3f, 1.0f, 1.05f - (float) e.y / (float) std::max (1, getHeight()) * 0.6f);
    ed.hitPad (index, vel);
}

// ---------------- waveform / trim ----------------

double WaveView::xToPos (float x) const
{
    auto& E = ed.edit;
    return juce::jlimit (0.0, 1.0, E.vs + (double) x / std::max (1, getWidth()) * (E.ve - E.vs));
}

float WaveView::posToX (double p) const
{
    auto& E = ed.edit;
    return (float) ((p - E.vs) / std::max (1e-9, E.ve - E.vs) * getWidth());
}

static void drawWave (juce::Graphics& g, juce::Rectangle<int> area, const juce::AudioBuffer<float>& b,
                      double vs, double ve, double s, double e, juce::Colour on, juce::Colour offColour)
{
    const int n = b.getNumSamples();
    if (n == 0) return;
    const float* d = b.getReadPointer (0);
    const float* d2 = b.getReadPointer (b.getNumChannels() > 1 ? 1 : 0);
    const int w = area.getWidth();
    const float h = (float) area.getHeight(), mid = (float) area.getCentreY();
    const double step = n * (ve - vs) / w, off = n * vs;
    const int stride = std::max (1, (int) (step / 64.0));
    for (int x = 0; x < w; ++x)
    {
        float mn = 1, mx = -1;
        const int i0 = (int) (off + x * step), i1 = std::max (i0 + 1, (int) (off + (x + 1) * step));
        for (int i = i0; i < i1 && i < n; i += stride)
        {
            const float v = 0.5f * (d[i] + d2[i]);
            mn = std::min (mn, v); mx = std::max (mx, v);
        }
        if (mx < mn) continue;
        const double pos = vs + (double) x / w * (ve - vs);
        g.setColour (pos >= s && pos <= e ? on : offColour);
        g.fillRect ((float) (area.getX() + x), mid - mx * h * 0.48f, 1.0f, std::max (1.0f, (mx - mn) * h * 0.48f));
    }
}

void WaveView::paint (juce::Graphics& g)
{
    auto& E = ed.edit;
    g.fillAll (juce::Colour (0xff0c0c0c));
    auto r = getLocalBounds();

    if (E.loading)
    {
        g.setColour (quiet);
        g.setFont (font (12.0f));
        g.drawText ("Reading the sound…", r, juce::Justification::centred);
        return;
    }

    if (E.active && E.buf != nullptr)
    {
        drawWave (g, r, *E.buf, E.vs, E.ve, E.s, E.e, padColour (E.pad), juce::Colour (0xff444444));
        if (E.frame.isValid())
        {
            const float fh = (float) r.getHeight() - 16.0f;
            const float fw = fh * (float) E.frame.getWidth() / (float) std::max (1, E.frame.getHeight());
            const float sx = juce::jlimit (0.0f, (float) getWidth() - fw, posToX (E.s) + 4.0f);
            g.setOpacity (0.9f);
            g.drawImage (E.frame, juce::Rectangle<float> (sx, 8.0f, fw, fh), juce::RectanglePlacement::centred);
            g.setOpacity (1.0f);
        }
        constexpr float T = 18.0f;
        for (int side = 0; side < 2; ++side)
        {
            const double v = side ? E.e : E.s;
            float x = posToX (v);
            const bool out = x < 0 || x > (float) getWidth();
            x = juce::jlimit (1.0f, (float) getWidth() - 1.0f, x);
            g.setColour (ink.withAlpha (out ? 0.45f : 1.0f));
            g.fillRect (x - (side ? 1.0f : 0.0f), 0.0f, 1.5f, (float) getHeight());
            const float tx = side ? x - T : x;
            g.fillRect (tx, 0.0f, T, T);
            g.setColour (paper);
            g.setFont (font (11.0f, true));
            g.drawText (side ? "E" : "S", juce::Rectangle<float> (tx, 0.0f, T, T), juce::Justification::centred);
        }
    }
    else
    {
        const int sel = ed.proc.selectedPad.load();
        if (auto s = ed.proc.getPad (sel); s != nullptr)
            drawWave (g, r.reduced (0, 10), s->buf, 0, 1, 0, 1, padColour (sel).withAlpha (0.8f), quiet);
        g.setColour (quiet);
        g.setFont (font (12.0f));
        g.drawText ("Drop videos or sounds on a pad", r.reduced (10, 6), juce::Justification::topRight);
    }
    if (dropHover)
    {
        g.setColour (ink.withAlpha (0.12f));
        g.fillRect (r);
        g.setColour (ink);
        g.setFont (label());
        g.drawText ("DROP TO SAMPLE INTO PAD " + juce::String (ed.proc.selectedPad.load() + 1), r, juce::Justification::centred);
    }
}

void WaveView::mouseDown (const juce::MouseEvent& e)
{
    auto& E = ed.edit;
    if (! E.active) { ed.chooseFile (ed.proc.selectedPad.load()); return; }
    const float xs = posToX (E.s), xe = posToX (E.e);
    dragging = std::abs ((float) e.x - xs) <= std::abs ((float) e.x - xe) ? 0 : 1;
    mouseDrag (e);
}

void WaveView::mouseDrag (const juce::MouseEvent& e)
{
    auto& E = ed.edit;
    if (! E.active || dragging < 0) return;
    const double p = xToPos ((float) e.x);
    const double minGap = 64.0 / std::max (64, E.buf->getNumSamples());
    if (dragging == 0) E.s = std::min (p, E.e - minGap);
    else E.e = std::max (p, E.s + minGap);
    repaint();
    ed.repaint();
}

void WaveView::mouseUp (const juce::MouseEvent&)
{
    if (dragging >= 0 && ed.edit.active)
    {
        ed.updateFrame();
        ed.applyEdit();
    }
    dragging = -1;
}

void WaveView::mouseWheelMove (const juce::MouseEvent& e, const juce::MouseWheelDetails& w)
{
    auto& E = ed.edit;
    if (! E.active) return;
    const double at = xToPos ((float) e.x), span = E.ve - E.vs;
    const double ns = juce::jlimit (0.002, 1.0, span * (w.deltaY > 0 ? 0.8 : 1.25));
    E.vs = juce::jlimit (0.0, 1.0 - ns, at - (at - E.vs) / span * ns);
    E.ve = E.vs + ns;
    repaint();
    ed.repaint();
}

// ---------------- editor ----------------

RoyalAkaiEditor::RoyalAkaiEditor (RoyalAkaiProcessor& p) : AudioProcessorEditor (p), proc (p)
{
    for (int i = 0; i < 8; ++i)
    {
        addAndMakeVisible (knobs.add (new KnobView (*this, i)));
        addAndMakeVisible (padViews.add (new PadView (*this, i)));
    }
    addAndMakeVisible (wave);
    for (int i = 0; i < 8; ++i) lastHits[(size_t) i] = proc.hits[(size_t) i].load();
    lastKnobMoves = proc.knobMoves.load();
    setSize (W, H);
    refreshPads();
    startTimerHz (30);
}

RoyalAkaiEditor::~RoyalAkaiEditor() { stopTimer(); }

void RoyalAkaiEditor::resized()
{
    auto r = getLocalBounds().reduced (M, 0);
    r.removeFromTop (44);
    auto kr = r.removeFromTop (104).withTrimmedTop (12);
    const int kw = kr.getWidth() / 8;
    for (int i = 0; i < 8; ++i) knobs[i]->setBounds (kr.getX() + i * kw, kr.getY(), kw, kr.getHeight());
    r.removeFromTop (12);
    wave.setBounds (r.removeFromTop (132));
    waveBar = r.removeFromTop (34);
    r.removeFromBottom (M);
    // LPD8 layout: pads 1-4 on the bottom row, 5-8 on the top row
    const int gap = 8, pw = (r.getWidth() - gap * 3) / 4, ph = (r.getHeight() - gap) / 2;
    for (int i = 0; i < 8; ++i)
    {
        const int col = i % 4, row = i < 4 ? 1 : 0;
        padViews[i]->setBounds (r.getX() + col * (pw + gap), r.getY() + row * (ph + gap), pw, ph);
    }
}

void RoyalAkaiEditor::paint (juce::Graphics& g)
{
    g.fillAll (paper);
    auto top = getLocalBounds().reduced (M, 0).removeFromTop (44);

    g.setColour (ink);
    g.setFont (font (15.0f, true));
    g.drawText ("Royal Akai", top.removeFromLeft (110), juce::Justification::centredLeft);

    // kit picker: ‹ Name ›
    const auto& list = kits::all();
    const int k = proc.getKit();
    const juce::String kn = k < (int) list.size() ? list[(size_t) k].name : juce::String ("–");
    g.setFont (font (15.0f));
    kitPrev = top.removeFromLeft (22);
    const int nameW = std::max (60, juce::GlyphArrangement::getStringWidthInt (g.getCurrentFont(), kn) + 10);
    kitName = top.removeFromLeft (nameW);
    kitNext = top.removeFromLeft (22);
    g.setColour (quiet);
    g.drawText (juce::CharPointer_UTF8 ("\xe2\x80\xb9"), kitPrev, juce::Justification::centred);
    g.drawText (juce::CharPointer_UTF8 ("\xe2\x80\xba"), kitNext, juce::Justification::centred);
    g.setColour (ink);
    g.drawText (kn, kitName, juce::Justification::centred);

    g.setFont (label());
    headButtons.clear();
    auto headButton = [&] (juce::Rectangle<int> b, const juce::String& text, bool on, std::function<void()> fn)
    {
        g.setColour (on ? ink : quiet);
        g.drawText (text, b, juce::Justification::centredLeft);
        if (on) g.fillRect (b.getX(), b.getCentreY() + 8, juce::GlyphArrangement::getStringWidthInt (g.getCurrentFont(), text), 1);
        headButtons.push_back ({ b, std::move (fn) });
    };
    loadBtn = top.removeFromRight (40);
    g.setColour (quiet);
    g.drawText ("LOAD", loadBtn, juce::Justification::centredRight);
    top.removeFromRight (16);
    const bool comp = proc.apvts.getRawParameterValue ("comp")->load() > 0.5f;
    headButton (top.removeFromRight (46), "COMP", comp, [this]
    {
        auto* p = proc.apvts.getParameter ("comp");
        p->beginChangeGesture(); p->setValueNotifyingHost (p->getValue() > 0.5f ? 0.0f : 1.0f); p->endChangeGesture();
        setStatus (p->getValue() > 0.5f ? "Compressor on" : "Compressor off: the sound passes untouched");
        repaint();
    });

    // tempo: TEMPO 94  SET  x2  /2
    top.removeFromLeft (24);
    auto tb = top.removeFromLeft (230);
    g.setColour (quiet);
    g.drawText ("TEMPO", tb.removeFromLeft (52), juce::Justification::centredLeft);
    g.setFont (font (15.0f));
    const juce::String bpmText = liveBpm > 0 ? (liveConf >= tempo::minConfidence ? juce::String (liveBpm) : "~" + juce::String (liveBpm)) : juce::String ("-");
    g.setColour (liveBpm > 0 && liveConf >= tempo::minConfidence ? ink : quiet);
    g.drawText (bpmText, tb.removeFromLeft (40), juce::Justification::centredLeft);
    g.setFont (label());
    const double used = proc.setTempo.load();
    headButton (tb.removeFromLeft (used > 0 ? 64 : 34), used > 0 ? "SET " + juce::String (juce::roundToInt (used)) : juce::String ("SET"), used > 0, [this] { setDetectedTempo(); });
    tb.removeFromLeft (6);
    headButton (tb.removeFromLeft (26), juce::CharPointer_UTF8 ("\xc3\x97" "2"), false, [this] { scaleTempo (2.0); });
    headButton (tb.removeFromLeft (26), juce::CharPointer_UTF8 ("\xc3\xb7" "2"), false, [this] { scaleTempo (0.5); });

    statusArea = top.reduced (8, 0);
    g.setColour (quiet);
    g.drawText (status, statusArea, juce::Justification::centredRight, true);

    g.setColour (rule);
    g.fillRect (M, 44, getWidth() - 2 * M, 1);

    // bar under the waveform
    barButtons.clear();
    auto bar = waveBar;
    g.setFont (label());
    auto button = [&] (const juce::String& text, bool strong, std::function<void()> fn)
    {
        const int w = juce::GlyphArrangement::getStringWidthInt (g.getCurrentFont(), text) + 4;
        auto b = bar.removeFromLeft (w);
        bar.removeFromLeft (18);
        g.setColour (strong ? ink : quiet);
        g.drawText (text, b, juce::Justification::centredLeft);
        if (strong) g.fillRect (b.getX(), b.getCentreY() + 8, b.getWidth() - 4, 1);
        barButtons.push_back ({ b, std::move (fn) });
    };
    if (edit.active && edit.buf != nullptr)
    {
        const bool playing = (proc.playingMask.load() & (1u << edit.pad)) != 0u;
        button (playing ? "STOP" : "PLAY", false, [this] { playEdit(); });
        button (edit.vs > 0 || edit.ve < 1 ? "FULL" : "ZOOM", false, [this] { toggleZoom(); });
        button ("UNDO", false, [this] { undoEdit(); });
        button ("DONE", true, [this] { doneEdit(); });
        const double len = edit.buf->getNumSamples() / edit.sr;
        g.setColour (quiet);
        g.drawText ("Pad " + juce::String (edit.pad + 1) + "  " + fmtSec (edit.s * len) + " to " + fmtSec (edit.e * len) + "  (" + fmtSec ((edit.e - edit.s) * len) + ")",
                    bar, juce::Justification::centredRight, true);
    }
    else
    {
        const int sel = proc.selectedPad.load();
        button ("LOAD INTO PAD " + juce::String (sel + 1), false, [this, sel] { chooseFile (sel); });
        if (padIsUser (sel)) button ("BACK TO KIT SOUND", false, [this, sel] { proc.revertPad (sel); });
        g.setColour (quiet);
        g.drawText ("Pad " + juce::String (sel + 1) + ": " + padName (sel), bar, juce::Justification::centredRight, true);
    }
}

void RoyalAkaiEditor::mouseDown (const juce::MouseEvent& e)
{
    const auto p = e.getPosition();
    const int n = (int) kits::all().size();
    if (kitPrev.contains (p)) { proc.setKit (proc.getKit() - 1); return; }
    if (kitNext.contains (p)) { proc.setKit (proc.getKit() + 1); return; }
    if (kitName.contains (p) && n > 0) { kitMenu(); return; }
    if (loadBtn.contains (p)) { chooseFile (proc.selectedPad.load()); return; }
    for (auto* list : { &barButtons, &headButtons })
        for (auto& b : *list)
            if (b.first.contains (p)) { auto fn = b.second; fn(); return; }
}

void RoyalAkaiEditor::kitMenu()
{
    juce::PopupMenu m;
    const auto& list = kits::all();
    for (int i = 0; i < (int) list.size(); ++i)
        m.addItem (i + 1, list[(size_t) i].name, true, i == proc.getKit());
    m.showMenuAsync (juce::PopupMenu::Options().withTargetScreenArea (localAreaToGlobal (kitName)),
        [this] (int r) { if (r > 0) proc.setKit (r - 1); });
}

void RoyalAkaiEditor::padMenu (int pad)
{
    proc.selectedPad.store (pad);
    juce::PopupMenu m;
    m.addItem (1, "Load a video or sound...");
    m.addItem (2, "Back to the kit sound", padIsUser (pad));
    juce::PopupMenu choke;
    const int cur = proc.getPad (pad) != nullptr ? proc.getPad (pad)->choke : 0;
    choke.addItem (10, "None", true, cur == 0);
    for (int i = 1; i <= 3; ++i) choke.addItem (10 + i, "Group " + juce::String (i), true, cur == i);
    m.addSubMenu ("Choke (pads in a group cut each other)", choke);
    m.showMenuAsync (juce::PopupMenu::Options().withTargetComponent (padViews[pad]),
        [this, pad] (int r)
        {
            if (r == 1) chooseFile (pad);
            else if (r == 2) proc.revertPad (pad);
            else if (r >= 10)
                if (auto s = proc.getPad (pad))
                {
                    auto copy = std::make_shared<Sample> (*s);
                    copy->choke = r - 10;
                    // keep the pad's settings: setPad resets them, so restore after
                    std::array<float, 3> keep {};
                    const char* ids[] = { "pitch", "start", "decay" };
                    for (int i = 0; i < 3; ++i) if (auto* p = proc.param (ids[i], pad)) keep[(size_t) i] = p->getValue();
                    proc.setPad (pad, copy);
                    for (int i = 0; i < 3; ++i) if (auto* p = proc.param (ids[i], pad)) p->setValueNotifyingHost (keep[(size_t) i]);
                }
            repaint();
        });
}

void RoyalAkaiEditor::hitPad (int pad, float vel)
{
    if (edit.active && edit.pad != pad) doneEdit(); // the trim is already on its pad
    proc.selectedPad.store (pad);
    proc.triggerPad (pad, vel);
}

// ----- loading and trimming -----

void RoyalAkaiEditor::chooseFile (int pad)
{
    chooser = std::make_unique<juce::FileChooser> ("Choose a video or sound", juce::File(),
        "*.mov;*.mp4;*.m4v;*.wav;*.aif;*.aiff;*.flac;*.mp3;*.m4a;*.aac;*.caf;*.ogg");
    chooser->launchAsync (juce::FileBrowserComponent::openMode | juce::FileBrowserComponent::canSelectFiles,
        [this, pad] (const juce::FileChooser& fc)
        {
            const auto f = fc.getResult();
            if (f.existsAsFile()) loadFile (f, pad);
        });
}

void RoyalAkaiEditor::loadFile (const juce::File& f, int pad, bool showTrim)
{
    const int job = ++loadJob;
    if (showTrim)
    {
        edit = Edit();
        edit.loading = true;
        edit.pad = pad;
        edit.file = f;
        edit.name = shortName (f);
        proc.selectedPad.store (pad);
    }
    setStatus ("Reading " + f.getFileName());
    wave.repaint();
    repaint();

    juce::Component::SafePointer<RoyalAkaiEditor> safe (this);
    juce::Thread::launch ([safe, f, pad, job, showTrim]
    {
        auto buf = std::make_shared<juce::AudioBuffer<float>>();
        double sr = 44100;
        juce::String err;
        const bool ok = media::load (f, *buf, sr, err);
        // find the sound; long files (videos, voice memos) take the first 4 s of it
        double s = 0, e = 1;
        if (ok && buf->getNumSamples() >= 64)
        {
            std::tie (s, e) = sample::autoTrim (*buf);
            const double dur = buf->getNumSamples() / sr;
            if (dur > 8.0) e = std::min (e, s + 4.0 / dur);
        }
        juce::MessageManager::callAsync ([safe, f, buf, sr, ok, err, pad, job, showTrim, s, e]
        {
            if (safe == nullptr) return;
            auto& ed = *safe;
            const bool latest = showTrim && job == ed.loadJob;
            if (! ok || buf->getNumSamples() < 64)
            {
                if (latest) ed.edit = Edit();
                ed.setStatus (err.isNotEmpty() ? err : "Can't read " + f.getFileName());
                ed.repaint();
                return;
            }
            // straight onto the pad
            auto smp = std::make_shared<Sample>();
            smp->buf = sample::crop (*buf, s, e);
            smp->sampleRate = sr;
            smp->name = shortName (f);
            smp->user = true;
            auto previous = ed.proc.getPad (pad);
            ed.proc.setPad (pad, smp);
            ed.proc.triggerPad (pad, 0.9f);
            if (showTrim) ed.setStatus (juce::String (media::isVideo (f) ? "Video" : "Sound") + " on pad " + juce::String (pad + 1));

            if (latest)
            {
                auto& E = ed.edit;
                E = Edit();
                E.active = true;
                E.pad = pad;
                E.file = f;
                E.name = smp->name;
                E.buf = buf;
                E.sr = sr;
                E.s = s; E.e = e;
                E.previous = previous;
                const double dur = buf->getNumSamples() / sr;
                if (dur > 8.0)
                {
                    E.vs = std::max (0.0, s - 1.0 / dur);
                    E.ve = std::min (1.0, e + 2.0 / dur);
                }
                ed.proc.selectedPad.store (pad);
                ed.updateFrame();
            }
            ed.repaint();
        });
    });
}

void RoyalAkaiEditor::updateFrame()
{
    if (! edit.active || ! media::isVideo (edit.file)) return;
    const double t = edit.s * edit.buf->getNumSamples() / edit.sr;
    if (std::abs (t - edit.frameAt) < 0.02) return;
    edit.frameAt = t;
    const int job = ++frameJob;
    juce::Component::SafePointer<RoyalAkaiEditor> safe (this);
    const auto f = edit.file;
    juce::Thread::launch ([safe, f, t, job]
    {
        auto img = media::frame (f, t, 240);
        juce::MessageManager::callAsync ([safe, img, job]
        {
            if (safe == nullptr || job != safe->frameJob) return;
            safe->edit.frame = img;
            safe->wave.repaint();
        });
    });
}

void RoyalAkaiEditor::playEdit()
{
    if (! edit.active) return;
    if ((proc.playingMask.load() & (1u << edit.pad)) != 0u) proc.stopPad (edit.pad);
    else proc.triggerPad (edit.pad, 0.9f);
}

void RoyalAkaiEditor::applyEdit()
{
    if (! edit.active || edit.buf == nullptr) return;
    const double len = (edit.e - edit.s) * edit.buf->getNumSamples() / edit.sr;
    if (len > 60.0) { setStatus ("Trim to 60 s or less"); return; }
    auto s = std::make_shared<Sample>();
    s->buf = sample::crop (*edit.buf, edit.s, edit.e);
    s->sampleRate = edit.sr;
    s->name = edit.name;
    s->user = true;
    if (auto cur = proc.getPad (edit.pad)) s->choke = cur->choke;
    proc.setPad (edit.pad, s, false);
    proc.stopPad (edit.pad);
    proc.triggerPad (edit.pad, 0.9f);
    repaint();
}

void RoyalAkaiEditor::undoEdit()
{
    if (! edit.active) return;
    const int pad = edit.pad;
    if (edit.previous != nullptr && edit.previous->user) proc.setPad (pad, edit.previous);
    else proc.revertPad (pad);
    setStatus ("Pad " + juce::String (pad + 1) + " is back");
    edit = Edit();
    repaint();
}

void RoyalAkaiEditor::doneEdit()
{
    edit = Edit();
    setStatus ({});
    repaint();
}

void RoyalAkaiEditor::toggleZoom()
{
    if (! edit.active) return;
    if (edit.vs > 0 || edit.ve < 1) { edit.vs = 0; edit.ve = 1; }
    else
    {
        const double span = edit.e - edit.s, pad = std::max (span * 0.15, 0.002);
        edit.vs = std::max (0.0, edit.s - pad);
        edit.ve = std::min (1.0, edit.e + pad);
    }
    repaint();
}

// ----- drag and drop -----

bool RoyalAkaiEditor::isInterestedInFileDrag (const juce::StringArray& files)
{
    for (auto& f : files) if (media::canTry (juce::File (f))) return true;
    return false;
}

int RoyalAkaiEditor::padAt (juce::Point<int> p) const
{
    for (int i = 0; i < 8; ++i) if (padViews[i]->getBounds().contains (p)) return i;
    return -1;
}

void RoyalAkaiEditor::setDropHover (int x, int y, bool on)
{
    const int pad = on ? padAt ({ x, y }) : -1;
    for (int i = 0; i < 8; ++i)
    {
        const bool h = i == pad;
        if (padViews[i]->dropHover != h) { padViews[i]->dropHover = h; padViews[i]->repaint(); }
    }
    const bool w = on && pad < 0;
    if (wave.dropHover != w) { wave.dropHover = w; wave.repaint(); }
}

void RoyalAkaiEditor::fileDragEnter (const juce::StringArray&, int x, int y) { setDropHover (x, y, true); }
void RoyalAkaiEditor::fileDragMove (const juce::StringArray&, int x, int y) { setDropHover (x, y, true); }
void RoyalAkaiEditor::fileDragExit (const juce::StringArray&) { setDropHover (0, 0, false); }

void RoyalAkaiEditor::filesDropped (const juce::StringArray& files, int x, int y)
{
    setDropHover (0, 0, false);
    juce::Array<juce::File> media;
    for (auto& path : files)
        if (media::canTry (juce::File (path))) media.add (juce::File (path));
    if (media.isEmpty()) return;
    // on a pad: that pad; anywhere else: the selected pad. More files fill the next pads.
    const int at = padAt ({ x, y });
    const int first = at >= 0 ? at : proc.selectedPad.load();
    const int n = std::min (media.size(), 8);
    for (int i = 0; i < n; ++i)
        loadFile (media[i], (first + i) % 8, i == n - 1);
}

// ----- refresh -----

void RoyalAkaiEditor::refreshPads()
{
    for (int i = 0; i < 8; ++i)
    {
        auto s = proc.getPad (i);
        names[(size_t) i] = s != nullptr ? s->name : juce::String ("Empty");
        userPad[(size_t) i] = s != nullptr && s->user;
        hasSound[(size_t) i] = s != nullptr;
    }
}

void RoyalAkaiEditor::updateTempo()
{
    // step 9: on every new hit, smooth towards the live estimate; show it when it moves 1 BPM or more
    const auto hits = proc.recentHits();
    if ((int) hits.size() == lastHitCount && ++tempoTick % 15 != 0) return;
    const bool newHit = (int) hits.size() != lastHitCount;
    lastHitCount = (int) hits.size();
    const auto r = tempo::detect (hits, proc.clockNow(), tempo::liveWindow);
    const int before = liveBpm;
    if (r.bpm <= 0) { liveBpm = 0; liveSmooth = 0; liveConf = 0; }
    else if (newHit || liveBpm == 0)
    {
        liveSmooth = liveSmooth <= 0 ? r.bpm : liveSmooth + 0.35 * (r.bpm - liveSmooth);
        if (liveBpm == 0 || std::abs (liveSmooth - liveBpm) >= 1.0) liveBpm = juce::roundToInt (liveSmooth);
        liveConf = r.confidence;
    }
    if (liveBpm != before) repaint (0, 0, getWidth(), 44);
}

void RoyalAkaiEditor::setDetectedTempo()
{
    const auto r = tempo::detect (proc.recentHits(), proc.clockNow(), tempo::setWindow);
    if (! r.ok)
    {
        setStatus (r.bpm > 0 ? "Not sure yet, keep playing" : "Play at least 6 hits first");
        return;
    }
    proc.setTempo.store (r.bpm);
    juce::SystemClipboard::copyTextToClipboard (juce::String (r.bpm));
    setStatus (juce::String (r.bpm) + " BPM copied. Paste it into Ableton's tempo");
    repaint();
}

void RoyalAkaiEditor::scaleTempo (double k)
{
    double t = proc.setTempo.load();
    if (t <= 0) t = liveBpm;
    if (t <= 0) return;
    t = juce::jlimit (60.0, 180.0, std::round (t * k));
    proc.setTempo.store (t);
    juce::SystemClipboard::copyTextToClipboard (juce::String ((int) t));
    setStatus (juce::String ((int) t) + " BPM copied");
    repaint();
}

void RoyalAkaiEditor::timerCallback()
{
    updateTempo();
    bool all = false;
    if (const int v = proc.padsVersion.load(); v != lastPadsVersion) { lastPadsVersion = v; refreshPads(); all = true; }
    if (const int k = proc.getKit(); k != lastKit) { lastKit = k; all = true; }
    if (const int s = proc.selectedPad.load(); s != lastSel) { lastSel = s; all = true; }

    for (int i = 0; i < 8; ++i)
    {
        auto* pv = padViews[i];
        if (const int h = proc.hits[(size_t) i].load(); h != lastHits[(size_t) i]) { lastHits[(size_t) i] = h; pv->flash = 1.0f; }
        if (pv->flash > 0.0f) { pv->flash = std::max (0.0f, pv->flash - 0.12f); pv->repaint(); }
    }
    if (const int km = proc.knobMoves.load(); km != lastKnobMoves)
    {
        lastKnobMoves = km;
        if (const int s = proc.lastKnob.load(); s >= 0) knobs[s]->flash = 1.0f;
    }
    for (auto* kv : knobs)
    {
        if (kv->flash > 0.0f) kv->flash = std::max (0.0f, kv->flash - 0.1f);
        kv->repaint(); // values can change from the host or the LPD8
    }
    if (all) { repaint(); wave.repaint(); for (auto* p : padViews) p->repaint(); }
}
