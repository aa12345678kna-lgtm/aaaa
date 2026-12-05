const $ = selector => document.querySelector(selector);
const fileInput = $('#bitrate-file');
const drop = $('#bitrate-drop');
const fileCard = $('#bitrate-file-card');
const sourceVideo = $('#source-video');
const errorBox = $('#bitrate-error');
const rateSelect = $('#bitrate-value');
const estimate = $('#bitrate-estimate');
const exportButton = $('#bitrate-export');
const download = $('#bitrate-download');
const progressPanel = $('#bitrate-progress');
const cancelButton = $('#bitrate-cancel');
const BASES = ['https://cdn.jsdelivr.net/npm/', 'https://unpkg.com/'];
const CORE = '@ffmpeg/core@0.12.10/dist/esm/';
const LOCAL_CORE = {
  [`${CORE}ffmpeg-core.js`]: new URL('./vendor/ffmpeg/core/ffmpeg-core.js', import.meta.url),
  [`${CORE}ffmpeg-core.wasm`]: new URL('./vendor/ffmpeg/core/ffmpeg-core.wasm', import.meta.url),
};
const PINNED = {
  [`${CORE}ffmpeg-core.js`]: '67a48f11645f85439f3fde4f2119042c16b374b910206b7a7a24f342e28dcae3',
  [`${CORE}ffmpeg-core.wasm`]: '9f57947a5bd530d8f00c5b3f2cb2a3492faa7e5d823315342d6a8656d0a6b7b7',
};
const AR = new Intl.NumberFormat('ar');
let selectedFile = null;
let sourceUrl = '';
let resultUrl = '';
let ffmpeg = null;
let enginePromise = null;
let exporting = false;
let cancelled = false;
let selectionVersion = 0;

const formatTime = seconds => {
  if (!Number.isFinite(seconds)) return '—';
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  return hours ? `${AR.format(hours)}:${AR.format(minutes).padStart(2, '٠')}:${AR.format(secs).padStart(2, '٠')}` : `${AR.format(minutes)}:${AR.format(secs).padStart(2, '٠')}`;
};
const setError = message => { errorBox.textContent = message; errorBox.hidden = false; };
const clearError = () => { errorBox.textContent = ''; errorBox.hidden = true; };
function setProgress(title, detail, percent) {
  $('#bitrate-progress-title').textContent = title;
  $('#bitrate-progress-detail').textContent = detail;
  $('#bitrate-progress-bar').style.width = `${percent}%`;
}
function updateEstimate() {
  const rate = Number(rateSelect.value);
  if (!selectedFile || !Number.isFinite(sourceVideo.duration)) {
    estimate.textContent = 'اختر فيديو لعرض تقدير تقريبي لحجم الناتج.';
    return;
  }
  const seconds = sourceVideo.duration;
  const estimateMB = ((rate + 0.128) * seconds / 8).toFixed(1);
  estimate.textContent = `لو استُخدم كامل المعدل قد يصل الحجم إلى نحو ${AR.format(Number(estimateMB))} MB لمقطع مدته ${formatTime(seconds)}؛ وقد يكون أصغر بوضوح حسب الفيديو.`;
}
function releaseUrl(url) { if (url) URL.revokeObjectURL(url); }
function waitForVideoMetadata(url) {
  return new Promise((resolve, reject) => {
    const onLoaded = () => { cleanup(); resolve(); };
    const onError = () => { cleanup(); reject(new Error('تعذّرت قراءة بيانات الفيديو.')); };
    const cleanup = () => {
      sourceVideo.removeEventListener('loadedmetadata', onLoaded);
      sourceVideo.removeEventListener('error', onError);
    };
    sourceVideo.addEventListener('loadedmetadata', onLoaded, { once: true });
    sourceVideo.addEventListener('error', onError, { once: true });
    sourceVideo.src = url;
    sourceVideo.load();
  });
}
async function chooseFile(file) {
  if (!file || exporting) return;
  clearError();
  download.hidden = true;
  if (!/\.(mp4|mov|m4v)$/i.test(file.name)) return setError('اختر فيديو بصيغة MP4 أو MOV.');
  if (file.size > 120 * 1024 * 1024) return setError('حجم الملف أكبر من 120 ميجابايت؛ هذا الحد لتقليل احتمال امتلاء ذاكرة المتصفح على الجوال.');
  const version = ++selectionVersion;
  releaseUrl(sourceUrl); releaseUrl(resultUrl);
  resultUrl = '';
  selectedFile = null;
  sourceUrl = URL.createObjectURL(file);
  try {
    await waitForVideoMetadata(sourceUrl);
    if (version !== selectionVersion) return;
    if (!sourceVideo.videoWidth || !sourceVideo.videoHeight || !Number.isFinite(sourceVideo.duration)) throw new Error('تعذّرت قراءة مدة الفيديو أو أبعاده.');
    selectedFile = file;
    $('#bitrate-file-name').textContent = file.name;
    $('#bitrate-file-meta').textContent = `${AR.format(sourceVideo.videoWidth)}×${AR.format(sourceVideo.videoHeight)} · ${formatTime(sourceVideo.duration)} · ${(file.size / 1024 / 1024).toFixed(1)} MB`;
    fileCard.hidden = false;
    drop.hidden = true;
    exportButton.disabled = false;
    updateEstimate();
  } catch (error) {
    if (version !== selectionVersion) return;
    releaseUrl(sourceUrl); sourceUrl = '';
    selectedFile = null;
    fileCard.hidden = true; drop.hidden = false; exportButton.disabled = true;
    setError(error.message || 'تعذّر فتح هذا الفيديو. جرّب MP4 أو MOV.');
  }
}
fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  fileInput.value = '';
  chooseFile(file);
});
$('#bitrate-change').addEventListener('click', () => { if (!exporting) fileInput.click(); });
['dragenter', 'dragover'].forEach(type => drop.addEventListener(type, event => { event.preventDefault(); drop.classList.add('dragging'); }));
['dragleave', 'drop'].forEach(type => drop.addEventListener(type, event => { event.preventDefault(); drop.classList.remove('dragging'); }));
drop.addEventListener('drop', event => chooseFile(event.dataTransfer.files?.[0]));
rateSelect.addEventListener('change', updateEstimate);

async function sha256(buffer) {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
async function fetchPinned(path, type) {
  const candidates = [
    { url: LOCAL_CORE[path], label: 'موقع برهوم' },
    ...BASES.map(base => ({ url: base + path, label: base })),
  ].filter(candidate => candidate.url);
  const errors = [];
  for (const candidate of candidates) {
    try {
      const response = await fetch(candidate.url, { cache: 'force-cache' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const bytes = await response.arrayBuffer();
      if (await sha256(bytes) !== PINNED[path]) throw new Error('integrity check failed');
      return URL.createObjectURL(new Blob([bytes], { type }));
    } catch (error) { errors.push(`${candidate.label}: ${error.message}`); }
  }
  throw new Error(errors.join(' | ') || 'source unavailable');
}
async function getEngine() {
  if (ffmpeg) return ffmpeg;
  if (enginePromise) return enginePromise;
  enginePromise = (async () => {
    setProgress('جاري تنزيل محرك الفيديو…', 'يُحمّل من موقع برهوم أولًا، مع مصدر احتياطي عند الحاجة.', 5);
    const { FFmpeg } = await import('./vendor/ffmpeg/index.js');
    const instance = new FFmpeg();
    instance.on('progress', ({ progress }) => {
      if (exporting && Number.isFinite(progress)) setProgress('جاري تغيير معدل البت…', 'خلّ الصفحة مفتوحة حتى يكتمل إنشاء النسخة.', Math.round(10 + Math.max(0, Math.min(1, progress)) * 82));
    });
    const [coreURL, wasmURL] = await Promise.all([
      fetchPinned(`${CORE}ffmpeg-core.js`, 'text/javascript'),
      fetchPinned(`${CORE}ffmpeg-core.wasm`, 'application/wasm'),
    ]);
    await instance.load({ coreURL, wasmURL });
    ffmpeg = instance;
    return instance;
  })().catch(error => { enginePromise = null; throw error; });
  return enginePromise;
}
cancelButton.addEventListener('click', () => {
  if (!exporting) return;
  cancelled = true;
  if (ffmpeg) { try { ffmpeg.terminate(); } catch {} }
  ffmpeg = null; enginePromise = null;
  setProgress('أُلغي التصدير', 'بقي الفيديو الأصلي كما هو. يمكنك المحاولة مرة أخرى.', 0);
  exportButton.disabled = false;
});
exportButton.addEventListener('click', async () => {
  if (!selectedFile || exporting) return;
  exporting = true; cancelled = false;
  clearError();
  progressPanel.hidden = false;
  download.hidden = true;
  exportButton.disabled = true;
  cancelButton.disabled = false;
  const rate = Number(rateSelect.value);
  const sourceExtension = selectedFile.name.match(/\.(mp4|mov|m4v)$/i)?.[1]?.toLowerCase() || 'mp4';
  const outputExtension = sourceExtension === 'mov' ? 'mov' : 'mp4';
  const stem = selectedFile.name.replace(/\.(mp4|mov|m4v)$/i, '');
  const outputName = `barhoum-bitrate-${Date.now()}.${outputExtension}`;
  const inputName = `barhoum-input-${Date.now()}.${sourceExtension}`;
  let engine = null;
  try {
    setProgress('جاري تجهيز المعالجة…', 'لن نقص المقطع أو نغيّر مقاسه.', 3);
    engine = await getEngine();
    if (cancelled) return;
    setProgress('جاري قراءة الفيديو…', 'الفيديو يبقى على جهازك.', 9);
    await engine.writeFile(inputName, new Uint8Array(await selectedFile.arrayBuffer()));
    if (cancelled) return;
    const args = [
      '-hide_banner', '-y', '-i', inputName,
      '-map', '0:v:0', '-map', '0:a?', '-map_metadata', '0',
      '-c:v', 'libx264', '-b:v', `${rate}M`, '-maxrate', `${rate}M`, '-bufsize', `${rate * 2}M`,
      '-preset', 'veryfast', '-c:a', 'copy', '-vsync', 'vfr',
    ];
    if (outputExtension === 'mp4') args.push('-movflags', '+faststart');
    args.push('-f', outputExtension === 'mov' ? 'mov' : 'mp4', outputName);
    setProgress('جاري تغيير معدل البت…', `الهدف ${AR.format(rate)} Mbps. المدة والأبعاد تبقى مثل المصدر.`, 10);
    const exitCode = await engine.exec(args);
    if (cancelled) return;
    if (exitCode !== 0) throw new Error(`تعذّر الترميز (رمز ${exitCode}). قد يكون ترميز صوت الملف غير متوافق مع حاوية الناتج.`);
    setProgress('جاري تجهيز التنزيل…', 'نجهّز النسخة الجديدة على جهازك.', 95);
    const data = await engine.readFile(outputName);
    if (!data?.length) throw new Error('ملف الناتج فارغ.');
    releaseUrl(resultUrl);
    resultUrl = URL.createObjectURL(new Blob([data], { type: outputExtension === 'mov' ? 'video/quicktime' : 'video/mp4' }));
    download.href = resultUrl;
    download.download = `${stem}-bitrate-${rate}Mbps.${outputExtension}`;
    download.hidden = false;
    setProgress('اكتمل التصدير', `الملف ${data.length / 1024 / 1024 < 10 ? (data.length / 1024 / 1024).toFixed(1) : (data.length / 1024 / 1024).toFixed(0)} MB · ${AR.format(rate)} Mbps.`, 100);
    try { await engine.deleteFile(inputName); await engine.deleteFile(outputName); } catch {}
  } catch (error) {
    if (cancelled) return;
    console.error(error);
    const message = /integrity|HTTP|source unavailable|fetch/i.test(error.message || '')
      ? 'تعذّر تنزيل محرك الفيديو. حدّث الصفحة وتحقق من الإنترنت ثم أعد المحاولة.'
      : (error.message || 'ما قدرنا نجهّز النسخة على هذا الجهاز. جرّب ملفًا أصغر أو أغلق التطبيقات الأخرى.');
    setError(message);
    setProgress('تعذّر إنشاء النسخة', message, 0);
  } finally {
    exporting = false;
    exportButton.disabled = !selectedFile;
    cancelButton.disabled = true;
    if (engine && !cancelled) { try { await engine.deleteFile(inputName); await engine.deleteFile(outputName); } catch {} }
  }
});
window.addEventListener('beforeunload', () => { releaseUrl(sourceUrl); releaseUrl(resultUrl); });
