import { FFmpeg } from './vendor/ffmpeg/index.js';
import {
  normalizeMp4ForMobileUpload,
  prepareAppleMobileSource,
} from './mp4-hevc.js';

const CDN_BASES = ['https://cdn.jsdelivr.net/npm/', 'https://unpkg.com/'];
const FFMPEG_CORE = '@ffmpeg/core@0.12.10/dist/esm/';
const CAMERA_CORE = new URL('../ffmpeg-mt/', import.meta.url);
const MEDIABUNNY = 'mediabunny@1.59.0/dist/bundles/mediabunny.min.mjs';
const CAMERA_SHA256 = {
  js: 'a152e7ab4e569f0ed13e861a0bae953160040777a61da07acc86bf60b438195a',
  wasm: 'f9bf8ea8e92e97d49f2dee4c4dcebaa4541f6ad20b2af0e4c316aefa0ba4a845',
  worker: 'f77898d631dc010b45c29c23cb4379c611a7d7b131bf591d08a656bb729a4ca3',
};
const PINNED_SHA256 = {
  [`${FFMPEG_CORE}ffmpeg-core.js`]: '67a48f11645f85439f3fde4f2119042c16b374b910206b7a7a24f342e28dcae3',
  [`${FFMPEG_CORE}ffmpeg-core.wasm`]: '9f57947a5bd530d8f00c5b3f2cb2a3492faa7e5d823315342d6a8656d0a6b7b7',
  [MEDIABUNNY]: '70ec90a8a77458e21d61acc97bab987c7bd905bd5efd1dcbd75e2c3f5b6f1b53',
};
const SUPPORTED_VIDEO = { hevc: 'HEVC/H.265', avc: 'H.264/AVC' };
const engineState = { instance: null, ready: null, urls: [], kind: null };
let inspectorReady;
let activePreparation = false;

function report(onProgress, phase, progress, message, detail = '') {
  onProgress?.({ phase, progress, message, detail });
}

function abortError() {
  return new DOMException('أُلغي تجهيز الفيديو.', 'AbortError');
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw abortError();
}

function raceWithSignal(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve(promise).then(resolve, reject).finally(() => {
      signal.removeEventListener('abort', onAbort);
    });
  });
}

function within(promise, milliseconds, message, signal) {
  let timer;
  let onAbort;
  const limits = [
    Promise.resolve(promise),
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), milliseconds); }),
  ];
  if (signal) {
    limits.push(new Promise((_, reject) => {
      if (signal.aborted) reject(abortError());
      else {
        onAbort = () => reject(abortError());
        signal.addEventListener('abort', onAbort, { once: true });
      }
    }));
  }
  return Promise.race(limits).finally(() => {
    clearTimeout(timer);
    if (onAbort) signal.removeEventListener('abort', onAbort);
  });
}

const toHex = (buffer) => Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('');

async function fetchPinned(path, mimeType, signal) {
  let lastFailure = 'لم يستجب مصدر التنزيل.';
  for (const base of CDN_BASES) {
    throwIfAborted(signal);
    const controller = new AbortController();
    const abortFromCaller = () => controller.abort();
    signal?.addEventListener('abort', abortFromCaller, { once: true });
    const connectTimer = setTimeout(() => controller.abort(), 20_000);
    try {
      const response = await fetch(base + path, { signal: controller.signal });
      clearTimeout(connectTimer);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const buffer = await response.arrayBuffer();
      throwIfAborted(signal);
      const expected = PINNED_SHA256[path];
      const actual = toHex(await crypto.subtle.digest('SHA-256', buffer));
      if (!expected || actual !== expected) throw new Error('فشل التحقق من بصمة الملف.');
      return URL.createObjectURL(new Blob([buffer], { type: mimeType }));
    } catch (cause) {
      clearTimeout(connectTimer);
      if (signal?.aborted) throw abortError();
      lastFailure = cause?.message || String(cause);
    } finally {
      signal?.removeEventListener('abort', abortFromCaller);
    }
  }
  throw new Error(`تعذر تنزيل أداة المعالجة والتحقق من سلامتها (${lastFailure}). تحقق من اتصال الإنترنت ثم أعد المحاولة.`);
}

function loadInspector() {
  if (!inspectorReady) {
    inspectorReady = (async () => {
      const moduleUrl = await fetchPinned(MEDIABUNNY, 'text/javascript');
      try {
        return await import(/* @vite-ignore */ moduleUrl);
      } finally {
        URL.revokeObjectURL(moduleUrl);
      }
    })().catch((cause) => {
      inspectorReady = undefined;
      throw cause;
    });
  }
  return inspectorReady;
}

async function inspectSource(file, onProgress, signal) {
  report(onProgress, 'inspect', 0.08, 'جاري فحص الفيديو…', 'نتأكد من ترميز الصورة والصوت قبل التجهيز.');
  const api = await within(loadInspector(), 45_000, 'انتهت مهلة تشغيل فاحص الفيديو.', signal);
  throwIfAborted(signal);
  const source = new api.Input({ source: new api.BlobSource(file), formats: api.ALL_FORMATS });
  try {
    const [video, audio] = await raceWithSignal(Promise.all([
      source.getPrimaryVideoTrack(),
      source.getPrimaryAudioTrack(),
    ]), signal);
    if (!video) throw new Error('هذا الملف ما فيه مسار فيديو واضح. اختر فيديو الكاميرا الأصلي.');
    const [videoCodec, audioCodec, width, height, frameRate, sampleRate, channels] = await raceWithSignal(Promise.all([
      video.getCodec(),
      audio?.getCodec(),
      video.getCodedWidth(),
      video.getCodedHeight(),
      video.computeFrameRateMetrics({ targetPacketCount: 64 }),
      audio?.getSampleRate(),
      audio?.getNumberOfChannels(),
    ]), signal);

    if (!SUPPORTED_VIDEO[videoCodec]) {
      throw new Error(`ترميز الصورة (${String(videoCodec || 'غير معروف')}) غير مدعوم هنا. يقبل وضوح H.264 أو HEVC فقط كي لا يعيد ضغط الصورة.`);
    }
    if (!audio || audioCodec !== 'aac') {
      throw new Error('يحتاج هذا المسار صوت AAC. اختر فيديو الكاميرا الأصلي بصوته؛ لا يعيد وضوح إنشاء صوت مفقود.');
    }
    if (!channels || channels > 2 || ![44_100, 48_000].includes(sampleRate)) {
      throw new Error('صيغة الصوت غير مدعومة. المطلوب AAC بقناتين كحد أقصى وبتردد 44.1 أو 48 كيلوهرتز.');
    }
    if (Math.max(width, height) > 3840 || frameRate.bestGuessFrameRate > 60.5) {
      throw new Error('الفيديو أعلى من 4K أو 60 إطاراً/ثانية. اختر مقطعاً بدقة 4K أو أقل وبمعدل لا يتجاوز 60 إطاراً.');
    }
    return { codec: videoCodec, width, height, frameRate: frameRate.bestGuessFrameRate };
  } finally {
    source.dispose?.();
  }
}

async function ensureEngine(onProgress, signal, kind = 'single') {
  if (engineState.instance?.loaded && engineState.kind === kind) return engineState.instance;
  if (engineState.instance && engineState.kind !== kind) {
    try { engineState.instance.terminate(); } catch { /* best-effort worker shutdown */ }
    engineState.instance = null; engineState.ready = null;
    for (const url of engineState.urls) URL.revokeObjectURL(url);
    engineState.urls = []; engineState.kind = null;
  }
  if (!engineState.ready) {
    const instance = new FFmpeg();
    engineState.instance = instance;
    engineState.kind = kind;
    engineState.ready = (async () => {
      let coreURL, wasmURL, workerURL;
      if (kind === 'camera') {
        if (!globalThis.crossOriginIsolated || typeof SharedArrayBuffer === 'undefined') {
          throw new Error('محرك كاميرا HEVC متعدد الخيوط يحتاج متصفحاً معزولاً (COOP/COEP). افتح الموقع من رابط Netlify المحدّث وجرب متصفحاً حديثاً.');
        }
        report(onProgress, 'engine-download', 0.12, 'تحميل محرك كاميرا HEVC…', 'نحمّل ملفات FFmpeg core-mt المعدّلة والمتحقق من بصمتها إلى جهازك؛ لا يُرفع الفيديو.');
        const files = [
          ['ffmpeg-core.js', 'text/javascript', CAMERA_SHA256.js],
          ['ffmpeg-core.wasm', 'application/wasm', CAMERA_SHA256.wasm],
          ['ffmpeg-core.worker.js', 'text/javascript', CAMERA_SHA256.worker],
        ];
        const fetched = await within(Promise.all(files.map(async ([file, type, expected]) => {
          const response = await fetch(new URL(file, CAMERA_CORE));
          if (!response.ok) throw new Error(`تعذر تحميل ${file} (${response.status}).`);
          const bytes = await response.arrayBuffer();
          if (toHex(await crypto.subtle.digest('SHA-256', bytes)) !== expected) throw new Error(`فشل التحقق من بصمة ${file}.`);
          return URL.createObjectURL(new Blob([bytes], { type }));
        })), 180_000, 'انتهت مهلة تنزيل محرك الكاميرا.', signal);
        [coreURL, wasmURL, workerURL] = fetched;
        engineState.urls = fetched;
      } else {
        report(onProgress, 'engine-download', 0.12, 'جاري تنزيل محرك الفيديو…', 'أول مرة فقط: ننزّل ملفات المحرك إلى جهازك (نحو 31 ميغابايت). لا يُرفع الفيديو.');
        [coreURL, wasmURL] = await within(Promise.all([
          fetchPinned(`${FFMPEG_CORE}ffmpeg-core.js`, 'text/javascript', signal),
          fetchPinned(`${FFMPEG_CORE}ffmpeg-core.wasm`, 'application/wasm', signal),
        ]), 180_000, 'انتهت مهلة تنزيل محرك الفيديو.', signal);
        engineState.urls = [coreURL, wasmURL];
      }
      throwIfAborted(signal);
      report(onProgress, 'engine-load', 0.36, 'جاري تشغيل محرك الفيديو…', 'اكتمل التنزيل وبدأ التشغيل داخل المتصفح.');
      await within(instance.load({ coreURL, wasmURL, ...(workerURL ? { workerURL } : {}) }), 90_000, 'انتهت مهلة تشغيل محرك الفيديو.', signal);
      return instance;
    })().catch((cause) => {
      try { instance.terminate(); } catch { /* worker may already be closed */ }
      for (const url of engineState.urls) URL.revokeObjectURL(url);
      engineState.instance = null;
      engineState.urls = [];
      engineState.kind = null;
      engineState.ready = null;
      throw cause;
    });
  }
  return within(engineState.ready, 180_000, 'انتهت مهلة تهيئة محرك الفيديو.', signal);
}

export function cancelCurrentPreparation() {
  if (!engineState.instance) return;
  try { engineState.instance.terminate(); } catch { /* best-effort worker shutdown */ }
  engineState.instance = null;
  engineState.ready = null;
  for (const url of engineState.urls) URL.revokeObjectURL(url);
  engineState.urls = [];
  engineState.kind = null;
}

async function verifyFinalFile(bytes, sourceProfile, onProgress, signal) {
  report(onProgress, 'verify', 0.90, 'جاري فحص الملف النهائي…', 'نتأكد من مساري الصورة والصوت قبل إظهار رابط الحفظ.');
  const api = await within(loadInspector(), 45_000, 'انتهت مهلة فحص الملف النهائي.', signal);
  const verify = new api.Input({
    source: new api.BlobSource(new Blob([bytes], { type: 'video/quicktime' })),
    formats: api.ALL_FORMATS,
  });
  try {
    const [video, audio] = await raceWithSignal(Promise.all([
      verify.getPrimaryVideoTrack(),
      verify.getPrimaryAudioTrack(),
    ]), signal);
    const [codec, width, height, audioCodec, sampleRate, channels] = await raceWithSignal(Promise.all([
      video?.getCodec(),
      video?.getCodedWidth(),
      video?.getCodedHeight(),
      audio?.getCodec(),
      audio?.getSampleRate(),
      audio?.getNumberOfChannels(),
    ]), signal);
    if (codec !== sourceProfile.codec || audioCodec !== 'aac' || width !== sourceProfile.width || height !== sourceProfile.height || sampleRate !== 48_000 || channels !== 2) {
      throw new Error('فشل فحص الملف النهائي، لذلك لم نعرض رابط تنزيل قد يكون ناقصاً. جرّب مقطعاً آخر من الكاميرا.');
    }
  } finally {
    verify.dispose?.();
  }
}


export async function prepareVideo(file, { onProgress, signal, mode = 'max' } = {}) {
  if (activePreparation) throw new Error('هناك عملية تجهيز قيد العمل.');
  activePreparation = true;
  const inputName = `source-${Date.now()}${file.name.match(/\.(mov|mp4|m4v)$/i)?.[0] || '.mov'}`;
  const outputName = `wudooh-${Date.now()}.mp4`;
  let ffmpeg;
  let progressHandler;
  let sourceBytes;
  try {
    throwIfAborted(signal);
    report(onProgress, 'read', 0.03, 'جاري قراءة الملف على جهازك…', 'الفيديو لا يغادر المتصفح.');
    sourceBytes = new Uint8Array(await raceWithSignal(file.arrayBuffer(), signal));

    // Matches the reference's special iPhone HEVC path: adjust MP4 indexes and
    // metadata locally without re-encoding the picture stream.
    let direct;
    try { direct = prepareAppleMobileSource(sourceBytes); } catch { direct = null; }
    if (mode === 'max' && direct?.standardContainer) {
      throwIfAborted(signal);
      report(onProgress, 'direct', 0.72, 'جاري ترتيب ملف HEVC…', 'مسار iPhone المباشر يحافظ على بيانات الصورة الأصلية دون إعادة ترميزها.');
      const bytes = direct.bytes;
      report(onProgress, 'complete', 1, 'اكتمل تجهيز الملف.', 'تم ترتيب الحاوية محلياً.');
      return { bytes, path: 'direct-hevc', codec: 'hevc' };
    }

    const sourceProfile = await inspectSource(file, onProgress, signal);
    const hasIsolatedCameraEngine = globalThis.crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined';
    const useCameraEngine = sourceProfile.codec === 'hevc' && hasIsolatedCameraEngine;
    if (sourceProfile.codec === 'hevc' && !useCameraEngine) {
      report(onProgress, 'engine-download', 0.12, 'جاري تشغيل مسار HEVC التوافقي…', 'الاستضافة لا توفر العزل المطلوب للمحرك متعدد الخيوط؛ سنستخدم FFmpeg أحادي الخيط وننسخ الصورة الأصلية دون إعادة ضغط.');
    }
    ffmpeg = await ensureEngine(onProgress, signal, useCameraEngine ? 'camera' : 'single');
    progressHandler = ({ progress }) => {
      if (Number.isFinite(progress)) {
        report(onProgress, 'convert', Math.min(0.88, Math.max(0.40, 0.40 + progress * 0.47)), 'جاري تجهيز الملف محلياً…', `التقدم ${Math.round(Math.min(1, Math.max(0, progress)) * 100)}٪`);
      }
    };
    ffmpeg.on('progress', progressHandler);
    throwIfAborted(signal);
    report(onProgress, 'convert', 0.42, 'جاري تجهيز الملف…', 'ننسخ مسار الصورة كما هو، ونحوّل الصوت إلى AAC ستيريو 48 كيلوهرتز.');
    await within(ffmpeg.writeFile(inputName, sourceBytes), 60_000, 'انتهت مهلة قراءة الفيديو في المحرك.', signal);
    sourceBytes = null;
    const args = [
      '-noautorotate', '-i', inputName,
      '-map', '0:v:0', '-map', '0:a?',
      '-map_metadata', '0', '-map_chapters', '-1', '-metadata', 'creation_time=',
      ...(mode === 'compressed' ? ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '25', '-pix_fmt', 'yuv420p'] : ['-c:v', 'copy']), '-c:a', 'aac', '-ar', '48000', '-ac', '2', '-b:a', '192k',
      '-movflags', '+faststart', '-f', 'mov', outputName,
    ];
    const exitCode = await within(ffmpeg.exec(args), 240_000, 'انتهت مهلة تجهيز الفيديو.', signal);
    if (exitCode !== 0) throw new Error(`تعذر إكمال تجهيز الفيديو (FFmpeg ${exitCode}).`);
    const rawBytes = await within(ffmpeg.readFile(outputName), 60_000, 'انتهت مهلة قراءة الملف الناتج.', signal);
    const prepared = normalizeMp4ForMobileUpload(rawBytes);
    if (!prepared.standardContainer) throw new Error('تعذر ترتيب الملف بالشكل المطلوب للرفع. جرّب مقطعاً أصلياً آخر.');
    const bytes = prepared.bytes;
    const expectedProfile = mode === 'compressed' ? { ...sourceProfile, codec: 'avc' } : sourceProfile;
    await verifyFinalFile(bytes, expectedProfile, onProgress, signal);
    report(onProgress, 'complete', 1, 'اكتمل تجهيز الملف.', mode === 'compressed' ? 'تم ضغط الفيديو محلياً بترميز H.264؛ قد تتغير تفاصيل الصورة أو ألوان HDR.' : `الصورة (${SUPPORTED_VIDEO[sourceProfile.codec]}) بقيت دون إعادة ضغط، والصوت أصبح AAC.`);
    return { bytes, path: mode === 'compressed' ? 'ffmpeg-h264' : 'ffmpeg-remux', codec: mode === 'compressed' ? 'avc' : sourceProfile.codec };
  } catch (cause) {
    if (signal?.aborted) throw abortError();
    throw cause;
  } finally {
    if (ffmpeg && progressHandler) ffmpeg.off('progress', progressHandler);
    if (ffmpeg?.loaded) {
      await Promise.allSettled([
        ffmpeg.deleteFile(inputName),
        ffmpeg.deleteFile(outputName),
      ]);
    }
    sourceBytes = null;
    activePreparation = false;
  }
}
