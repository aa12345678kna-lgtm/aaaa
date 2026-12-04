import { FFmpeg } from './vendor/ffmpeg/index.js?build=00f3fe2';

const ffmpeg = new FFmpeg();
const coreBase = new URL('./vendor/ffmpeg/core/', import.meta.url);
const coreURL = new URL('ffmpeg-core.js', coreBase).href;
const wasmURL = new URL('ffmpeg-core.wasm', coreBase).href;
const cleanName = (name) => name.toLowerCase().replace(/[^a-z0-9._-]/g, '_') || 'input.mp4';

const send = (message) => self.postMessage(message);

self.onmessage = async ({ data }) => {
  if (data.type !== 'process') return;
  const inputName = cleanName(data.fileName);
  const outputName = data.format === 'webm' ? 'wudooh-output.webm' : 'wudooh-output.mp4';
  const input = new Uint8Array(data.buffer);

  try {
    send({ type: 'progress', value: 4, message: 'تحميل محرك FFmpeg WASM…' });
    ffmpeg.on('progress', ({ progress }) => {
      const value = Math.max(5, Math.min(96, Math.round(progress * 100)));
      send({ type: 'progress', value, message: `FFmpeg يعالج الملف… ${value}%` });
    });
    await ffmpeg.load({ coreURL, wasmURL });
    await ffmpeg.writeFile(inputName, input);
    send({ type: 'progress', value: 12, message: 'تم تحميل الملف داخل WASM…' });

    const args = data.format === 'webm'
      ? ['-i', inputName, '-map', '0:v:0?', '-map', '0:a:0?', '-c:v', 'libvpx-vp9', '-crf', '32', '-b:v', '0', '-c:a', 'libopus', outputName]
      : ['-i', inputName, '-map', '0:v:0?', '-map', '0:a:0?', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', outputName];

    await ffmpeg.exec(args);
    const output = await ffmpeg.readFile(outputName);
    const buffer = output.buffer.slice(output.byteOffset, output.byteOffset + output.byteLength);
    await ffmpeg.deleteFile(inputName);
    await ffmpeg.deleteFile(outputName);
    send({
      type: 'done',
      buffer,
      mimeType: data.format === 'webm' ? 'video/webm' : 'video/mp4',
      fileName: outputName,
    }, [buffer]);
  } catch (error) {
    send({ type: 'error', message: error?.message || 'حدث خطأ غير معروف داخل FFmpeg WASM' });
  }
};
