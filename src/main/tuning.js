// Low-RAM / old-laptop Chromium & V8 flags. Applied before app.whenReady().

export function applyAppTuning(app) {
  // Cap V8 old-space heap so GC stays proactive instead of hoarding 150-300MB on 8GB laptops.
  app.commandLine.appendSwitch('js-flags', '--max-old-space-size=256');
  // Cap HTTP disk cache and GPU decoded texture/tile pool to keep total working set lean.
  app.commandLine.appendSwitch('disk-cache-size', String(32 * 1024 * 1024));
  app.commandLine.appendSwitch('media-cache-size', '1');
  app.commandLine.appendSwitch('force-gpu-mem-available-mb', '128');
  app.commandLine.appendSwitch('num-raster-threads', '2');
  // Disable unused Chromium background services/features that consume RAM & wakeups.
  app.commandLine.appendSwitch(
    'disable-features',
    'MediaRouter,Translate,AutofillServerCommunication,OptimizationHints,BackForwardCache,InterestFeedContentSuggestions,HardwareMediaKeyHandling',
  );
}
