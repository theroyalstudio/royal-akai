#pragma once
#include "Sample.h"
#include <juce_graphics/juce_graphics.h>
#include <array>
#include <vector>

struct KitPad { juce::String name, resource; int choke = 0; };
struct Kit { juce::String id, name; std::array<KitPad, 8> pads; };

namespace kits
{
    // The kits of the Royal Akai web app, rendered from js/kits.js into Resources/kits.
    const std::vector<Kit>& all();
    SamplePtr load (int kit, int pad);
}

// Pad colours, same as the web app.
inline juce::Colour padColour (int i)
{
    static const juce::uint32 c[] = { 0xffff6a2b, 0xffffb81f, 0xffff4f7b, 0xff47d6a4,
                                      0xff4aa8ff, 0xffb58cff, 0xffff8fb1, 0xffc6e65a };
    return juce::Colour (c[(i % 8 + 8) % 8]);
}
