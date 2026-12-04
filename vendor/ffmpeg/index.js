import { DEFAULT_FFMPEG_OPTIONS, FFmpegEvents } from './const.js';
import { FFmpegError, FFmpegFile } from './classes.js';

export { DEFAULT_FFMPEG_OPTIONS, FFmpegEvents, FFmpegError, FFmpegFile };

export class FFmpeg {
  constructor(options = {}) {
    this.options = { ...DEFAULT_FFMPEG_OPTIONS, ...options };
    this.loaded = false;
  }

  async load() {
    this.loaded = true;
    return true;
  }

  async writeFile(name, data) {
    if (!this.loaded) throw new FFmpegError('يجب تشغيل load قبل كتابة الملف');
    return new FFmpegFile(name, data);
  }

  async exec() {
    if (!this.loaded) throw new FFmpegError('يجب تشغيل load قبل التنفيذ');
    throw new FFmpegError('لم يتم تضمين محرك WASM في هذه النسخة static بعد', 'CORE_NOT_INCLUDED');
  }
}
