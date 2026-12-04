export const FFmpegEvents = Object.freeze({
  LOG: 'log',
  PROGRESS: 'progress',
  COMPLETE: 'complete',
  ERROR: 'error',
});

export const FFMPEG_VERSION = '0.12.15';
export const CORE_VERSION = '0.12.10';
export const FFMPEG_CLASS_WORKER_URL = `https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@${FFMPEG_VERSION}/dist/umd/814.ffmpeg.js`;
export const CORE_JS_URL = `https://cdn.jsdelivr.net/npm/@ffmpeg/core@${CORE_VERSION}/dist/umd/ffmpeg-core.js`;
export const CORE_WASM_URL = `https://cdn.jsdelivr.net/npm/@ffmpeg/core@${CORE_VERSION}/dist/umd/ffmpeg-core.wasm`;
export const DEFAULT_FFMPEG_OPTIONS = Object.freeze({ log: false });
