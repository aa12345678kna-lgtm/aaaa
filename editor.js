const $ = selector => document.querySelector(selector);
const input = $('#editor-file');
const drop = $('#editor-drop');
const card = $('#editor-file-card');
const workspace = $('#editor-workspace');
const errorBox = $('#editor-error');
const before = $('#preview-before');
const after = $('#preview-after');
const preview = $('#video-preview');
const download = $('#editor-download');
const progress = $('#export-progress');
const cancelButton = $('#export-cancel');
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
const PRESETS = {
  none: {},
  warm: { brightness: 3, contrast: 7, highlights: -5, shadows: 7, saturation: 7, vibrance: 12, warmth: 12, tint: 0, fade: 0, sharpness: 8 },
  vivid: { brightness: 2, contrast: 12, highlights: -8, shadows: 6, saturation: 16, vibrance: 28, warmth: 0, tint: 0, fade: 0, sharpness: 12 },
  cinema: { brightness: -2, contrast: 14, highlights: -16, shadows: 9, saturation: -8, vibrance: 2, warmth: 5, tint: 1, fade: 7, sharpness: 5 },
};
const DEFAULTS = { brightness: 0, contrast: 0, highlights: 0, shadows: 0, saturation: 0, vibrance: 0, warmth: 0, tint: 0, fade: 0, sharpness: 0 };
const AR = new Intl.NumberFormat('ar');
let file = null, lutFile = null, sourceUrl = '', resultUrl = '', ffmpeg = null, enginePromise = null;
let cancelled = false, exporting = false;
let viewMode = 'wipe', preset = 'none', presetStrength = 100;
let isSyncing = false;

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const fmtTime = seconds => {
  if (!Number.isFinite(seconds)) return '٠:٠٠';
  const mins = Math.floor(seconds / 60), secs = Math.floor(seconds % 60);
  return `${AR.format(mins)}:${AR.format(secs).padStart(2, '٠')}`;
};
const setError = msg => { errorBox.textContent = msg; errorBox.hidden = false; };
const clearError = () => { errorBox.hidden = true; errorBox.textContent = ''; };
function activeValues() {
  const values = {};
  for (const [key, base] of Object.entries(DEFAULTS)) {
    const adjustment = Number($(`[data-control="${key}"]`).value);
    const amount = (PRESETS[preset][key] || 0) * presetStrength / 100;
    values[key] = clamp(Math.round(base + amount + adjustment), key === 'fade' || key === 'sharpness' ? 0 : -100, 100);
  }
  return values;
}
function previewFilter(v) {
  const brightness = clamp(1 + v.brightness / 100 + v.shadows / 500, 0.3, 1.8);
  const contrast = clamp(1 + v.contrast / 100 + v.fade / -180, 0.4, 1.8);
  const saturation = clamp(1 + v.saturation / 100 + v.vibrance / 160, 0, 2.2);
  const sepia = clamp(Math.abs(v.warmth) / 250, 0, 0.35);
  const hue = v.warmth * 0.22 + v.tint * -0.18;
  const opacity = clamp(1 - v.fade / 700, 0.75, 1);
  const grayscale = Math.max(0, -v.saturation) / 100;
  const blur = v.sharpness ? 0 : 0;
  return `brightness(${brightness}) contrast(${contrast}) saturate(${saturation}) sepia(${sepia}) hue-rotate(${hue}deg) opacity(${opacity}) grayscale(${grayscale}) blur(${blur}px)`;
}
function updatePreview() {
  if (after.dataset.exported === 'true' && sourceUrl) {
    const time = before.currentTime || 0;
    after.src = sourceUrl;
    after.dataset.exported = 'false';
    after.onloadedmetadata = () => {
      if (Number.isFinite(time)) after.currentTime = Math.min(time, after.duration || time);
      after.onloadedmetadata = null;
    };
  }
  const vals = activeValues();
  after.style.filter = previewFilter(vals);
  for (const [key, control] of document.querySelectorAll('[data-control]').entries()) {
    const name = control.dataset.control;
    const output = $(`[data-value="${name}"]`);
    if (output) output.textContent = AR.format(vals[name]);
  }
}
function setPreset(name) {
  preset = name;
  document.querySelectorAll('[data-preset]').forEach(button => {
    const active = button.dataset.preset === name;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  updatePreview(); updateExportSummary();
}
function resetControls() {
  document.querySelectorAll('[data-control]').forEach(el => { el.value = el.dataset.default || '0'; });
  $('#preset-strength').value = '100';
  presetStrength = 100;
  $('#preset-strength-value').textContent = '١٠٠٪';
  setPreset('none');
}
function setView(mode) {
  viewMode = mode;
  preview.dataset.view = mode;
  document.querySelectorAll('[data-view]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.view === mode)));
}
function setCompare(value) {
  preview.style.setProperty('--compare-pos', `${value}%`);
}
function syncPlayback(from, to) {
  if (isSyncing || !file) return;
  isSyncing = true;
  if (Math.abs(from.currentTime - to.currentTime) > 0.14) to.currentTime = from.currentTime;
  if (from.paused && !to.paused) to.pause();
  if (!from.paused && to.paused) to.play().catch(() => {});
  isSyncing = false;
}
function useFile(next) {
  if (!next || exporting) return;
  clearError(); download.hidden = true;
  if (!/\.(mp4|mov|m4v)$/i.test(next.name)) return setError('اختر ملف فيديو MP4 أو MOV.');
  if (next.size > 120 * 1024 * 1024) return setError('حجم الملف أكبر من 120 ميجابايت. لأن التصدير يتم بذاكرة الجوال، اختر مقطعًا أقصر لتجنب توقف المتصفح.');
  if (sourceUrl) URL.revokeObjectURL(sourceUrl);
  if (resultUrl) URL.revokeObjectURL(resultUrl);
  file = next; sourceUrl = URL.createObjectURL(next); resultUrl = '';
  before.src = sourceUrl; after.src = sourceUrl;
  after.dataset.exported = 'false';
  $('#trim-start').value = '0'; $('#trim-end').value = '';
  before.load(); after.load();
  $('#editor-file-name').textContent = next.name;
  $('#editor-file-meta').textContent = `${(next.size / 1024 / 1024).toFixed(1)} MB`;
  card.hidden = false; workspace.hidden = false;
  $('#editor-drop').hidden = true;
  resetControls();
}
function waitForMetadata(video) {
  if (video.readyState >= 1 && video.videoWidth && video.videoHeight) return Promise.resolve();
  return new Promise((resolve, reject) => {
    video.addEventListener('loadedmetadata', resolve, { once: true });
    video.addEventListener('error', () => reject(new Error('video metadata unavailable')), { once: true });
  });
}
input.addEventListener('change', () => useFile(input.files?.[0]));
$('#editor-change').addEventListener('click', () => { if (!exporting) input.click(); });
['dragenter','dragover'].forEach(type => drop.addEventListener(type, e => { e.preventDefault(); drop.classList.add('dragging'); }));
['dragleave','drop'].forEach(type => drop.addEventListener(type, e => { e.preventDefault(); drop.classList.remove('dragging'); }));
drop.addEventListener('drop', e => useFile(e.dataTransfer.files?.[0]));
document.querySelectorAll('[data-control]').forEach(control => {
  control.addEventListener('input', updatePreview);
  control.addEventListener('dblclick', () => { control.value = control.dataset.default || '0'; updatePreview(); });
});
document.querySelectorAll('[data-preset]').forEach(button => button.addEventListener('click', () => setPreset(button.dataset.preset)));
$('#lut-file').addEventListener('change', async e => {
  const candidate = e.target.files?.[0];
  if (!candidate) return;
  clearError();
  if (!candidate.name.toLowerCase().endsWith('.cube') || candidate.size > 5 * 1024 * 1024) {
    setError('اختر ملف LUT بامتداد .cube وحجم لا يتجاوز 5 ميجابايت.'); e.target.value = ''; return;
  }
  try {
    const text = await candidate.text();
    const dimension = Number(text.match(/^\s*LUT_3D_SIZE\s+(\d+)/mi)?.[1]);
    if (!Number.isInteger(dimension) || dimension < 2 || dimension > 65) throw new Error('3D LUT size missing');
    const rows = text.split(/\r?\n/).map(line => line.trim()).filter(line => /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?\s+[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?\s+[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(line));
    if (rows.length !== dimension ** 3) throw new Error('3D LUT entries mismatch');
    lutFile = candidate;
    $('#lut-name').textContent = candidate.name; $('#lut-name').hidden = false; $('#lut-remove').hidden = false;
  } catch {
    lutFile = null; e.target.value = '';
    setError('ملف .cube غير مكتمل أو غير مدعوم. اختر ملف 3D LUT سليمًا.');
  }
});
$('#lut-remove').addEventListener('click', () => {
  lutFile = null; $('#lut-file').value = ''; $('#lut-name').textContent = ''; $('#lut-name').hidden = true; $('#lut-remove').hidden = true;
});
$('#preset-strength').addEventListener('input', e => {
  presetStrength = Number(e.target.value);
  $('#preset-strength-value').textContent = `${AR.format(presetStrength)}٪`;
  updatePreview();
});
$('#editor-reset').addEventListener('click', resetControls);
document.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', () => setView(button.dataset.view)));
$('#compare-range').addEventListener('input', e => setCompare(e.target.value));
$('#compare-range').addEventListener('pointerdown', e => {
  const rect = preview.getBoundingClientRect();
  const pct = clamp((rect.right - e.clientX) / rect.width * 100, 0, 100);
  e.currentTarget.value = Math.round(100 - pct);
  setCompare(pct);
});
$('#editor-play').addEventListener('click', async () => {
  if (!file) return;
  if (before.paused) { await before.play().catch(() => {}); await after.play().catch(() => {}); }
  else { before.pause(); after.pause(); }
});
before.addEventListener('timeupdate', () => {
  syncPlayback(before, after);
  if (before.duration) $('#seek-range').value = String(Math.round(before.currentTime / before.duration * 1000));
  $('#preview-current').textContent = fmtTime(before.currentTime);
  $('#preview-duration').textContent = fmtTime(before.duration);
});
before.addEventListener('loadedmetadata', () => {
  if ($('#export-aspect').value === 'source' && before.videoWidth && before.videoHeight) preview.style.aspectRatio = `${before.videoWidth} / ${before.videoHeight}`;
});
after.addEventListener('timeupdate', () => syncPlayback(after, before));
$('#seek-range').addEventListener('input', e => {
  if (!before.duration) return;
  const time = Number(e.target.value) / 1000 * before.duration;
  before.currentTime = time; after.currentTime = time;
});
$('#trim-set-start').addEventListener('click', () => { $('#trim-start').value = before.currentTime.toFixed(1); });
$('#trim-set-end').addEventListener('click', () => { $('#trim-end').value = before.currentTime.toFixed(1); });
$('#export-aspect').addEventListener('change', () => {
  const ratio = Number($('#export-aspect').value);
  preview.style.aspectRatio = Number.isFinite(ratio) ? String(ratio) : '16 / 9';
  preview.classList.toggle('preview-cropped', $('#export-aspect').value !== 'source');
  updateExportSummary();
});
$('#audio-mode').addEventListener('change', () => { $('#music-controls').hidden = $('#audio-mode').value !== 'music'; updateExportSummary(); });
['audio-bitrate','music-start','music-volume','music-fade','music-loop'].forEach(id => $(`#${id}`).addEventListener('change', updateExportSummary));
$('#quality-mode').addEventListener('change', () => {
  const rate = $('#quality-mode').value === 'bitrate';
  $('#crf-control').hidden = rate; $('#bitrate-control').hidden = !rate;
  updateExportSummary();
});
$('#export-crf').addEventListener('input', e => { $('#crf-value').textContent = AR.format(Number(e.target.value)); updateExportSummary(); });
['export-resolution','export-fps','export-codec','export-format','export-speed','export-bitrate'].forEach(id => $(`#${id}`).addEventListener('change', updateExportSummary));
function updateExportSummary() {
  const codec = $('#export-codec').value === 'hevc' ? 'HEVC (H.265)' : 'H.264';
  const res = $('#export-resolution').selectedOptions[0].textContent;
  const fps = $('#export-fps').value === 'source' ? 'معدل المصدر' : `${$('#export-fps').value} FPS`;
  const quality = $('#quality-mode').value === 'crf' ? `جودة ثابتة CRF ${$('#export-crf').value}` : `${$('#export-bitrate').value} Mbps`;
  const aspect = $('#export-aspect').value === 'source' ? 'الإطار الأصلي' : $('#export-aspect').selectedOptions[0].textContent;
  const audio = $('#audio-mode').value === 'mute' ? 'بدون صوت' : $('#audio-mode').value === 'music' ? 'موسيقى بديلة' : `الصوت الأصلي AAC ${$('#audio-bitrate').value}`;
  $('#export-summary').textContent = `${$('#export-format').value.toUpperCase()} · ${codec} · ${res} · ${fps} · ${aspect} · ${quality} · ${audio}`;
}
function ffmpegFilter(v, width, height) {
  const filters = [];
  const brightness = clamp(v.brightness / 100 + v.shadows / 450 + v.fade / 800, -0.5, 0.5);
  const contrast = clamp(1 + v.contrast / 100 - v.fade / 220, 0.4, 2.0);
  const saturation = clamp(1 + v.saturation / 100 + v.vibrance / 220, 0, 2.5);
  const gamma = clamp(1 - v.shadows / 500 + v.highlights / 650, 0.5, 1.7);
  if (brightness || contrast !== 1 || saturation !== 1 || gamma !== 1) {
    filters.push(`eq=brightness=${brightness.toFixed(3)}:contrast=${contrast.toFixed(3)}:saturation=${saturation.toFixed(3)}:gamma=${gamma.toFixed(3)}`);
  }
  const warm = clamp(v.warmth / 100, -0.5, 0.5), tint = clamp(v.tint / 100, -0.5, 0.5);
  const hi = clamp(v.highlights / 100, -0.5, 0.5), sh = clamp(v.shadows / 100, -0.5, 0.5);
  if (warm || tint || hi || sh) {
    const rh = clamp(warm * 0.35 + hi * 0.12, -0.5, 0.5), bh = clamp(-warm * 0.35 + hi * 0.06, -0.5, 0.5);
    const rs = clamp(warm * 0.2 + sh * 0.1, -0.5, 0.5), bs = clamp(-warm * 0.2 + sh * 0.08, -0.5, 0.5);
    const gm = clamp(-tint * 0.22, -0.5, 0.5);
    filters.push(`colorbalance=rs=${rs.toFixed(3)}:bs=${bs.toFixed(3)}:gs=${(tint * 0.15).toFixed(3)}:rm=${(-tint * 0.12).toFixed(3)}:gm=${gm.toFixed(3)}:rh=${rh.toFixed(3)}:bh=${bh.toFixed(3)}`);
  }
  if (v.vibrance) filters.push(`vibrance=intensity=${clamp(v.vibrance / 100 * 1.25, -1.25, 1.25).toFixed(3)}`);
  if (v.sharpness > 0) {
    const amount = clamp(v.sharpness / 100 * 1.2, 0.01, 1.2);
    filters.push(`unsharp=5:5:${amount.toFixed(2)}:5:5:0`);
  }
  if (lutFile) filters.push("lut3d=file='barhoum-user-lut.cube':interp=tetrahedral");
  const aspect = Number($('#export-aspect').value);
  if (Number.isFinite(aspect) && aspect > 0) filters.push(`crop='trunc(min(iw,ih*${aspect})/2)*2':'trunc(min(ih,iw/${aspect})/2)*2'`);
  if (width && height) {
    const maxHeight = Number($('#export-resolution').value);
    if (Number.isFinite(maxHeight)) filters.push(`scale='if(gte(iw,ih),min(iw,${maxHeight}*iw/ih),min(iw,${maxHeight}))':'if(gte(iw,ih),-2,min(ih,${maxHeight}*ih/iw))'`);
  }
  const fps = $('#export-fps').value;
  if (fps !== 'source') filters.push(`fps=${fps}`);
  return filters.length ? filters.join(',') : 'null';
}
async function sha256(buffer) {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,'0')).join('');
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
    } catch (e) { errors.push(`${candidate.label}: ${e.message}`); }
  }
  throw new Error(errors.join(' | ') || 'source unavailable');
}
async function getEngine() {
  if (ffmpeg) return ffmpeg;
  if (enginePromise) return enginePromise;
  enginePromise = (async () => {
    $('#export-title').textContent = 'جاري تنزيل محرك الفيديو…';
    $('#export-detail').textContent = 'أول مرة فقط: ننزّل المحرك من موقع برهوم (حوالي ٣١ ميجابايت)، مع مصدر احتياطي.';
    $('#export-bar').style.width = '8%';
    const { FFmpeg } = await import('./vendor/ffmpeg/index.js');
    const instance = new FFmpeg();
    instance.on('progress', ({ progress: p }) => {
      if (exporting && Number.isFinite(p)) $('#export-bar').style.width = `${Math.round(10 + clamp(p, 0, 1) * 86)}%`;
    });
    const [coreURL, wasmURL] = await Promise.all([
      fetchPinned(`${CORE}ffmpeg-core.js`, 'text/javascript'),
      fetchPinned(`${CORE}ffmpeg-core.wasm`, 'application/wasm'),
    ]);
    await instance.load({ coreURL, wasmURL });
    ffmpeg = instance;
    return instance;
  })().catch(e => { enginePromise = null; throw e; });
  return enginePromise;
}
function writeProgress(heading, message, pct) {
  $('#export-title').textContent = heading;
  $('#export-detail').textContent = message;
  $('#export-bar').style.width = `${pct}%`;
}
cancelButton.addEventListener('click', () => {
  if (!exporting) return;
  cancelled = true;
  if (ffmpeg) { try { ffmpeg.terminate(); } catch {} }
  ffmpeg = null; enginePromise = null;
  writeProgress('أُلغي التصدير', 'لم يتغير ملفك الأصلي. يمكنك المحاولة مرة أخرى.', 0);
  $('#editor-export').disabled = false;
});
$('#editor-export').addEventListener('click', async () => {
  if (!file || exporting) return;
  try { await waitForMetadata(before); } catch { return setError('تعذّر قراءة بيانات الفيديو. جرّب ملفًا آخر بصيغة MP4 أو MOV.'); }
  const trimStart = Number($('#trim-start').value || 0);
  const trimEndValue = $('#trim-end').value.trim();
  const trimEnd = trimEndValue ? Number(trimEndValue) : before.duration;
  if (!Number.isFinite(trimStart) || trimStart < 0 || !Number.isFinite(trimEnd) || trimEnd <= trimStart || (before.duration && trimEnd > before.duration + 0.05)) return setError('تحقق من وقت بداية ونهاية القص، ويجب أن تكون النهاية بعد البداية وضمن مدة الفيديو.');
  if ($('#audio-mode').value === 'music' && !$('#music-file').files?.[0]) return setError('اختر ملف الموسيقى قبل التصدير.');
  exporting = true; cancelled = false;
  clearError(); progress.hidden = false; download.hidden = true;
  $('#editor-export').disabled = true;
  try {
    await waitForMetadata(before);
    writeProgress('جاري تجهيز المحرك…', 'تتم المعالجة على هذا الجهاز فقط.', 4);
    const engine = await getEngine();
    if (cancelled) return;
    writeProgress('جاري قراءة الفيديو…', 'قد يستغرق تحميل الملف بعض الوقت على الجوال.', 10);
    const extension = /\.mov$/i.test(file.name) ? 'mov' : 'mp4';
    const inputName = `barhoum-source-${Date.now()}.${extension}`;
    const musicFile = $('#audio-mode').value === 'music' ? $('#music-file').files[0] : null;
    const musicExtension = musicFile?.name.match(/\.[a-z0-9]{1,8}$/i)?.[0] || '.mp3';
    const musicName = `barhoum-music-${Date.now()}${musicExtension}`;
    const outputFormat = $('#export-format').value;
    const outputName = `barhoum-edited-${Date.now()}.${outputFormat}`;
    await engine.writeFile(inputName, new Uint8Array(await file.arrayBuffer()));
    if (musicFile) await engine.writeFile(musicName, new Uint8Array(await musicFile.arrayBuffer()));
    if (lutFile) await engine.writeFile('barhoum-user-lut.cube', new Uint8Array(await lutFile.arrayBuffer()));
    const vals = activeValues();
    const filters = ffmpegFilter(vals, before.videoWidth, before.videoHeight);
    const duration = trimEnd - trimStart;
    const args = ['-hide_banner', '-ss', trimStart.toFixed(3), '-i', inputName];
    if (musicFile) {
      if ($('#music-loop').checked) args.push('-stream_loop', '-1');
      args.push('-ss', String(Math.max(0, Number($('#music-start').value) || 0)), '-i', musicName);
    }
    args.push('-t', duration.toFixed(3), '-map', '0:v:0', '-vf', filters, '-c:v', $('#export-codec').value === 'hevc' ? 'libx265' : 'libx264');
    const audioMode = $('#audio-mode').value;
    if (audioMode === 'keep') args.push('-map', '0:a?', '-c:a', 'aac', '-b:a', $('#audio-bitrate').value);
    else if (audioMode === 'mute') args.push('-an');
    else {
      const volume = clamp(Number($('#music-volume').value) || 0, 0, 200) / 100;
      const fade = clamp(Number($('#music-fade').value) || 0, 0, Math.min(10, duration / 2));
      const audioFilters = [`volume=${volume.toFixed(2)}`];
      if (fade > 0) audioFilters.push(`afade=t=in:st=0:d=${fade.toFixed(2)}`, `afade=t=out:st=${Math.max(0, duration - fade).toFixed(2)}:d=${fade.toFixed(2)}`);
      audioFilters.push(`apad=pad_dur=${duration.toFixed(3)}`, `atrim=0:${duration.toFixed(3)}`);
      args.push('-map', '1:a:0', '-af', audioFilters.join(','), '-c:a', 'aac', '-b:a', $('#audio-bitrate').value);
    }
    if ($('#quality-mode').value === 'crf') args.push('-crf', $('#export-crf').value);
    else args.push('-b:v', `${$('#export-bitrate').value}M`, '-maxrate', `${$('#export-bitrate').value}M`, '-bufsize', `${Number($('#export-bitrate').value) * 2}M`);
    const speed = $('#export-speed').value;
    args.push('-preset', speed, '-pix_fmt', 'yuv420p');
    if (outputFormat === 'mp4') args.push('-movflags', '+faststart');
    args.push('-f', outputFormat === 'mkv' ? 'matroska' : 'mp4', outputName);
    writeProgress('جاري تصدير الفيديو…', 'خل الصفحة مفتوحة حتى ينتهي الترميز.', 12);
    const exitCode = await engine.exec(args);
    if (cancelled) return;
    if (exitCode !== 0) throw new Error(`encoder exited with code ${exitCode}`);
    writeProgress('جاري إعداد التنزيل…', 'نجهّز الملف المعدّل على جهازك.', 96);
    const data = await engine.readFile(outputName);
    if (!data?.length) throw new Error('empty output file');
    if (resultUrl) URL.revokeObjectURL(resultUrl);
    resultUrl = URL.createObjectURL(new Blob([data], { type: outputFormat === 'mkv' ? 'video/x-matroska' : 'video/mp4' }));
    download.href = resultUrl;
    download.download = file.name.replace(/\.(mov|mp4|m4v)$/i, '') + `-barhoum.${outputFormat}`;
    download.hidden = false;
    writeProgress('اكتمل التصدير', `حجم الملف الجديد ${(data.length / 1024 / 1024).toFixed(1)} MB.`, 100);
    try { await engine.deleteFile(inputName); await engine.deleteFile(outputName); if (musicFile) await engine.deleteFile(musicName); if (lutFile) await engine.deleteFile('barhoum-user-lut.cube'); } catch {}
    const exportedUrl = resultUrl;
    after.pause(); after.src = exportedUrl; after.load();
    after.dataset.exported = 'true'; after.style.filter = 'none';
    setView('after');
  } catch (e) {
    if (cancelled) return;
    console.error(e);
    let message = 'ما قدرنا نصدّر الفيديو على هذا الجهاز. جرّب مقطعًا أقصر، أو اختر H.264 وجودة ثابتة، وأغلق التطبيقات الأخرى.';
    if (/integrity|HTTP|source unavailable|fetch/i.test(e.message || '')) message = 'تعذّر تنزيل محرك الفيديو من موقع برهوم أو المصدر الاحتياطي. حدّث الصفحة وتأكد من اتصال الإنترنت ثم أعد المحاولة.';
    setError(message);
    writeProgress('تعذّر التصدير', message, 0);
  } finally {
    exporting = false;
    $('#editor-export').disabled = false;
  }
});
window.addEventListener('beforeunload', () => {
  if (sourceUrl) URL.revokeObjectURL(sourceUrl);
  if (resultUrl) URL.revokeObjectURL(resultUrl);
});
updateExportSummary();
