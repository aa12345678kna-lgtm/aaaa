const $ = selector => document.querySelector(selector);
import { applyReferenceAacTail, normalizeMp4ForMobileUpload, prepareAppleMobileFile, prepareAppleMobileSource, prepareEngineOutput } from './mp4-hevc.js?build=barhoum-v4';
// وضع المعالجة الوحيد: يطابق مسار CLASSIC المرجعي ويعمل محليًا داخل المتصفح.
const referenceMode = true;
const input = $('#video-file'), dropzone = $('#dropzone'), fileCard = $('#file-card'), preview = $('#file-preview'), maxNote = $('#max-note');
const prepare = $('#prepare'), error = $('#error'), progress = $('#progress'), title = $('#progress-title'), detail = $('#progress-detail'), fill = $('#bar-fill'), download = $('#download'), uploadGuide = $('#upload-guide'), cancel = $('#cancel');
const urlField = $('#video-url'), urlButton = $('#use-video-url'), urlError = $('#url-error');
const coverTool = $('#cover-tool'), coverVideo = $('#cover-preview'), coverTime = $('#cover-time'), coverTimeLabel = $('#cover-time-label');
let file, previewUrl, resultUrl, ffmpeg, engineReady, packerReady;
// v2: حالة التشغيل والإلغاء
let busy = false, cancelled = false, cancelRun = null, engineGeneration = 0;
const PREPARE_LABEL = 'جهّز الملف';
// v24: الرسالة تقول للعميل كيف يحلها بنفسه.
// v27: بعد تقليل الذاكرة، ملف 273 ميجابايت صار ياخذ تقريباً ثلث الذاكرة اللي كان ياخذها.
const IOS_ENGINE_MAX = 300 * 1024 * 1024;
const IOS_ENGINE_MESSAGE = 'هذا الملف كبير على متصفح الآيفون (أكبر من 300 ميجابايت). إذا كان من كب كات أو أي برنامج مونتاج، صدّره بـ30 إطار أو قصّر المقطع. وإذا عندك الأصلي من الكاميرا، اختره من «الملفات» (اسمه يبدأ بـ IMG)، والأصلي يتجهز حتى لو كان حجمه كبير.';
const HIGH_FPS_MESSAGE = 'هذا الفيديو أعلى من 4K أو من 60 إطار في الثانية، وتيك توك أعلى شي يدعم 60 إطار. في الكاميرا اضغط على رقم الإطارات فوق وخلّه 60 (والدقة 4K أو أقل)، وصوّر من جديد.';
const CANCELLED = 'BARHOUM_CANCELLED';
const SUPPORTED_VIDEO = { hevc: 'HEVC/H.265', avc: 'H.264/AVC' };
const mb = value => `${(value / 1024 / 1024).toFixed(1)} MB`;
// v5: أدوات التجهيز تنزل من شبكتين (jsDelivr، وإذا تعطلت unpkg)، وكل ملف
// نتحقق من بصمته SHA-256 قبل ما يشتغل. لو تغيّر أي بايت ما نشغّله.
const CDN_BASES = ['https://cdn.jsdelivr.net/npm/', 'https://unpkg.com/'];
const FFMPEG_CORE = '@ffmpeg/core@0.12.10/dist/esm/';
const MEDIABUNNY = 'mediabunny@1.59.0/dist/bundles/mediabunny.min.mjs';
const PINNED_SHA256 = {
  [`${FFMPEG_CORE}ffmpeg-core.js`]: '67a48f11645f85439f3fde4f2119042c16b374b910206b7a7a24f342e28dcae3',
  [`${FFMPEG_CORE}ffmpeg-core.wasm`]: '9f57947a5bd530d8f00c5b3f2cb2a3492faa7e5d823315342d6a8656d0a6b7b7',
  [MEDIABUNNY]: '70ec90a8a77458e21d61acc97bab987c7bd905bd5efd1dcbd75e2c3f5b6f1b53',
};
const toHex = buffer => Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, '0')).join('');
// v27: نحتفظ بالمحرك بعد أول تنزيل، عشان لما نقفله ونفتحه ما ينزل مرة ثانية.
const pinnedUrls = new Map();
async function fetchPinned(path, type, bases = CDN_BASES) {
  // فاحص الفيديو يلغي رابطه بعد ما يتحمّل، فنحتفظ بس بملفات المحرك.
  if (!path.startsWith(FFMPEG_CORE)) return fetchPinnedOnce(path, type, bases);
  if (pinnedUrls.has(path)) return pinnedUrls.get(path);
  const url = await fetchPinnedOnce(path, type, bases);
  pinnedUrls.set(path, url);
  return url;
}
async function fetchPinnedOnce(path, type, bases) {
  let lastFailure = 'no source';
  for (const base of bases) {
    // مهلة الاتصال بس: إذا ما رد الخادم خلال 20 ثانية ننتقل للشبكة الثانية.
    // بعد ما يبدأ التنزيل نتركه يكمل، لأن النت البطيء ياخذ وقت مع 31 ميجابايت.
    const controller = new AbortController();
    const connectTimer = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(base + path, { signal: controller.signal });
      clearTimeout(connectTimer);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const buffer = await response.arrayBuffer();
      if (toHex(await crypto.subtle.digest('SHA-256', buffer)) !== PINNED_SHA256[path]) throw new Error('integrity mismatch');
      return URL.createObjectURL(new Blob([buffer], { type }));
    } catch (cause) {
      clearTimeout(connectTimer);
      lastFailure = `${base} ${cause?.message || cause}`;
    }
  }
  throw new Error(`load failed (${lastFailure})`);
}
// v3: شريط المراحل (اختيار، تجهيز، حفظ) يتبع حالة الصفحة
const setStep = current => document.querySelectorAll('[data-step]').forEach(item => {
  const index = Number(item.dataset.step);
  item.classList.toggle('done', index < current);
  item.classList.toggle('current', index === current);
});
const showError = message => { error.textContent = message; error.hidden = false; prepare.disabled = true; setStep(1); };
const clearError = () => { error.hidden = true; };
const isMp4OrMov = f => /\.(mp4|mov|m4v)$/i.test(f.name || '');
const isCancel = cause => cancelled || cause?.message === CANCELLED;
const setProgress = (heading, message, percent) => {
  title.textContent = heading;
  detail.textContent = message;
  fill.style.width = `${percent}%`;
};
const within = (promise, milliseconds, message) => new Promise((resolve, reject) => {
  const timeout = setTimeout(() => reject(new Error(message)), milliseconds);
  promise.then(value => { clearTimeout(timeout); resolve(value); }, cause => { clearTimeout(timeout); reject(cause); });
});
// v23: الآيفون لما تختار الفيديو من «مكتبة الصور» يضغطه ويعطيه امتداد .mov بحروف صغيرة.
// ملف الكاميرا الأصلي من «الملفات» امتداده .MOV بحروف كبيرة. نوقف قبل ما يضيع العميل تجربته على نسخة مضغوطة.
const photosNote = $('#photos-note');
const isAppleMobile = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const looksPhotosCopy = f => isAppleMobile && /\.mov$/.test(f.name || '');
preview.addEventListener('loadeddata', () => { preview.currentTime = 0; preview.pause(); });
preview.addEventListener('loadedmetadata', () => {
  if (!file) return;
  const dimensions = preview.videoWidth && preview.videoHeight ? `، ${preview.videoWidth}×${preview.videoHeight}` : '';
  const duration = Number.isFinite(preview.duration) ? `، ${timeLabel(preview.duration)}` : '';
  $('#file-info').textContent = `${mb(file.size)}${dimensions}${duration} — تُقرأ التفاصيل على جهازك`;
});
coverVideo.addEventListener('loadedmetadata', () => {
  coverTime.max = String(Math.max(0, coverVideo.duration || 0));
  coverTime.value = '0';
  coverTimeLabel.textContent = '0:00.00';
});
const timeLabel = seconds => {
  const safe = Math.max(0, Number(seconds) || 0);
  const minutes = Math.floor(safe / 60);
  return `${minutes}:${String(Math.floor(safe % 60)).padStart(2, '0')}.${String(Math.floor((safe % 1) * 100)).padStart(2, '0')}`;
};
function seekCover(seconds) {
  if (!Number.isFinite(coverVideo.duration)) return;
  const time = Math.min(Math.max(0, seconds), Math.max(0, coverVideo.duration - 0.01));
  coverTime.value = String(time);
  coverTimeLabel.textContent = timeLabel(time);
  coverVideo.currentTime = time;
}
coverTime.addEventListener('input', () => seekCover(Number(coverTime.value)));
$('#cover-back').addEventListener('click', () => seekCover(Number(coverTime.value) - 0.05));
$('#cover-forward').addEventListener('click', () => seekCover(Number(coverTime.value) + 0.05));
$('#save-cover').addEventListener('click', async () => {
  if (coverVideo.seeking) await Promise.race([new Promise(resolve => coverVideo.addEventListener('seeked', resolve, { once: true })), new Promise(resolve => setTimeout(resolve, 1500))]);
  if (coverVideo.readyState < 2 || !coverVideo.videoWidth) return;
  const canvas = document.createElement('canvas');
  canvas.width = coverVideo.videoWidth; canvas.height = coverVideo.videoHeight;
  const context = canvas.getContext('2d');
  context.drawImage(coverVideo, 0, 0, canvas.width, canvas.height);
  canvas.toBlob(blob => {
    if (!blob) return;
    const href = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = href; anchor.download = `${file.name.replace(/\.(mov|mp4|m4v)$/i, '')}-cover.jpg`;
    anchor.click(); setTimeout(() => URL.revokeObjectURL(href), 1000);
  }, 'image/jpeg', 0.92);
});
$('#photos-continue').addEventListener('click', () => {
  if (!file || busy) return;
  photosNote.hidden = true; maxNote.hidden = false; prepare.disabled = false; setStep(2);
});

function selectFile(next) {
  if (!next || busy) return;
  if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = undefined; }
  preview.removeAttribute('src'); preview.load();
  coverVideo.removeAttribute('src'); coverVideo.load(); coverTool.hidden = true;
  clearError(); urlError.hidden = true; photosNote.hidden = true; file = undefined;
  prepare.disabled = true; prepare.textContent = PREPARE_LABEL; fileCard.hidden = true; maxNote.hidden = true; download.hidden = true; uploadGuide.hidden = true; progress.hidden = true; setStep(1);
  if (!isMp4OrMov(next)) return showError('هذا الملف مو فيديو MP4 أو MOV. اختر الفيديو الأصلي من تطبيق «الملفات».');
  // v24: حد الحجم صار وقت التجهيز، لأن فيديو الآيفون الأصلي يتجهز الحين بدون ما ينقرى كامل في الذاكرة.
  file = next; previewUrl = URL.createObjectURL(next); preview.src = previewUrl; coverVideo.src = previewUrl; $('#file-name').textContent = next.name; $('#file-info').textContent = `الحجم ${mb(next.size)}، ونفحصه على جهازك قبل التجهيز`;
  fileCard.hidden = false;
  if (looksPhotosCopy(next)) { photosNote.hidden = false; return; }
  maxNote.hidden = false; prepare.disabled = false; setStep(2);
}
input.addEventListener('change', () => selectFile(input.files[0]));
$('#change-file').addEventListener('click', () => { if (!busy) input.click(); });
urlButton.addEventListener('click', async () => {
  if (busy) return;
  urlError.hidden = true;
  let parsed;
  try { parsed = new URL(urlField.value.trim()); }
  catch { urlError.textContent = 'أدخل رابط فيديو صالحًا يبدأ بـ https://'; urlError.hidden = false; return; }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    urlError.textContent = 'استخدم رابط HTTPS مباشرًا من دون اسم مستخدم أو كلمة مرور.'; urlError.hidden = false; return;
  }
  urlButton.disabled = true;
  urlButton.textContent = 'جارٍ جلب الفيديو…';
  try {
    const response = await fetch(parsed.href, { mode: 'cors', credentials: 'omit' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const advertisedSize = Number(response.headers.get('content-length') || 0);
    if (advertisedSize > 350 * 1024 * 1024) throw new Error('حجم الفيديو من الرابط أكبر من 350 ميجابايت.');
    const blob = await response.blob();
    const pathName = decodeURIComponent(parsed.pathname.split('/').pop() || 'video.mp4');
    const type = blob.type || response.headers.get('content-type') || '';
    const validExtension = /\.(mp4|mov|m4v)$/i.test(pathName);
    const supportedType = /^video\/(mp4|quicktime|x-m4v)(;|$)/i.test(type);
    if (!validExtension && !supportedType) throw new Error('الرابط يجب أن يشير إلى فيديو MP4 أو MOV مباشر.');
    if (blob.size > 350 * 1024 * 1024) throw new Error('حجم الفيديو من الرابط أكبر من 350 ميجابايت.');
    const name = validExtension ? pathName : (/quicktime/i.test(type) ? 'video.mov' : 'video.mp4');
    const linkedFile = new File([blob], name, { type: type.split(';')[0] || 'video/mp4', lastModified: Date.now() });
    selectFile(linkedFile);
    if (!file) throw new Error('الرابط لا يشير إلى فيديو MP4 أو MOV مباشر.');
  } catch (cause) {
    urlError.textContent = /Failed to fetch|NetworkError|CORS/i.test(String(cause?.message || cause))
      ? 'تعذّر الوصول إلى الرابط من المتصفح. تأكد أنه رابط مباشر، وأن خادم المصدر يسمح بالوصول من مواقع أخرى (CORS).'
      : `تعذّر جلب الفيديو: ${cause?.message || 'تحقق من الرابط وحاول مرة أخرى.'}`;
    urlError.hidden = false;
  } finally {
    urlButton.disabled = false;
    urlButton.textContent = 'استخدام الرابط';
  }
});
['dragenter','dragover'].forEach(type => dropzone.addEventListener(type, event => { event.preventDefault(); dropzone.classList.add('dragging'); }));
['dragleave','drop'].forEach(type => dropzone.addEventListener(type, event => { event.preventDefault(); dropzone.classList.remove('dragging'); }));
dropzone.addEventListener('drop', event => selectFile(event.dataTransfer.files[0]));

async function engine() {
  if (engineReady) return engineReady;
  // A cancel bumps the generation; a load that belongs to an older generation
  // shuts its own worker down instead of leaking it or touching the new run.
  const generation = engineGeneration;
  const abandoned = () => generation !== engineGeneration;
  const report = (...args) => { if (!abandoned()) setProgress(...args); };
  let instance;
  engineReady = (async () => {
    report('جاري تنزيل محرك التجهيز…', 'أول مرة بس: ننزّل محرك الفيديو (حوالي 31 ميجابايت). الفيديو نفسه ما يُرفع.', 8);
    const { FFmpeg } = await import('./vendor/ffmpeg/index.js');
    instance = new FFmpeg();
    instance.on('progress', ({ progress: amount }) => { if (!abandoned() && Number.isFinite(amount)) fill.style.width = `${Math.min(95, Math.max(18, 18 + amount * 74))}%`; });
    report('جاري تنزيل المحرك…', 'خل الصفحة مفتوحة والشاشة شغالة.', 15);
    const [coreURL, wasmURL] = await within(Promise.all([
      fetchPinned(`${FFMPEG_CORE}ffmpeg-core.js`, 'text/javascript'),
      fetchPinned(`${FFMPEG_CORE}ffmpeg-core.wasm`, 'application/wasm')
    ]), 180000, 'انتهت مهلة تنزيل المحرك.');
    if (abandoned()) throw new Error(CANCELLED);
    report('جاري تشغيل المحرك…', 'اكتمل التنزيل، ونشغّل المحرك الحين.', 36);
    await within(instance.load({ coreURL, wasmURL }), 90000, 'انتهت مهلة تشغيل المحرك.');
    if (abandoned()) throw new Error(CANCELLED);
    report('المحرك جاهز', 'نبدأ الحين تجهيز الفيديو.', 42);
    ffmpeg = instance;
    return instance;
  })().catch(cause => {
    try { instance?.terminate(); } catch {}
    if (!abandoned()) { engineReady = undefined; ffmpeg = undefined; }
    throw cause;
  });
  return engineReady;
}

// Mediabunny is used for strict inspection only. The final container stays the
// FFmpeg/QuickTime output because it preserves Apple's `Core Media Audio`
// handler instead of substituting a browser-specific audio handler.
async function packer() {
  if (packerReady) return packerReady;
  packerReady = loadInspector()
    .catch(cause => { packerReady = undefined; throw cause; });
  return packerReady;
}

async function loadInspector() {
  const url = await fetchPinned(MEDIABUNNY, 'text/javascript');
  try {
    return await import(url);
  } catch {
    // احتياط لمتصفح ما يقبل تشغيل الملف من نسخة محلية: نشغّله من الشبكة مباشرة.
    return import(CDN_BASES[0] + MEDIABUNNY);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function inspectSource(selected) {
  setProgress('جاري فحص الفيديو…', 'نتأكد إن الصورة الأصلية تنتسخ كما هي بدون ضغط.', 8);
  const api = await within(packer(), 45000, 'انتهت مهلة تشغيل فاحص الفيديو.');
  const source = new api.Input({ source: new api.BlobSource(selected), formats: api.ALL_FORMATS });
  try {
    const [video, audio] = await Promise.all([source.getPrimaryVideoTrack(), source.getPrimaryAudioTrack()]);
    if (!video) throw new Error('هذا الملف ما فيه فيديو واضح. اختر فيديو الكاميرا الأصلي.');
    const [videoCodec, audioCodec, width, height, frameRate, sampleRate, channels] = await Promise.all([
      video.getCodec(),
      audio?.getCodec(),
      video.getCodedWidth(),
      video.getCodedHeight(),
      video.computeFrameRateMetrics({ targetPacketCount: 64 }),
      audio?.getSampleRate(),
      audio?.getNumberOfChannels(),
    ]);
    // v2: H.264 مقبول أيضًا؛ الصورة تُنسخ كما هي في الحالتين بلا إعادة ضغط.
    if (!SUPPORTED_VIDEO[videoCodec]) {
      throw new Error(`هذا الفيديو مسجّل بترميز ${String(videoCodec || 'غير معروف')}، والمدعوم HEVC (H.265) أو H.264. ما نحوّله هنا لأن التحويل يعيد ضغط الصورة. اختر فيديو الكاميرا الأصلي.`);
    }
    if (!audio || audioCodec !== 'aac') throw new Error('هذا الفيديو ما فيه صوت AAC. اختر فيديو الكاميرا الأصلي بصوته.');
    if (!channels || channels > 2 || ![44100, 48000].includes(sampleRate)) {
      throw new Error('صوت هذا الفيديو غير مدعوم. المدعوم AAC ستيريو بتردد 44.1 أو 48 كيلوهرتز، مثل تصوير كاميرا الجوال.');
    }
    if (Math.max(width, height) > 3840 || frameRate.bestGuessFrameRate > 60.5) {
      throw new Error(HIGH_FPS_MESSAGE);
    }
    return { codec: videoCodec, width, height, frameRate: frameRate.bestGuessFrameRate };
  } finally {
    source.dispose?.();
  }
}

async function verifyFinalFile(rawBytes, sourceProfile) {
  setProgress('جاري فحص الملف النهائي…', 'نتأكد من الصورة والصوت قبل ما نعطيك الملف.', 90);
  const api = await packer();
  const verify = new api.Input({
    source: new api.BlobSource(new Blob([rawBytes], { type: 'video/quicktime' })),
    formats: api.ALL_FORMATS,
  });
  try {
    const [video, audio] = await Promise.all([verify.getPrimaryVideoTrack(), verify.getPrimaryAudioTrack()]);
    const [codec, width, height, audioCodec, sampleRate, channels] = await Promise.all([
      video?.getCodec(), video?.getCodedWidth(), video?.getCodedHeight(), audio?.getCodec(),
      audio?.getSampleRate(), audio?.getNumberOfChannels(),
    ]);
    if (codec !== sourceProfile.codec || audioCodec !== 'aac' || width !== sourceProfile.width || height !== sourceProfile.height || sampleRate !== 48000 || channels !== 2) {
      throw new Error('فشل فحص الملف النهائي، فما عطيناك نسخة ممكن تكون ناقصة. جرّب مرة ثانية أو اختر مقطع آخر.');
    }
  } finally {
    verify.dispose?.();
  }
}

function offerResult(bytes, message, options = {}) {
  if (resultUrl) URL.revokeObjectURL(resultUrl);
  const extension = options.extension || 'mp4';
  const mime = options.mime || (extension === 'mov' ? 'video/quicktime' : 'video/mp4');
  const output = bytes instanceof Blob ? bytes : new Blob([bytes], { type: mime });
  resultUrl = URL.createObjectURL(output);
  download.href = resultUrl;
  const baseName = file.name.replace(/\.(mov|mp4|m4v)$/i, '');
  const suffix = options.suffix ?? (referenceMode ? '-barhoum-reference' : '-barhoum-max');
  download.download = `${baseName}${suffix}.${extension}`;
  title.textContent = 'الملف جاهز';
  detail.textContent = message;
  fill.style.width = '100%';
  download.hidden = false; uploadGuide.hidden = false; coverTool.hidden = false; prepare.disabled = false; prepare.textContent = 'جهّز مرة أخرى'; setStep(3);
  // بعد آخر مقطع مجاني ما نفتح نافذة الكود فوق زر الحفظ؛ تنفتح في المرة الجاية.
}

// v27: يقفل المحرك ويفضي ذاكرته. المرة الجاية يشتغل من نسخته المحفوظة بدون تنزيل جديد.
function releaseEngine() {
  engineGeneration += 1;
  if (ffmpeg) { try { ffmpeg.terminate(); } catch {} }
  ffmpeg = undefined; engineReady = undefined;
}

// v2: زر الإلغاء يوقف العملية فورًا، ويقفل المحرك إذا كان شغالًا.
cancel.addEventListener('click', () => {
  if (!busy || cancelled) return;
  cancelled = true;
  cancel.disabled = true;
  engineGeneration += 1;
  if (ffmpeg) { try { ffmpeg.terminate(); } catch {} }
  ffmpeg = undefined; engineReady = undefined;
  cancelRun?.(new Error(CANCELLED));
});

prepare.addEventListener('click', async () => {
  if (!file || busy) return;
  busy = true; cancelled = false;
  const cancelSignal = new Promise((_, reject) => { cancelRun = reject; });
  cancelSignal.catch(() => {});
  const step = promise => Promise.race([promise, cancelSignal]);
  try {
    clearError(); progress.hidden = false; prepare.disabled = true; download.hidden = true; uploadGuide.hidden = true; coverTool.hidden = true; fill.style.width = '4%';
    cancel.hidden = false; cancel.disabled = false;
    const directMessage = referenceMode ? 'الصورة والإطارات بقيت مثل الأصل. احفظ الملف، ثم ارفعه من المتصفح. وإذا ما اشتغل الصوت في معاينة الجوال، هذا متوقع ويشتغل بعد الرفع.' : 'الصورة والإطارات والصوت بقيت مثل الأصل. احفظ الملف، ثم ارفعه من المتصفح.';
    // v24: فيديو الآيفون الأصلي يتجهز بدون تحميله كامل في الذاكرة. نفس الناتج
    // بالضبط، بس الملفات الكبيرة ما عادت تفشل على الجوال.
    let lean = null;
    try {
      lean = await step(prepareAppleMobileFile(file, { reference: referenceMode }));
    } catch (cause) {
      if (isCancel(cause)) throw cause;
      console.warn(cause);
      lean = null;
    }
    if (lean?.standardContainer) {
      setProgress('جاري ترتيب الملف…', 'الصورة والصوت يبقون مثل الأصل، بدون إعادة ضغط.', 72);
      offerResult(lean.blob, directMessage);
      return;
    }
    if (file.size > 350 * 1024 * 1024) throw new Error('هذا الملف أكبر من 350 ميجابايت، وممكن ما تتسع له ذاكرة المتصفح. جرّب مقطع أقصر.');
    // v26: هالطريقة تنسخ الملف داخل الذاكرة كذا مرة، وسفاري في الآيفون يقفل الصفحة ويعيد
    // فتحها إذا كبر الملف (صار مع ملف 251 ميجابايت). نوقف قبل ما يضيع وقت العميل.
    if (isAppleMobile && file.size > IOS_ENGINE_MAX) throw new Error(IOS_ENGINE_MESSAGE);
    // Compatible iPhone HDR sources take the direct route. It moves only the
    // MP4 indexes and metadata; HEVC video, AAC audio, and Apple data tracks
    // stay byte-for-byte intact, so no browser video engine is needed.
    // v27: الطريقة القديمة بالذاكرة تشتغل بس إذا الطريقة الجديدة ما قدرت تحكم على الملف.
    if (!lean) {
      const direct = prepareAppleMobileSource(new Uint8Array(await step(file.arrayBuffer())));
      if (direct.standardContainer) {
        setProgress('جاري ترتيب الملف…', 'الصورة والصوت يبقون مثل الأصل، بدون إعادة ضغط.', 72);
        const reference = referenceMode ? applyReferenceAacTail(direct.bytes) : null;
        offerResult(reference?.bytes || direct.bytes, directMessage);
        return;
      }
    }
    const sourceProfile = await step(inspectSource(file));
    const instance = await step(engine());
    const extension = file.name.match(/\.[^.]+$/)?.[0] || '.mov';
    let inputName = `source-${Date.now()}${extension}`;
    const outputName = `barhoum-max-${Date.now()}.mp4`;
    title.textContent = 'جاري التجهيز…';
    detail.textContent = 'ننسخ صورة الفيديو وإطاراته كما هي داخل ملف جاهز للرفع.';
    // v27: المحرك يقرأ الفيديو من مكانه في الجوال (WORKERFS) بدل ما ننسخه كامل
    // لذاكرة المتصفح. نفس الأمر ونفس الناتج، بس الذاكرة أقل بكثير.
    const mountPoint = `/barhoum-in-${Date.now()}`;
    let mounted = false;
    try {
      await step(instance.createDir(mountPoint));
      mounted = await step(instance.mount('WORKERFS', { blobs: [{ name: inputName, data: file }] }, mountPoint));
    } catch (cause) {
      if (isCancel(cause)) throw cause;
      console.warn(cause);
    }
    if (mounted) inputName = `${mountPoint}/${inputName}`;
    else await step(instance.writeFile(inputName, new Uint8Array(await step(file.arrayBuffer()))));
    // Keep the source's Apple stream handlers, but clear the old recording date
    // from the new container. This matches the clean local-delivery shape we
    // validated without touching the HEVC picture stream.
    const args = ['-noautorotate', '-i', inputName, '-map', '0:v:0', '-map', '0:a?', '-map_metadata', '0', '-map_chapters', '-1', '-metadata', 'creation_time=', '-c:v', 'copy', '-c:a', 'aac', '-ar', '48000', '-ac', '2', '-b:a', '192k', '-movflags', '+faststart', '-f', 'mov', outputName];
    // v27: نحجز مكان الناتج مرة وحدة بحجم الملف تقريباً (يقلل نسخ الذاكرة داخل المحرك).
    try { await step(instance.writeFile('/barhoum-reserve', new TextEncoder().encode(String(file.size + 32 * 1024 * 1024)))); }
    catch (cause) { if (isCancel(cause)) throw cause; }
    const exitCode = await step(instance.exec(args));
    if (exitCode !== 0) throw new Error(`FFmpeg exit ${exitCode}`);
    let rawBytes = await step(instance.readFile(outputName));
    // v27: نقفل المحرك قبل النسخ اللي بعده عشان نفضي ذاكرته كلها (ينفتح من جديد بالمقطع الجاي).
    releaseEngine();
    // v27: نرتّب بداية الملف بس، وبيانات الفيديو ما تنسخ إلا مرة وحدة للملف النهائي.
    // لو شكل الملف غير معتاد، نرجع للطريقة القديمة نفسها.
    const notArranged = 'ما قدرنا نرتب الملف بالشكل المطلوب للرفع. جرّب مقطع آخر من الكاميرا.';
    let bytes;
    const shaped = prepareEngineOutput(rawBytes, { reference: referenceMode });
    if (shaped) {
      if (!shaped.standardContainer) throw new Error(notArranged);
      bytes = shaped.blob;
    } else {
      const prepared = normalizeMp4ForMobileUpload(rawBytes);
      if (!prepared.standardContainer) throw new Error(notArranged);
      const reference = referenceMode ? applyReferenceAacTail(prepared.bytes) : null;
      bytes = new Blob([reference?.bytes || prepared.bytes], { type: 'video/mp4' });
    }
    rawBytes = null;
    await step(verifyFinalFile(bytes, sourceProfile));
    offerResult(bytes, referenceMode ? `فحصنا الملف النهائي: الصورة (${SUPPORTED_VIDEO[sourceProfile.codec]}) والإطارات مثل الأصل. احفظ الملف، ثم ارفعه من المتصفح. وإذا ما اشتغل الصوت في معاينة الجوال، هذا متوقع ويشتغل بعد الرفع.` : `فحصنا الملف النهائي: الصورة (${SUPPORTED_VIDEO[sourceProfile.codec]}) والإطارات مثل الأصل، والصوت جاهز. احفظ الملف، ثم ارفعه من المتصفح.`);
  } catch (cause) {
    if (isCancel(cause)) {
      progress.hidden = true;
      error.textContent = 'تم إلغاء التجهيز. ملفك الأصلي ما تغيّر، وتقدر تبدأ من جديد بزر «جهّز الملف».';
      error.hidden = false;
      prepare.textContent = PREPARE_LABEL; prepare.disabled = !file; setStep(file ? 2 : 1);
      return;
    }
    console.error(cause);
    const reason = String(cause?.message || '');
    // v3: انقطاع الشبكة أو فشل تنزيل الأدوات له رسالة خاصة بدل الرسالة العامة
    if (reason.includes('مهلة') || /fetch|import|network|load failed/i.test(reason)) {
      showError('ما قدرنا ننزّل أدوات التجهيز، أو تأخر تنزيلها. تأكد من اتصال الإنترنت، وافتح الرابط في Safari أو Chrome مباشرة، ثم اضغط «تغيير» واختر الفيديو مرة ثانية.');
    } else if (/^(هذا الملف|هذا الفيديو|صوت هذا|فشل فحص|ما قدرنا|المقطع الأصلي|تعذّر ترميز|محرك التحويل)/.test(reason)) {
      showError(reason);
    } else {
      showError('ما قدرنا نجهّز الملف على هذا الجهاز. تأكد إنك اخترت الفيديو من «الملفات» مو من «الصور»، وسكّر التبويبات الثانية، ثم اضغط «تغيير» واختر الفيديو مرة ثانية.');
    }
  } finally {
    busy = false; cancelRun = null; cancel.hidden = true;
  }
});
