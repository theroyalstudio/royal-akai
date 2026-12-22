#include "PluginProcessor.h"
#include "PluginEditor.h"

// ---------- knob keys and formatting (same as PARAMS in js/audio.js) ----------

const std::vector<KnobKey>& knobKeys()
{
    static const std::vector<KnobKey> k = {
        { "cutoff", "Filter", false, 1.0f },  { "res", "Reso", false, 0.1f },
        { "reverb", "Reverb", false, 0.15f }, { "delay", "Delay", false, 0.0f },
        { "pitch", "Pitch", true, 0.5f },     { "start", "Start", true, 0.0f },
        { "decay", "Decay", true, 1.0f },     { "volume", "Volume", false, 0.8f },
        { "hp", "Hi-pass", false, 0.0f },     { "drive", "Drive", false, 0.0f },
        { "crush", "Crush", false, 0.0f },    { "delayfb", "Echo FB", false, 0.4f },
    };
    return k;
}

int knobKeyIndex (const juce::String& id)
{
    auto& k = knobKeys();
    for (int i = 0; i < (int) k.size(); ++i) if (id == k[(size_t) i].id) return i;
    return -1;
}

static juce::String hz (float f)
{
    if (f >= 1000.0f) return juce::String (f / 1000.0f, f >= 10000.0f ? 0 : 1) + "k";
    return juce::String (juce::roundToInt (f));
}
static int semis (float v) { return juce::roundToInt ((v - 0.5f) * 24.0f); }

juce::String formatParam (const juce::String& key, float v)
{
    const auto pct = juce::String (juce::roundToInt (v * 100.0f)) + "%";
    if (key == "cutoff") return hz (40.0f * std::pow (2.0f, v * 9.0f));
    if (key == "res") return juce::String (juce::roundToInt (v * 100.0f));
    if (key == "pitch") { const int s = semis (v); return (s > 0 ? "+" : "") + juce::String (s) + "st"; }
    if (key == "hp") return v < 0.01f ? "OFF" : hz (20.0f * std::pow (2.0f, v * 8.6f));
    if (key == "crush") return v < 0.01f ? "OFF" : juce::String (16 - juce::roundToInt (v * 12.0f)) + "bit";
    return pct;
}

static const char* globalIds[] = { "cutoff", "res", "reverb", "delay", "delayfb", "volume", "hp", "drive", "crush" };
static const char* defaultKnobs[] = { "cutoff", "res", "reverb", "delay", "pitch", "start", "decay", "volume" };

static juce::AudioProcessorValueTreeState::ParameterLayout makeLayout()
{
    juce::AudioProcessorValueTreeState::ParameterLayout layout;
    auto add = [&] (const juce::String& id, const juce::String& name, const juce::String& key, float def)
    {
        layout.add (std::make_unique<juce::AudioParameterFloat> (
            juce::ParameterID { id, 1 }, name, juce::NormalisableRange<float> (0.0f, 1.0f), def,
            juce::AudioParameterFloatAttributes().withStringFromValueFunction (
                [key] (float v, int) { return formatParam (key, v); })));
    };
    for (auto& k : knobKeys())
        if (! k.perPad) add (k.id, k.label, k.id, k.def);
    for (int p = 0; p < 8; ++p)
        for (auto& k : knobKeys())
            if (k.perPad)
                add (juce::String (k.id) + juce::String (p + 1), "Pad " + juce::String (p + 1) + " " + k.label, k.id, k.def);
    layout.add (std::make_unique<juce::AudioParameterBool> (juce::ParameterID { "comp", 1 }, "Compressor", true));
    return layout;
}

// ---------- processor ----------

RoyalAkaiProcessor::RoyalAkaiProcessor()
    : AudioProcessor (BusesProperties().withOutput ("Output", juce::AudioChannelSet::stereo(), true)),
      apvts (*this, nullptr, "params", makeLayout())
{
    for (auto& h : pendingHit) h.store (-1.0f);
    for (int i = 0; i < 8; ++i) knobSlot[(size_t) i].store (knobKeyIndex (defaultKnobs[i]));

    for (auto& k : knobKeys())
    {
        std::array<juce::RangedAudioParameter*, numPads> row {};
        for (int p = 0; p < numPads; ++p)
            row[(size_t) p] = apvts.getParameter (k.perPad ? juce::String (k.id) + juce::String (p + 1) : juce::String (k.id));
        paramTable.push_back (row);
    }
    for (int p = 0; p < numPads; ++p)
    {
        pitchP[(size_t) p] = apvts.getRawParameterValue ("pitch" + juce::String (p + 1));
        startP[(size_t) p] = apvts.getRawParameterValue ("start" + juce::String (p + 1));
        decayP[(size_t) p] = apvts.getRawParameterValue ("decay" + juce::String (p + 1));
    }
    for (int i = 0; i < 9; ++i) gp[i] = apvts.getRawParameterValue (globalIds[i]);
    compP = apvts.getRawParameterValue ("comp");

    setKit (0);
    startTimerHz (4);
}

RoyalAkaiProcessor::~RoyalAkaiProcessor() { cancelPendingUpdate(); stopTimer(); }

bool RoyalAkaiProcessor::isBusesLayoutSupported (const BusesLayout& l) const
{
    return l.getMainOutputChannelSet() == juce::AudioChannelSet::stereo();
}

void RoyalAkaiProcessor::prepareToPlay (double sampleRate, int samplesPerBlock)
{
    const bool changed = std::abs (sampleRate - sr) > 0.5;
    sr = sampleRate;
    if (changed)
        for (int i = 0; i < numPads; ++i)
            if (auto s = getPad (i)) install (i, s);
    fx.prepare (sampleRate, samplesPerBlock);
    for (auto& v : voices) { v.active = false; }
}

// ----- pads -----

SamplePtr RoyalAkaiProcessor::getPad (int i) const
{
    const juce::SpinLock::ScopedLockType l (padLock);
    return pads[(size_t) i] != nullptr ? pads[(size_t) i]->src : SamplePtr();
}

void RoyalAkaiProcessor::retire (PlayPtr s)
{
    if (s != nullptr) graveyard.push_back (std::move (s));
}

void RoyalAkaiProcessor::install (int i, SamplePtr s)
{
    auto play = sample::makePlay (std::move (s), sr);
    PlayPtr old;
    {
        const juce::SpinLock::ScopedLockType l (padLock);
        old = std::move (pads[(size_t) i]);
        pads[(size_t) i] = std::move (play);
    }
    retire (std::move (old));
}

void RoyalAkaiProcessor::setPad (int i, SamplePtr s, bool resetParams)
{
    install (i, std::move (s));
    if (resetParams)
        for (auto& k : knobKeys())
            if (k.perPad)
                if (auto* p = param (k.id, i)) p->setValueNotifyingHost (k.def);
    ++padsVersion;
}

void RoyalAkaiProcessor::revertPad (int i)
{
    install (i, kits::load (kit.load(), i));
    ++padsVersion;
}

void RoyalAkaiProcessor::setKit (int k)
{
    const int n = (int) kits::all().size();
    if (n == 0) return;
    k = ((k % n) + n) % n;
    kit.store (k);
    for (int i = 0; i < numPads; ++i)
    {
        if (auto cur = getPad (i); cur != nullptr && cur->user) continue; // user sounds stay
        install (i, kits::load (k, i));
    }
    ++padsVersion;
}

std::vector<double> RoyalAkaiProcessor::recentHits() const
{
    std::vector<double> out;
    for (auto& h : hitTimes) if (const double t = h.load(); t > 0) out.push_back (t);
    return out;
}

void RoyalAkaiProcessor::handleAsyncUpdate()
{
    const int k = pendingKit.exchange (-1);
    if (k >= 0) setKit (k);
}

void RoyalAkaiProcessor::timerCallback()
{
    graveyard.erase (std::remove_if (graveyard.begin(), graveyard.end(),
                                     [] (const PlayPtr& s) { return s.use_count() <= 1; }),
                     graveyard.end());
}

void RoyalAkaiProcessor::triggerPad (int i, float velocity) { pendingHit[(size_t) i].store (velocity); }

void RoyalAkaiProcessor::preview (SamplePtr s)
{
    auto play = sample::makePlay (std::move (s), sr);
    retire (play); // keeps it alive until the audio thread is done with it
    PlayPtr old;
    {
        const juce::SpinLock::ScopedLockType l (padLock);
        old = std::move (pendingPreview);
        pendingPreview = std::move (play);
    }
    retire (std::move (old));
}

// ----- knobs -----

juce::String RoyalAkaiProcessor::getKnobKey (int slot) const
{
    const int k = knobSlot[(size_t) slot].load();
    return k >= 0 ? juce::String (knobKeys()[(size_t) k].id) : juce::String();
}

void RoyalAkaiProcessor::setKnobKey (int slot, const juce::String& key)
{
    const int k = knobKeyIndex (key);
    if (k >= 0) knobSlot[(size_t) slot].store (k);
}

juce::RangedAudioParameter* RoyalAkaiProcessor::param (const juce::String& key, int pad) const
{
    const int k = knobKeyIndex (key);
    if (k < 0) return nullptr;
    return paramTable[(size_t) k][(size_t) juce::jlimit (0, numPads - 1, pad)];
}

juce::RangedAudioParameter* RoyalAkaiProcessor::knobParam (int slot) const
{
    const int k = knobSlot[(size_t) slot].load();
    if (k < 0) return nullptr;
    return paramTable[(size_t) k][(size_t) selectedPad.load()];
}

// ----- voices -----

RoyalAkaiProcessor::Voice& RoyalAkaiProcessor::freeVoice()
{
    Voice* oldest = &voices[0];
    for (auto& v : voices)
    {
        if (! v.active) return v;
        if (v.age > oldest->age) oldest = &v;
    }
    return *oldest;
}

void RoyalAkaiProcessor::fade (Voice& v)
{
    if (v.fadeLeft >= 0) return;
    v.fadeMul = std::exp (-1.0f / (0.008f * (float) sr));
    v.fadeLeft = (int) (0.06 * sr);
}

void RoyalAkaiProcessor::startVoice (int pad, float vel)
{
    PlayPtr s;
    {
        const juce::SpinLock::ScopedLockType l (padLock);
        s = pads[(size_t) pad];
    }
    selectedPad.store (pad);
    hits[(size_t) pad].fetch_add (1);
    hitTimes[(size_t) (hitWrite.fetch_add (1) & 127)].store (clockNow() + 1e-9);
    if (s == nullptr || s->data->getNumSamples() < 2) return;

    const int n = s->data->getNumSamples();
    const float pitch = pitchP[(size_t) pad]->load(), start = startP[(size_t) pad]->load(), decay = decayP[(size_t) pad]->load();
    const double rate = std::pow (2.0, semis (pitch) / 12.0); // the sound is already at the host rate
    const double offset = start * n * 0.92;
    const double natural = (n - offset) / rate;
    const double len = decay >= 0.995f ? natural : std::max (0.02 * sr, natural * (0.03 + 0.97 * decay * decay));

    if (s->choke > 0)
        for (auto& v : voices)
            if (v.active && v.pad != pad && v.choke == s->choke) fade (v);

    int active = 0;
    for (auto& v : voices) active += v.active ? 1 : 0;
    Voice& v = freeVoice();
    v = Voice();
    v.active = true;
    v.s = std::move (s);
    v.pad = pad;
    v.choke = v.s->choke;
    v.pos = offset;
    v.rate = rate;
    v.amp = 0.08f + 0.92f * std::pow (vel, 1.5f);
    v.fadeInLen = offset > 0 ? (int) (0.003 * sr) : 0;
    v.shortened = len < natural;
    v.holdAt = (int) (len * 0.25);
    v.decayMul = v.shortened ? (float) std::exp (std::log (0.0008 / v.amp) / std::max (1.0, len * 0.75)) : 1.0f;
    v.endAt = (int) (std::min (len, natural) + 0.02 * sr);
    if (active >= maxVoices - 1)
    {
        Voice* oldest = nullptr;
        for (auto& o : voices) if (o.active && &o != &v && (oldest == nullptr || o.age > oldest->age)) oldest = &o;
        if (oldest != nullptr) fade (*oldest);
    }
}

void RoyalAkaiProcessor::startPreview (const PlayPtr& s)
{
    if (s == nullptr || s->data->getNumSamples() < 2) return;
    for (auto& v : voices) if (v.active && v.pad < 0) fade (v);
    Voice& v = freeVoice();
    v = Voice();
    v.active = true;
    v.s = s;
    v.pad = -1;
    v.rate = 1.0;
    v.amp = 0.9f;
    v.endAt = (int) (s->data->getNumSamples() + 0.02 * sr);
}

// 4-point Hermite: smooth pitching; at whole positions it returns the sample itself,
// so unpitched pads play the sound untouched.
static inline float hermite (const float* d, int n, int i, float f)
{
    const float xm1 = d[i > 0 ? i - 1 : 0], x0 = d[i], x1 = d[i + 1 < n ? i + 1 : n - 1], x2 = d[i + 2 < n ? i + 2 : n - 1];
    const float c1 = 0.5f * (x1 - xm1);
    const float c2 = xm1 - 2.5f * x0 + 2.0f * x1 - 0.5f * x2;
    const float c3 = 0.5f * (x2 - xm1) + 1.5f * (x0 - x1);
    return ((c3 * f + c2) * f + c1) * f + x0;
}

void RoyalAkaiProcessor::render (juce::AudioBuffer<float>& out, int start, int num)
{
    if (num <= 0) return;
    auto* L = out.getWritePointer (0);
    auto* R = out.getWritePointer (1);
    for (auto& v : voices)
    {
        if (! v.active) continue;
        const auto& b = *v.s->data;
        const int n = b.getNumSamples();
        const float* c0 = b.getReadPointer (0);
        const float* c1 = b.getReadPointer (b.getNumChannels() > 1 ? 1 : 0);
        for (int i = start; i < start + num; ++i)
        {
            const int p0 = (int) v.pos;
            if (p0 >= n - 1 || v.age >= v.endAt || v.fadeLeft == 0) { v.active = false; break; }
            float a = v.amp;
            if (v.age < v.fadeInLen) a *= (float) v.age / (float) v.fadeInLen;
            if (v.shortened && v.age > v.holdAt) { v.env *= v.decayMul; a *= v.env; }
            if (v.fadeLeft > 0) { v.fadeGain *= v.fadeMul; a *= v.fadeGain; --v.fadeLeft; }
            const float fr = (float) (v.pos - p0);
            if (fr == 0.0f) { L[i] += c0[p0] * a; R[i] += c1[p0] * a; }
            else { L[i] += hermite (c0, n, p0, fr) * a; R[i] += hermite (c1, n, p0, fr) * a; }
            v.pos += v.rate;
            ++v.age;
        }
        if (! v.active) v.s.reset(); // the graveyard keeps replaced sounds alive, so this never frees
    }
}

void RoyalAkaiProcessor::handleMidi (const juce::MidiMessage& m)
{
    if (m.isNoteOn())
    {
        const int note = m.getNoteNumber();
        const int pad = note >= 36 ? (note - 36) % 8 : note % 8;  // LPD8: notes 36-43
        startVoice (pad, m.getFloatVelocity());
    }
    else if (m.isController())
    {
        // LPD8 knobs: CC 70-77 (MK2) or CC 1-8 (MK1)
        const int cc = m.getControllerNumber();
        int slot = -1;
        if (cc >= 70 && cc <= 77) slot = cc - 70;
        else if (cc >= 1 && cc <= 8) slot = cc - 1;
        if (slot >= 0)
            if (auto* p = knobParam (slot))
            {
                p->setValueNotifyingHost (m.getControllerValue() / 127.0f);
                lastKnob.store (slot);
                knobMoves.fetch_add (1);
            }
    }
    else if (m.isProgramChange())
    {
        pendingKit.store (m.getProgramChangeNumber());
        triggerAsyncUpdate();
    }
}

void RoyalAkaiProcessor::processBlock (juce::AudioBuffer<float>& buffer, juce::MidiBuffer& midi)
{
    juce::ScopedNoDenormals noDenormals;
    const int n = buffer.getNumSamples();
    buffer.clear();
    if (buffer.getNumChannels() < 2) return;

    FxParams fp;
    fp.cutoff = gp[0]->load(); fp.res = gp[1]->load(); fp.reverb = gp[2]->load(); fp.delay = gp[3]->load();
    fp.delayFb = gp[4]->load(); fp.volume = gp[5]->load(); fp.hp = gp[6]->load(); fp.drive = gp[7]->load(); fp.crush = gp[8]->load();
    double hostBpm = 0;
    if (auto* ph = getPlayHead())
        if (auto pos = ph->getPosition())
            if (auto bpm = pos->getBpm()) hostBpm = *bpm;
    fp.bpm = hostBpm > 0 ? hostBpm : (setTempo.load() > 0 ? setTempo.load() : 120.0);
    fp.comp = compP == nullptr || compP->load() > 0.5f;

    for (int i = 0; i < numPads; ++i)
    {
        const float v = pendingHit[(size_t) i].exchange (-1.0f);
        if (v >= 0.0f) startVoice (i, v);
    }
    {
        PlayPtr pv;
        {
            const juce::SpinLock::ScopedLockType l (padLock);
            pv = pendingPreview;      // the UI keeps its own reference, so dropping ours here never frees
            pendingPreview.reset();
        }
        if (pv != nullptr) startPreview (pv);
    }

    if (const auto stop = pendingStop.exchange (0u); stop != 0u)
        for (auto& v : voices)
            if (v.active && v.pad >= 0 && (stop & (1u << v.pad)) != 0u) fade (v);

    int pos = 0;
    for (const auto meta : midi)
    {
        const int t = juce::jlimit (0, n, meta.samplePosition);
        render (buffer, pos, t - pos);
        pos = t;
        handleMidi (meta.getMessage());
    }
    render (buffer, pos, n - pos);
    midi.clear();

    juce::uint32 mask = 0;
    for (auto& v : voices) if (v.active && v.pad >= 0) mask |= 1u << v.pad;
    playingMask.store (mask);

    fx.process (buffer, fp);
    samplesDone.fetch_add (n);
}

// ----- state: parameters, kit, knob choices and user sounds -----

void RoyalAkaiProcessor::getStateInformation (juce::MemoryBlock& dest)
{
    juce::ValueTree root ("RoyalAkai");
    root.setProperty ("version", 1, nullptr);
    root.setProperty ("kit", kit.load(), nullptr);
    root.setProperty ("selected", selectedPad.load(), nullptr);
    juce::StringArray ks;
    for (int i = 0; i < 8; ++i) ks.add (getKnobKey (i));
    root.setProperty ("knobs", ks.joinIntoString (","), nullptr);
    root.appendChild (apvts.copyState(), nullptr);
    for (int i = 0; i < numPads; ++i)
        if (auto s = getPad (i); s != nullptr && s->user)
        {
            juce::ValueTree pad ("Pad");
            pad.setProperty ("index", i, nullptr);
            pad.setProperty ("name", s->name, nullptr);
            pad.setProperty ("choke", s->choke, nullptr);
            pad.setProperty ("flac", sample::encode (*s), nullptr);
            root.appendChild (pad, nullptr);
        }
    juce::MemoryOutputStream mo (dest, false);
    root.writeToStream (mo);
}

void RoyalAkaiProcessor::setStateInformation (const void* data, int size)
{
    auto root = juce::ValueTree::readFromData (data, (size_t) size);
    if (! root.hasType ("RoyalAkai")) return;
    if (auto p = root.getChildWithName (apvts.state.getType()); p.isValid())
        apvts.replaceState (p);
    auto ks = juce::StringArray::fromTokens (root["knobs"].toString(), ",", "");
    for (int i = 0; i < 8 && i < ks.size(); ++i) setKnobKey (i, ks[i]);
    selectedPad.store (juce::jlimit (0, numPads - 1, (int) root["selected"]));

    // clear old user sounds, load the kit, then put the saved user sounds back
    for (int i = 0; i < numPads; ++i)
        if (auto s = getPad (i); s != nullptr && s->user)
        {
            install (i, nullptr);
        }
    setKit ((int) root["kit"]);
    for (auto pad : root)
        if (pad.hasType ("Pad"))
            if (auto* mb = pad["flac"].getBinaryData())
            {
                auto s = std::make_shared<Sample>();
                if (! sample::decode (mb->getData(), mb->getSize(), s->buf, s->sampleRate)) continue;
                s->name = pad["name"].toString();
                s->choke = (int) pad["choke"];
                s->user = true;
                install (juce::jlimit (0, numPads - 1, (int) pad["index"]), s);
            }
    ++padsVersion;
}

juce::AudioProcessorEditor* RoyalAkaiProcessor::createEditor() { return new RoyalAkaiEditor (*this); }

juce::AudioProcessor* JUCE_CALLTYPE createPluginFilter() { return new RoyalAkaiProcessor(); }
