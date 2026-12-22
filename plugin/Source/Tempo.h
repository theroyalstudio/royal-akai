#pragma once
#include <vector>

// Tempo from pad hits, the same method as the web app (keep the two in step):
// 1. window: Set uses the last 12 s of hits, Live the last 8 s; at least 6 hits
// 2. hits closer than 40 ms are one hit (the earliest)
// 3. gaps between every pair of hits, 0.08-2.0 s apart
// 4. each gap votes for 60 / (gap * m), m in {1/4, 1/2, 1, 2, 4} with weights
//    {0.6, 0.8, 1.0, 0.8, 0.6}, folded by doubling/halving into [75, 150);
//    two m's landing within 1 BPM keep only the higher weight
// 5. histogram 75-150 in 0.25 BPM steps, each vote w * exp(-(b - v)^2 / (2 * 1.5^2)); peak wins
// 6. weighted mean of the votes within +-3 BPM of the peak, rounded to a whole BPM
// 7. confidence = weight within +-3 BPM / all weight; use it at 0.3 or above
// 8. the fold window decides half/double time; x2 and /2 by hand, clamped to 60-180
// 9. live smoothing: new = old + 0.35 * (detected - old), shown when it moves 1 BPM or more
namespace tempo
{
    struct Result { int bpm = 0; double confidence = 0; bool ok = false; };
    Result detect (const std::vector<double>& hitTimes, double now, double windowSeconds);
    constexpr double setWindow = 12.0, liveWindow = 8.0, minConfidence = 0.3;
}
