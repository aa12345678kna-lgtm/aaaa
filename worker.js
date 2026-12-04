import { FFmpeg } from './vendor/ffmpeg/index.js?build=quality-v2';
import { applyReferenceAacTail, normalizeMp4ForMobileUpload, prepareAppleMobileSource } from './mp4-hevc.js?build=barhoum-v1';

const ffmpeg = new FFmpeg();
const coreBase = new URL('./vendor/ffmpeg/core/', import.meta.url);
const coreURL = new URL('ffmpeg-core.js', coreBase).href;
const wasmURL = new URL('ffmpeg-core.wasm', coreBase).href;

const cleanName = (name) => name.toLowerCase().replace(/[^a-z0-9._-]/g, '_') || 'input.mov';
const send = (message, transfer = []) => self.postMessage(message, transfer);

const finish = (bytes, fileName, message) => {
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  send({ type: 'done', buffer, mimeType: 'video/mp4', fileName, message }, [buffer]);
};

self.onmessage = async ({ data }) => {
  if (data.type !== 'process') return;
  const inputName = cleanName(data.fileName);
  const input = new Uint8Array(data.buffer);
  let inputWritten = false;
  let outputName = '';

  try {
    send({ type: 'progress', value: 5, message: 'فحص وترتيب الملف الأصلي…' });

    // مسار سريع لملفات كاميرا الآيفون: نرتب فهرس QuickTime فقط،
    // وتبقى إطارات HEVC/H.264 والصوت وبيانات HDR كما هي دون إعادة ضغط.
    const direct = prepareAppleMobileSource(input);
    if (direct.standardContainer) {
      const reference = applyReferenceAacTail(direct.bytes);
      send({ type: 'progress', value: 92, message: 'الصورة والإطارات بقيت مثل الأصل…' });
      finish(reference?.bytes || direct.bytes, 'barhoum-reference.mp4', 'الصورة والإطارات بقيت مثل الأصل.');
      return;
    }

    send({ type: 'progress', value: 10, message: 'تحميل محرك FFmpeg WASM محليًا…' });
    ffmpeg.on('progress', ({ progress }) => {
      const value = Math.max(12, Math.min(86, Math.round(progress * 74 + 12)));
      send({ type: 'progress', value, message: `نسخ الصورة وتجهيز الصوت… ${value}%` });
    });
    await ffmpeg.load({ coreURL, wasmURL });
    await ffmpeg.writeFile(inputName, input);
    inputWritten = true;
    send({ type: 'progress', value: 18, message: 'ننسخ صورة الفيديو كما هي داخل ملف جاهز…' });

    outputName = `barhoum-output-${Date.now()}.mp4`;
    const args = [
      '-noautorotate', '-i', inputName,
      '-map', '0:v:0', '-map', '0:a?',
      '-map_metadata', '0', '-map_chapters', '-1',
      '-metadata', 'creation_time=',
      '-c:v', 'copy',
      '-c:a', 'aac', '-ar', '48000', '-ac', '2', '-b:a', '192k',
      '-movflags', '+faststart', '-f', 'mov', outputName,
    ];
    const exitCode = await ffmpeg.exec(args);
    if (exitCode !== 0) throw new Error(`FFmpeg exit ${exitCode}`);

    const raw = await ffmpeg.readFile(outputName);
    const prepared = normalizeMp4ForMobileUpload(raw);
    if (!prepared.standardContainer) throw new Error('تعذر ترتيب الملف بصيغة مناسبة للرفع.');
    const reference = applyReferenceAacTail(prepared.bytes);
    send({ type: 'progress', value: 94, message: 'فحص الملف النهائي…' });
    finish(reference?.bytes || prepared.bytes, 'barhoum-reference.mp4', 'الصورة والإطارات مثل الأصل، والملف جاهز للرفع.');
  } catch (error) {
    send({ type: 'error', message: error?.message || 'حدث خطأ غير معروف داخل FFmpeg WASM' });
  } finally {
    try {
      if (inputWritten) await ffmpeg.deleteFile(inputName);
      if (outputName) await ffmpeg.deleteFile(outputName);
    } catch {}
  }
};
