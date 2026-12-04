export const FFmpegEvents = Object.freeze({
  LOG: 'log',
  PROGRESS: 'progress',
  COMPLETE: 'complete',
  ERROR: 'error',
});

export const DEFAULT_FFMPEG_OPTIONS = Object.freeze({
  log: false,
  corePath: './vendor/ffmpeg/worker.js',
});
