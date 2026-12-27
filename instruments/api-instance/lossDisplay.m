// WindowServer display samples — only the test browser's visible viewport.
// SCStreamFrameInfoDisplayTime is the display event's mach absolute time.
// Compress off the display surface immediately. Encode PNGs only after stop.

#import <AppKit/AppKit.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#import <CoreMedia/CoreMedia.h>
#import <ImageIO/ImageIO.h>
#import <mach/mach_time.h>

static void fail(NSString *reason) {
    fprintf(stderr, "%s\n", reason.UTF8String);
    exit(1);
}

@interface Recorder : NSObject <SCStreamOutput, SCStreamDelegate>
@property(nonatomic, strong) SCStream *stream;
@property(nonatomic, strong) NSMutableArray *frames;
@property(nonatomic, strong) NSMutableArray *images;
@property(nonatomic, copy) NSString *directory;
@property(nonatomic) BOOL ready;
@end

@implementation Recorder
- (void)stream:(SCStream *)stream didStopWithError:(NSError *)error {
    fail(error.description);
}

- (void)stream:(SCStream *)stream didOutputSampleBuffer:(CMSampleBufferRef)sample ofType:(SCStreamOutputType)type {
    @autoreleasepool {
        NSArray *items = (__bridge NSArray *)CMSampleBufferGetSampleAttachmentsArray(sample, false);
        NSDictionary *info = items.firstObject;
        NSNumber *status = info[SCStreamFrameInfoStatus];
        NSNumber *display = info[SCStreamFrameInfoDisplayTime];
        if (!status) fail(@"ScreenCaptureKit omitted frame status");
        mach_timebase_info_data_t base;
        mach_timebase_info(&base);
        double time = display.doubleValue * base.numer / base.denom / 1000000.0;
        NSMutableDictionary *row = [@{@"status": status, @"time": @(time)} mutableCopy];
        [self.frames addObject:row];
        if (status.integerValue == SCFrameStatusIdle) return;
        if (status.integerValue != SCFrameStatusComplete && status.integerValue != SCFrameStatusStarted) {
            row[@"interrupted"] = @YES;
            return;
        }
        CVPixelBufferRef pixel = CMSampleBufferGetImageBuffer(sample);
        if (!pixel || !display || CVPixelBufferGetPixelFormatType(pixel) != kCVPixelFormatType_32BGRA)
            fail(@"Display sample lacks pixels or a display time");
        if (CVPixelBufferLockBaseAddress(pixel, kCVPixelBufferLock_ReadOnly) != kCVReturnSuccess)
            fail(@"Could not lock screen buffer");
        size_t stride = CVPixelBufferGetBytesPerRow(pixel), height = CVPixelBufferGetHeight(pixel);
        NSData *data = [NSData dataWithBytesNoCopy:CVPixelBufferGetBaseAddress(pixel) length:stride*height freeWhenDone:NO];
        NSError *error = nil;
        NSData *copy = [data compressedDataUsingAlgorithm:NSDataCompressionAlgorithmLZ4 error:&error];
        CVPixelBufferUnlockBaseAddress(pixel, kCVPixelBufferLock_ReadOnly);
        if (!copy) fail(error.description);
        row[@"image"] = @(self.images.count);
        [self.images addObject:@[copy, @(CVPixelBufferGetWidth(pixel)), @(height), @(stride)]];
        if (!self.ready) {
            self.ready = YES;
            puts("ready");
            fflush(stdout);
        }
    }
}

- (void)save {
    CGColorSpaceRef colorSpace = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    for (NSUInteger i = 0; i < self.images.count; i++) @autoreleasepool {
        NSArray *image = self.images[i];
        NSError *error = nil;
        NSData *data = [image[0] decompressedDataUsingAlgorithm:NSDataCompressionAlgorithmLZ4 error:&error];
        if (!data) fail(error.description);
        CGDataProviderRef provider = CGDataProviderCreateWithCFData((__bridge CFDataRef)data);
        CGImageRef pixels = CGImageCreate([image[1] unsignedLongValue], [image[2] unsignedLongValue], 8, 32,
            [image[3] unsignedLongValue], colorSpace, kCGBitmapByteOrder32Little | kCGImageAlphaPremultipliedFirst,
            provider, NULL, false, kCGRenderingIntentDefault);
        NSString *file = [self.directory stringByAppendingPathComponent:[NSString stringWithFormat:@"%lu.png", (unsigned long)i]];
        CGImageDestinationRef dest = CGImageDestinationCreateWithURL((__bridge CFURLRef)[NSURL fileURLWithPath:file], CFSTR("public.png"), 1, NULL);
        if (!dest || !pixels) fail(@"Cannot create display PNG");
        CGImageDestinationAddImage(dest, pixels, NULL);
        if (!CGImageDestinationFinalize(dest)) fail(@"Cannot save display PNG");
        CFRelease(dest);
        CGImageRelease(pixels);
        CGDataProviderRelease(provider);
    }
    CGColorSpaceRelease(colorSpace);
    NSData *json = [NSJSONSerialization dataWithJSONObject:self.frames options:0 error:NULL];
    if (![json writeToFile:[self.directory stringByAppendingPathComponent:@"samples.json"] atomically:YES])
        fail(@"Could not save display times");
}
@end

int main(int argc, const char **argv) {
    @autoreleasepool {
        if (!CGPreflightScreenCaptureAccess()) fail(@"Grant the launching terminal Screen Recording permission first");
        CGDirectDisplayID screen = CGMainDisplayID();
        double ratio = NSScreen.screens.firstObject.backingScaleFactor;
        if (argc == 1) {
            printf("%g\n", ratio);
            return 0;
        }
        if (argc != 8) fail(@"Expected a directory, browser PID, viewport x, y, width, height and scale");
        int pid = atoi(argv[2]);
        CGRect area = CGRectMake(atoi(argv[3]), atoi(argv[4]), atoi(argv[5]), atoi(argv[6]));
        if (ratio != atof(argv[7]) || !CGRectContainsRect(CGDisplayBounds(screen), area))
            fail(@"The entire test viewport must fit the main display at its native scale");
        Recorder *recorder = [Recorder new];
        recorder.directory = @(argv[1]);
        recorder.frames = [NSMutableArray array];
        recorder.images = [NSMutableArray array];
        dispatch_queue_t queue = dispatch_queue_create("munari.display", DISPATCH_QUEUE_SERIAL);
        [SCShareableContent getShareableContentExcludingDesktopWindows:YES onScreenWindowsOnly:YES completionHandler:^(SCShareableContent *content, NSError *error) {
            if (error) fail(error.description);
            SCDisplay *display = nil;
            SCWindow *window = nil;
            for (SCDisplay *d in content.displays) if (d.displayID == screen) display = d;
            for (SCWindow *w in content.windows) {
                if (w.owningApplication.processID == pid && w.windowLayer == 0 && CGRectContainsRect(w.frame, area)) window = w;
            }
            if (!window || !display) fail(@"No visible test window at the requested viewport");
            SCContentFilter *filter = [[SCContentFilter alloc] initWithDisplay:display includingWindows:@[window]];
            SCStreamConfiguration *config = [SCStreamConfiguration new];
            config.sourceRect = area;
            config.width = area.size.width * ratio;
            config.height = area.size.height * ratio;
            config.showsCursor = NO;
            config.colorSpaceName = kCGColorSpaceSRGB;
            config.pixelFormat = kCVPixelFormatType_32BGRA;
            config.minimumFrameInterval = kCMTimeZero;
            config.queueDepth = 5;
            recorder.stream = [[SCStream alloc] initWithFilter:filter configuration:config delegate:recorder];
            NSError *problem = nil;
            if (![recorder.stream addStreamOutput:recorder type:SCStreamOutputTypeScreen sampleHandlerQueue:queue error:&problem])
                fail(problem.description);
            [recorder.stream startCaptureWithCompletionHandler:^(NSError *error) {
                if (error) fail(error.description);
                dispatch_async(dispatch_get_global_queue(QOS_CLASS_DEFAULT, 0), ^{
                    if (getchar() == EOF) exit(1);
                    [recorder.stream stopCaptureWithCompletionHandler:^(NSError *error) {
                        if (error) fail(error.description);
                        dispatch_async(queue, ^{ [recorder save]; exit(0); });
                    }];
                });
            }];
        }];
    }
    dispatch_main();
}
