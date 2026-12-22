#include "Tempo.h"
#include <algorithm>
#include <cmath>

namespace tempo
{
Result detect (const std::vector<double>& hitTimes, double now, double windowSeconds)
{
    std::vector<double> t;
    for (double h : hitTimes) if (h >= now - windowSeconds && h <= now) t.push_back (h);
    std::sort (t.begin(), t.end());
    if (t.size() < 6) return {};

    std::vector<double> hits;
    for (double h : t) if (hits.empty() || h - hits.back() >= 0.040) hits.push_back (h);
    if (hits.size() < 6) return {};

    static const double ms[] = { 0.25, 0.5, 1.0, 2.0, 4.0 };
    static const double ws[] = { 0.6, 0.8, 1.0, 0.8, 0.6 };
    struct Vote { double v, w; };
    std::vector<Vote> votes;
    for (size_t i = 1; i < hits.size(); ++i)
     for (size_t j = 0; j < i; ++j)
    {
        const double gap = hits[i] - hits[j];
        if (gap < 0.08 || gap > 2.0) continue;
        std::vector<Vote> mine;
        for (int k = 0; k < 5; ++k)
        {
            double v = 60.0 / (gap * ms[k]);
            while (v < 75.0) v *= 2.0;
            while (v >= 150.0) v /= 2.0;
            bool merged = false;
            for (auto& o : mine)
                if (std::abs (o.v - v) < 1.0) { if (ws[k] > o.w) o = { v, ws[k] }; merged = true; break; }
            if (! merged) mine.push_back ({ v, ws[k] });
        }
        votes.insert (votes.end(), mine.begin(), mine.end());
    }
    if (votes.empty()) return {};

    double best = -1, peak = 75;
    for (double b = 75.0; b < 150.0; b += 0.25)
    {
        double s = 0;
        for (auto& v : votes) s += v.w * std::exp (-(b - v.v) * (b - v.v) / (2.0 * 1.5 * 1.5));
        if (s > best) { best = s; peak = b; }
    }
    double sw = 0, swv = 0, all = 0;
    for (auto& v : votes)
    {
        all += v.w;
        if (std::abs (v.v - peak) <= 3.0) { sw += v.w; swv += v.w * v.v; }
    }
    Result r;
    r.bpm = (int) std::lround (sw > 0 ? swv / sw : peak);
    r.confidence = all > 0 ? sw / all : 0;
    r.ok = r.confidence >= minConfidence;
    return r;
}
}
