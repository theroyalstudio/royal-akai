#include "MediaLoader.h"
#import <AVFoundation/AVFoundation.h>
#import <CoreMedia/CoreMedia.h>
#include <vector>

#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"

namespace media
{
static NSURL* urlFor (const juce::File& f)
{
    return [NSURL fileURLWithPath: [NSString stringWithUTF8String: f.getFullPathName().toRawUTF8()]];
}

bool loadWithAVFoundation (const juce::File& f, juce::AudioBuffer<float>& out, double& sampleRate, juce::String& error)
{
    @autoreleasepool
    {
        AVURLAsset* asset = [AVURLAsset URLAssetWithURL: urlFor (f) options: nil];
        NSArray* tracks = [asset tracksWithMediaType: AVMediaTypeAudio];
        if (tracks == nil || [tracks count] == 0) { error = "No sound in that file"; return false; }

        NSError* err = nil;
        AVAssetReader* reader = [[AVAssetReader alloc] initWithAsset: asset error: &err];
        if (reader == nil) { error = "Can't read that file"; return false; }

        NSDictionary* settings = @{ AVFormatIDKey: @(kAudioFormatLinearPCM),
                                    AVLinearPCMBitDepthKey: @32,
                                    AVLinearPCMIsFloatKey: @YES,
                                    AVLinearPCMIsNonInterleaved: @NO,
                                    AVLinearPCMIsBigEndianKey: @NO };
        AVAssetReaderTrackOutput* output = [[AVAssetReaderTrackOutput alloc] initWithTrack: [tracks objectAtIndex: 0]
                                                                            outputSettings: settings];
        [reader addOutput: output];
        if (! [reader startReading]) { [output release]; [reader release]; error = "Can't read that file"; return false; }

        std::vector<float> L, R, tmp;
        int chans = 0;
        double rate = 0;
        while (CMSampleBufferRef sb = [output copyNextSampleBuffer])
        {
            if (auto fd = CMSampleBufferGetFormatDescription (sb))
                if (auto* asbd = CMAudioFormatDescriptionGetStreamBasicDescription (fd))
                {
                    chans = (int) asbd->mChannelsPerFrame;
                    rate = asbd->mSampleRate;
                }
            if (CMBlockBufferRef bb = CMSampleBufferGetDataBuffer (sb); bb != nullptr && chans > 0)
            {
                const size_t bytes = CMBlockBufferGetDataLength (bb);
                tmp.resize (bytes / sizeof (float));
                CMBlockBufferCopyDataBytes (bb, 0, tmp.size() * sizeof (float), tmp.data());
                const size_t frames = tmp.size() / (size_t) chans;
                for (size_t i = 0; i < frames; ++i)
                {
                    L.push_back (tmp[i * (size_t) chans]);
                    R.push_back (tmp[i * (size_t) chans + (chans > 1 ? 1 : 0)]);
                }
            }
            CFRelease (sb);
            if (rate > 0 && (double) L.size() > maxSeconds * rate) { [reader cancelReading]; break; }
        }
        const bool failed = [reader status] == AVAssetReaderStatusFailed;
        [output release];
        [reader release];

        if (failed || L.empty() || rate <= 0) { error = "Can't read the sound of that file"; return false; }
        const int n = (int) L.size(), outCh = chans > 1 ? 2 : 1;
        out.setSize (outCh, n);
        out.copyFrom (0, 0, L.data(), n);
        if (outCh > 1) out.copyFrom (1, 0, R.data(), n);
        sampleRate = rate;
        return true;
    }
}

juce::Image frameWithAVFoundation (const juce::File& f, double seconds, int maxSize)
{
    @autoreleasepool
    {
        AVURLAsset* asset = [AVURLAsset URLAssetWithURL: urlFor (f) options: nil];
        if ([[asset tracksWithMediaType: AVMediaTypeVideo] count] == 0) return {};
        AVAssetImageGenerator* gen = [[AVAssetImageGenerator alloc] initWithAsset: asset];
        gen.appliesPreferredTrackTransform = YES;
        gen.maximumSize = CGSizeMake (maxSize, maxSize);
        gen.requestedTimeToleranceBefore = CMTimeMakeWithSeconds (0.05, 600);
        gen.requestedTimeToleranceAfter = CMTimeMakeWithSeconds (0.05, 600);
        CGImageRef cg = [gen copyCGImageAtTime: CMTimeMakeWithSeconds (seconds, 600) actualTime: nil error: nil];
        [gen release];
        if (cg == nullptr) return {};

        const int w = (int) CGImageGetWidth (cg), h = (int) CGImageGetHeight (cg);
        juce::Image img (juce::Image::ARGB, w, h, true);
        {
            juce::Image::BitmapData bd (img, juce::Image::BitmapData::writeOnly);
            CGColorSpaceRef cs = CGColorSpaceCreateDeviceRGB();
            CGContextRef ctx = CGBitmapContextCreate (bd.data, (size_t) w, (size_t) h, 8, (size_t) bd.lineStride, cs,
                                                      (uint32_t) kCGImageAlphaPremultipliedFirst | (uint32_t) kCGBitmapByteOrder32Little);
            if (ctx != nullptr)
            {
                CGContextDrawImage (ctx, CGRectMake (0, 0, w, h), cg);
                CGContextRelease (ctx);
            }
            CGColorSpaceRelease (cs);
        }
        CGImageRelease (cg);
        return img;
    }
}
}

#pragma clang diagnostic pop
