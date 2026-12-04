import { DEFAULT_FFMPEG_OPTIONS, FFmpegEvents } from './const.js';
import { FFmpegError, FFmpegFile } from './classes.js';

export { DEFAULT_FFMPEG_OPTIONS, FFmpegEvents, FFmpegError, FFmpegFile };

const FFMPEG_VERSION = '0.12.10';
const UTIL_VERSION = '0.12.1';
const CORE_URL = `https://cdn.jsdelivr.net/npm/@ffmpeg/core@${FFMPEG_VERSION}/dist/esm/ffmpeg-core.js`;
const WASM_URL = `https://cdn.jsdelivr.net/npm/@ffmpeg/core@${FFMPEG_VERSION}/dist/esm/ffmpeg-core.wasm`;
const WORKER_URL = `https://cdn.jsdelivr.net/npm/@ffmpeg/core@${FFMPEG_VERSION}/dist/esm/ffmpeg-core.worker.js`;

export class FFmpeg {
  constructor(options = {}) {
    this.options = { ...DEFAULT_FFMPEG_OPTIONS, ...options };
    this.engine = null;
    this.loaded = false;
  }

  on(event, callback) {
    this.engine?.on(event, callback);
  }

  async load() {
    if (this.loaded) return true;
    try {
      const [{ FFmpeg: Engine }, { toBlobURL }] = await Promise.all([
        import(`https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@${FFMPEG_VERSION}/+esm`),
        import(`https://cdn.jsdelivr.net/npm/@ffmpeg/util@${UTIL_VERSION}/+esm`),
      ]);
      this.engine = new Engine();
      await this.engine.load({
        coreURL: await toBlobURL(CORE_URL, 'text/javascript'),
        wasmURL: await toBlobURL(WASM_URL, 'application/wasm'),
        workerURL: await toBlobURL(WORKER_URL, 'text/javascript'),
      });
      this.loaded = true;
      return true;
    } catch (error) {
      throw new FFmpegError(`تعذر تحميل FFmpeg WASM: ${error.message}`, 'CORE_LOAD_FAILED');
    }
  }

  async writeFile(name, data) {
    if (!this.loaded) throw new FFmpegError('يجب تشغيل load قبل كتابة الملف');
    await this.engine.writeFile(name, data);
    return new FFmpegFile(name, data);
  }

  async readFile(name) {
    if (!this.loaded) throw new FFmpegError('يجب تشغيل load قبل قراءة الملف');
    return this.engine.readFile(name);
  }

  async exec(args) {
    if (!this.loaded) throw new FFmpegError('يجب تشغيل load قبل التنفيذ');
    return this.engine.exec(args);
  }

  async deleteFile(name) {
    if (this.loaded) await this.engine.deleteFile(name);
  }
}
