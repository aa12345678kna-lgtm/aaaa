export const FFmpegEvents = Object.freeze({
  LOG: 'log',
  PROGRESS: 'progress',
  COMPLETE: 'complete',
  ERROR: 'error',
});

export const DEFAULT_FFMPEG_OPTIONS = Object.freeze({
  version: '0.12.10',
  coreURL: 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm/ffmpeg-core.js',
  wasmURL: 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm/ffmpeg-core.wasm',
  workerURL: 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm/ffmpeg-core.worker.js',
});
