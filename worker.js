import { FFmpeg, FFmpegError, FFMPEG_CLASS_WORKER_URL, CORE_JS_URL, CORE_WASM_URL } from './vendor/ffmpeg/index.js';

let ffmpegInstance;
let loadPromise;

const send = (type, payload = {}, transfer = []) =>
  self.postMessage({ type, ...payload }, transfer);

async function asBlobURL(url, mimeType, label = 'مكوّن FFmpeg') {
  const response = await fetch(url, { cache: 'force-cache' });
  if (!response.ok) throw new FFmpegError(`تعذر تنزيل ${label}: HTTP ${response.status} من ${url}`, 'ASSET_FETCH_FAILED');
  const blob = await response.blob();
  if (!blob.size) throw new FFmpegError(`الملف الذي تم تنزيله فارغ: ${label}`, 'EMPTY_ASSET');
  return URL.createObjectURL(new Blob([blob], { type: mimeType }));
}

async function getFFmpeg() {
  if (ffmpegInstance) return ffmpegInstance;
  if (!loadPromise) {
    loadPromise = (async () => {
      send('status', { message: 'جارٍ تحميل محرك FFmpeg WebAssembly لأول مرة…' });
      const [classWorkerURL, coreURL, wasmURL] = await Promise.all([
        asBlobURL(FFMPEG_CLASS_WORKER_URL, 'text/javascript', 'عامل FFmpeg'),
        asBlobURL(CORE_JS_URL, 'text/javascript', 'ملف محرك FFmpeg'),
        asBlobURL(CORE_WASM_URL, 'application/wasm', 'ملف WebAssembly'),
      ]);
      const instance = new FFmpeg();
      instance.on('progress', ({ progress }) => {
        send('progress', { value: Math.max(0, Math.min(99, Math.round(progress * 100))) });
      });
      instance.on('log', ({ message }) => send('log', { message }));
      try {
        await instance.load({ classWorkerURL, coreURL, wasmURL });
      } finally {
        URL.revokeObjectURL(classWorkerURL);
        URL.revokeObjectURL(coreURL);
        URL.revokeObjectURL(wasmURL);
      }
      ffmpegInstance = instance;
      return instance;
    })().catch((error) => {
      loadPromise = null;
      throw error;
    });
  }
  return loadPromise;
}

self.onmessage = async ({ data }) => {
  if (data?.type !== 'transcode') return;
  let inputName;
  let outputName;
  try {
    const ffmpeg = await getFFmpeg();
    inputName = `input-${Date.now()}.${data.inputExtension || 'mp4'}`;
    outputName = `output-${Date.now()}.${data.format === 'webm' ? 'webm' : 'mp4'}`;
    await ffmpeg.writeFile(inputName, new Uint8Array(data.file));
    const args = [];
    if (Number.isFinite(data.start) && data.start > 0) args.push('-ss', String(data.start));
    args.push('-i', inputName);
    if (Number.isFinite(data.end) && data.end > 0 && data.end > (data.start || 0)) {
      args.push('-t', String(data.end - (data.start || 0)));
    }
    args.push('-map', '0:v:0', '-map', '0:a?', '-sn', '-dn');
    if (data.format === 'webm') {
      args.push('-c:v', 'libvpx-vp9', '-crf', String(data.quality ?? 32), '-b:v', '0', '-c:a', 'libopus', '-b:a', '128k');
    } else {
      args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-crf', String(data.quality ?? 23), '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart');
    }
    args.push(outputName);
    send('status', { message: 'بدأ تحويل الفيديو…' });
    await ffmpeg.exec(args);
    const result = await ffmpeg.readFile(outputName);
    const buffer = result.buffer.slice(result.byteOffset, result.byteOffset + result.byteLength);
    send('complete', { buffer, format: data.format, size: buffer.byteLength }, [buffer]);
  } catch (error) {
    send('error', {
      message: error instanceof Error ? error.message : (typeof error === 'string' ? error : JSON.stringify(error, Object.getOwnPropertyNames(error || {}))),
      code: error?.code || 'TRANSCODE_FAILED',
    });
  } finally {
    if (ffmpegInstance && inputName) {
      try { await ffmpegInstance.deleteFile(inputName); } catch {}
    }
    if (ffmpegInstance && outputName) {
      try { await ffmpegInstance.deleteFile(outputName); } catch {}
    }
  }
};
