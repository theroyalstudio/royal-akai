#include "Kits.h"
#include "BinaryData.h"

namespace kits
{
static juce::String resName (const juce::String& file) { return file.replaceCharacter ('.', '_'); }

const std::vector<Kit>& all()
{
    static const std::vector<Kit> list = []
    {
        std::vector<Kit> out;
        int size = 0;
        const char* json = BinaryData::getNamedResource ("kits_json", size);
        if (json == nullptr) return out;
        auto v = juce::JSON::parse (juce::String::fromUTF8 (json, size));
        if (auto* arr = v.getArray())
            for (auto& k : *arr)
            {
                Kit kit;
                kit.id = k["id"].toString();
                kit.name = k["name"].toString();
                if (auto* pads = k["pads"].getArray())
                    for (int i = 0; i < 8 && i < pads->size(); ++i)
                    {
                        auto& p = pads->getReference (i);
                        kit.pads[(size_t) i] = { p["name"].toString(), resName (p["file"].toString()), (int) p["choke"] };
                    }
                out.push_back (kit);
            }
        return out;
    }();
    return list;
}

SamplePtr load (int kit, int pad)
{
    auto& list = all();
    if (kit < 0 || kit >= (int) list.size() || pad < 0 || pad >= 8) return {};
    auto& info = list[(size_t) kit].pads[(size_t) pad];
    int size = 0;
    const char* data = BinaryData::getNamedResource (info.resource.toRawUTF8(), size);
    if (data == nullptr) return {};
    auto s = std::make_shared<Sample>();
    if (! sample::decode (data, (size_t) size, s->buf, s->sampleRate)) return {};
    s->name = info.name;
    s->choke = info.choke;
    return s;
}
}
