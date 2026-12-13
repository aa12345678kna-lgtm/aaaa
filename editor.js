import {
  FRAME_PRESETS, MAX_CLIPS, MAX_TOTAL_BYTES, MAX_PROJECT_SECONDS,
  buildAudioProbeArgs, buildConcatArgs, buildConcatList, buildMusicMixArgs,
  buildSegmentArgs, validateProject,
} from './editor-core.mjs?build=1';

const $ = id => document.getElementById(id);
const clipInput = $('clip-input');
const musicInput = $('music-input');
const clipList = $('clip-list');
const exportButton = $('export-button');
const cancelButton = $('cancel-button');
const resetButton = $('reset-button');
const errorBox = $('editor-error');
const progressPanel = $('editor-progress');
const progressTitle = $('progress-title');
const progressDetail = $('progress-detail');
const progressFill = $('progress-fill');
const progressBar = progressPanel.querySelector('[role="progressbar"]');
const sourcePreview = $('source-preview');
const resultPanel = $('result-panel');
const resultPreview = $('result-preview');
const downloadLink = $('download-link');
const MAX_MUSIC_BYTES = 80 * 1024 * 1024;
const state = { clips: [], music: null, selectedId: null, resultUrl: null, busy: false, cancelled: false, engine: null };
let phaseStart = 0, phaseEnd = 0;
const arabic = value => Number(value).toLocaleString('ar-IQ');
const formatBytes = value => `${(value / (1024 * 1024)).toFixed(1)} ميغابايت`;
const formatTime = value => {
  const seconds = Math.max(0, Math.floor(Number(value) || 0));
  return `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`;
};
const escapeHtml = value => String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const setError = message => { errorBox.textContent = message; errorBox.hidden = !message; };
const setProgress = (title, detail, percent) => {
  progressTitle.textContent = title;
  progressDetail.textContent = detail;
  const value = Math.max(0, Math.min(100, Math.round(percent)));
  progressFill.style.width = `${value}%`;
  progressBar.setAttribute('aria-valuenow', String(value));
};

function loadMetadata(file, url) {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.onloadedmetadata = () => {
      const duration = Number(video.duration);
      const width = Number(video.videoWidth), height = Number(video.videoHeight);
      video.removeAttribute('src'); video.load();
      if (!Number.isFinite(duration) || duration <= 0 || width <= 0 || height <= 0) reject(new Error('تعذر قراءة مدة الفيديو أو أبعاده.'));
      else resolve({ duration, width, height });
    };
    video.onerror = () => reject(new Error('هذا الفيديو ما ينفتح في معاينة المتصفح. جرّب MP4 أو MOV آخر.'));
    video.src = url;
  });
}

function currentValidation() { return validateProject(state.clips); }
function updateSummary() {
  $('clip-count').textContent = `${arabic(state.clips.length)} / ${arabic(MAX_CLIPS)}`;
  $('empty-clips').hidden = state.clips.length > 0;
  $('clip-drop').classList.toggle('has-clips', state.clips.length > 0);
  resetButton.hidden = state.clips.length === 0 && !state.music;
  const result = currentValidation();
  exportButton.disabled = state.busy || !result.ok;
  if (state.clips.length >= 1 && !result.ok && !state.busy) setError(result.reason);
  else if (!state.busy) setError('');
}

function renderClips() {
  clipList.replaceChildren();
  state.clips.forEach((clip, index) => {
    const row = document.createElement('article');
    row.className = `clip-row${clip.id === state.selectedId ? ' active' : ''}`;
    row.dataset.id = clip.id;
    row.innerHTML = `
      <div class="clip-row-head">
        <span class="clip-index">${arabic(index + 1)}</span>
        <div class="clip-title"><b>${escapeHtml(clip.file.name)}</b><small>${formatTime(clip.duration)} · ${formatBytes(clip.file.size)}</small></div>
        <div class="clip-buttons">
          <button type="button" data-action="preview" aria-label="معاينة المقطع ${arabic(index + 1)}">معاينة</button>
          <button type="button" data-action="up" aria-label="تقديم المقطع" ${index === 0 || state.busy ? 'disabled' : ''}>↑</button>
          <button type="button" data-action="down" aria-label="تأخير المقطع" ${index === state.clips.length - 1 || state.busy ? 'disabled' : ''}>↓</button>
          <button type="button" data-action="remove" aria-label="إزالة المقطع" ${state.busy ? 'disabled' : ''}>إزالة</button>
        </div>
      </div>
      <div class="clip-trim">
        <label>ابدأ من (ثانية)<input type="number" inputmode="decimal" min="0" max="${clip.duration.toFixed(2)}" step="0.1" value="${clip.start.toFixed(2)}" data-field="start" ${state.busy ? 'disabled' : ''}></label>
        <label>انتهِ عند (ثانية)<input type="number" inputmode="decimal" min="0" max="${clip.duration.toFixed(2)}" step="0.1" value="${clip.end.toFixed(2)}" data-field="end" ${state.busy ? 'disabled' : ''}></label>
      </div>`;
    clipList.append(row);
  });
  updateSummary();
}

async function addClips(files) {
  setError('');
  const selected = Array.from(files).filter(file => /\.(mp4|mov|m4v)$/i.test(file.name) || /^video\/(mp4|quicktime)$/i.test(file.type));
  if (!selected.length) { setError('اختَر فيديو MP4 أو MOV.'); return; }
  let added = 0;
  for (const file of selected) {
    if (state.clips.length >= MAX_CLIPS) { setError(`تقدر تضيف ${MAX_CLIPS} مقاطع كحد أقصى.`); break; }
    const currentBytes = state.clips.reduce((sum, clip) => sum + clip.file.size, 0);
    if (currentBytes + file.size > MAX_TOTAL_BYTES) { setError('مجموع الملفات أكبر من ٢٥٠ ميغابايت. أزل مقطعًا أو استخدم ملفات أصغر.'); break; }
    const url = URL.createObjectURL(file);
    try {
      const metadata = await loadMetadata(file, url);
      const clip = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, file, url, duration: metadata.duration, width: metadata.width, height: metadata.height, start: 0, end: metadata.duration };
      state.clips.push(clip);
      if (!state.selectedId) state.selectedId = clip.id;
      added += 1;
    } catch (cause) {
      URL.revokeObjectURL(url);
      setError(cause.message || 'تعذر قراءة أحد المقاطع.');
    }
  }
  clipInput.value = '';
  renderClips();
  if (added) setError('');
  const active = state.clips.find(clip => clip.id === state.selectedId);
  if (active) showPreview(active);
}

function showPreview(clip) {
  if (!clip) return;
  state.selectedId = clip.id;
  sourcePreview.src = clip.url;
  sourcePreview.hidden = false;
  $('preview-empty').hidden = true;
  $('preview-name').textContent = clip.file.name;
  $('preview-name').hidden = false;
  sourcePreview.onloadedmetadata = () => {
    sourcePreview.currentTime = Math.min(clip.start, Math.max(0, clip.duration - 0.1));
    sourcePreview.pause();
  };
  renderClips();
}

clipInput.addEventListener('change', () => addClips(clipInput.files));
$('clip-drop').addEventListener('dragover', event => { event.preventDefault(); $('clip-drop').classList.add('dragging'); });
$('clip-drop').addEventListener('dragleave', () => $('clip-drop').classList.remove('dragging'));
$('clip-drop').addEventListener('drop', event => { event.preventDefault(); $('clip-drop').classList.remove('dragging'); addClips(event.dataTransfer.files); });
clipList.addEventListener('change', event => {
  const field = event.target.dataset.field;
  if (!field) return;
  const clip = state.clips.find(item => item.id === event.target.closest('.clip-row')?.dataset.id);
  if (!clip) return;
  const value = Number(event.target.value);
  if (!Number.isFinite(value)) { setError('اكتب رقمًا صحيحًا لوقت القص.'); return; }
  clip[field] = Math.max(0, Math.min(clip.duration, value));
  if (clip.end - clip.start < 0.2) setError('لازم يبقى من المقطع ٠٫٢ ثانية على الأقل.');
  else setError('');
  event.target.value = clip[field].toFixed(2);
  updateSummary();
});
clipList.addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (!button || state.busy) return;
  const row = button.closest('.clip-row');
  const index = state.clips.findIndex(item => item.id === row?.dataset.id);
  if (index < 0) return;
  const action = button.dataset.action;
  if (action === 'preview') { showPreview(state.clips[index]); return; }
  if (action === 'up' && index > 0) [state.clips[index - 1], state.clips[index]] = [state.clips[index], state.clips[index - 1]];
  if (action === 'down' && index < state.clips.length - 1) [state.clips[index + 1], state.clips[index]] = [state.clips[index], state.clips[index + 1]];
  if (action === 'remove') {
    const [removed] = state.clips.splice(index, 1);
    URL.revokeObjectURL(removed.url);
    if (state.selectedId === removed.id) state.selectedId = state.clips[0]?.id || null;
  }
  renderClips();
  const active = state.clips.find(clip => clip.id === state.selectedId);
  if (active) showPreview(active);
  else { sourcePreview.removeAttribute('src'); sourcePreview.load(); sourcePreview.hidden = true; $('preview-empty').hidden = false; $('preview-name').hidden = true; }
});

musicInput.addEventListener('change', () => {
  const file = musicInput.files?.[0];
  musicInput.value = '';
  if (!file) return;
  if (file.size > MAX_MUSIC_BYTES) { setError('ملف الموسيقى لازم يكون أصغر من ٨٠ ميغابايت.'); return; }
  if (!file.type.startsWith('audio/') && !/\.(mp3|m4a|aac|wav|ogg|flac)$/i.test(file.name)) { setError('اختَر ملفًا صوتيًا مثل MP3 أو M4A أو WAV.'); return; }
  state.music = file;
  $('music-name').textContent = `${file.name} · ${formatBytes(file.size)}`;
  $('music-card').hidden = false;
  setError(''); updateSummary();
});
$('clear-music').addEventListener('click', () => { state.music = null; $('music-card').hidden = true; $('music-name').textContent = ''; updateSummary(); });
$('music-volume').addEventListener('input', event => { $('music-volume-value').textContent = `${arabic(event.target.value)}٪`; });

function setBusy(value) {
  state.busy = value;
  clipInput.disabled = value; musicInput.disabled = value;
  cancelButton.hidden = !value;
  cancelButton.disabled = false;
  $('aspect-select').disabled = value; $('fit-select').disabled = value;
  $('mix-original').disabled = value; $('music-volume').disabled = value; $('clear-music').disabled = value;
  $('clip-drop').classList.toggle('is-disabled', value);
  exportButton.disabled = value || !currentValidation().ok;
  renderClips();
}

async function createEngine() {
  progressPanel.hidden = false;
  setProgress('جاري تحميل محرك المونتاج…', 'أول مرة فقط: تحميل محرك الفيديو (حوالي ٣١ ميغابايت). ملفاتك ما تنرفع.', 2);
  const { FFmpeg } = await import('./vendor/ffmpeg/index.js');
  const engine = new FFmpeg();
  state.engine = engine;
  const coreDir = new URL('./vendor/ffmpeg/core/', import.meta.url);
  const coreURL = new URL('ffmpeg-core.js', coreDir).href;
  const runtimeResponse = await fetch('../editor-runtime.json', { cache: 'no-store' });
  if (!runtimeResponse.ok) throw new Error('تعذر تحميل إعداد محرك المونتاج.');
  const runtimeConfig = await runtimeResponse.json();
  const wasmURL = /^https?:\/\//i.test(runtimeConfig.wasmURL) ? runtimeConfig.wasmURL : new URL(runtimeConfig.wasmURL, document.baseURI).href;
  engine.on('progress', ({ progress }) => {
    if (!state.busy || !Number.isFinite(progress)) return;
    setProgress(progressTitle.textContent, progressDetail.textContent, phaseStart + (phaseEnd - phaseStart) * progress);
  });
  await engine.load({ coreURL, wasmURL });
  if (state.cancelled) throw new Error('BARHOUM_CANCELLED');
  return engine;
}

async function runCommand(engine, args, message) {
  if (state.cancelled) throw new Error('BARHOUM_CANCELLED');
  const code = await engine.exec(args);
  if (state.cancelled) throw new Error('BARHOUM_CANCELLED');
  if (code !== 0) throw new Error(message);
}

async function hasAudioTrack(engine, inputName) {
  try { return await engine.exec(buildAudioProbeArgs(inputName)) === 0; }
  catch { return false; }
}

function ext(file, fallback) { return file.name.match(/\.[a-z0-9]{2,5}$/i)?.[0]?.toLowerCase() || fallback; }

async function mountInputs(engine, mountPoint) {
  await engine.createDir(mountPoint);
  const blobs = state.clips.map((clip, index) => ({ name: `clip-${index}${ext(clip.file, '.mp4')}`, data: clip.file }));
  if (state.music) blobs.push({ name: `music${ext(state.music, '.mp3')}`, data: state.music });
  const names = blobs.map(blob => blob.name);
  try {
    await engine.mount('WORKERFS', { blobs }, mountPoint);
    return { names, mounted: true };
  } catch (cause) {
    console.warn('WORKERFS mount failed; falling back to browser memory copy.', cause);
    for (let i = 0; i < blobs.length; i += 1) {
      await engine.writeFile(`${mountPoint}/${blobs[i].name}`, new Uint8Array(await blobs[i].data.arrayBuffer()));
    }
    return { names, mounted: false };
  }
}

async function exportMontage() {
  const validation = currentValidation();
  if (!validation.ok) { setError(validation.reason); return; }
  if (validation.totalDuration > MAX_PROJECT_SECONDS) { setError('مدة المونتاج بعد القص لازم تكون ٣ دقائق أو أقل.'); return; }
  state.cancelled = false;
  setBusy(true);
  setError('');
  resultPanel.hidden = true;
  progressPanel.hidden = false;
  phaseStart = 1; phaseEnd = 8;
  setProgress('جاري بدء التصدير…', 'خلي الصفحة مفتوحة إلى أن يكتمل المونتاج.', 1);
  let engine, mounted = false, mountPoint = `/barhoum-editor-${Date.now()}`;
  try {
    engine = await createEngine();
    const mountedInputs = await mountInputs(engine, mountPoint);
    mounted = mountedInputs.mounted;
    const inputNames = mountedInputs.names;
    const clipPaths = inputNames.slice(0, state.clips.length).map(name => `${mountPoint}/${name}`);
    const musicName = state.music ? `${mountPoint}/${inputNames[inputNames.length - 1]}` : null;
    const dimensions = FRAME_PRESETS[$('aspect-select').value] || FRAME_PRESETS.portrait;
    const fit = $('fit-select').value;
    const segmentNames = [];

    for (let index = 0; index < state.clips.length; index += 1) {
      if (state.cancelled) throw new Error('BARHOUM_CANCELLED');
      const clip = state.clips[index];
      const inputName = clipPaths[index];
      const outputName = `${mountPoint}/segment-${index}.mp4`;
      phaseStart = 8 + (index / state.clips.length) * 61;
      phaseEnd = 8 + ((index + 1) / state.clips.length) * 61;
      setProgress(`جاري معالجة المقطع ${arabic(index + 1)} من ${arabic(state.clips.length)}…`, `نقصّ المقطع ونوحّد مقاسه إلى ${dimensions.width}×${dimensions.height} و30 إطارًا.`, phaseStart);
      const hasAudio = await hasAudioTrack(engine, inputName);
      const args = buildSegmentArgs({ inputName, outputName, start: clip.start, duration: clip.end - clip.start, ...dimensions, fit, hasAudio });
      await runCommand(engine, args, 'تعذر معالجة أحد المقاطع. جرّب ملفًا أصغر أو صيغة MP4/MOV أخرى.');
      segmentNames.push(outputName);
    }

    let joinedName = segmentNames[0];
    if (segmentNames.length > 1) {
      const listName = `${mountPoint}/segments.txt`;
      joinedName = `${mountPoint}/joined.mp4`;
      await engine.writeFile(listName, new TextEncoder().encode(buildConcatList(segmentNames)));
      phaseStart = 70; phaseEnd = 82;
      setProgress('جاري ربط المقاطع…', 'نوحّد الصوت والتوقيت في ملف واحد.', phaseStart);
      await runCommand(engine, buildConcatArgs(listName, joinedName), 'ما قدرنا نربط المقاطع. جرّب تقصيرها أو استخدام فيديوهات من المصدر نفسه.');
    } else {
      setProgress('تم تجهيز المقطع', 'نجهّز ملف MP4 للتنزيل.', 82);
    }

    let outputName = joinedName;
    if (state.music && musicName) {
      outputName = `${mountPoint}/barhoum-montage.mp4`;
      phaseStart = 82; phaseEnd = 96;
      setProgress('جاري مزج الموسيقى…', 'نضيف المسار الصوتي ونجهّز الملف النهائي.', phaseStart);
      const mixOriginal = $('mix-original').checked;
      const musicVolume = Number($('music-volume').value) / 100;
      const args = buildMusicMixArgs({ videoName: joinedName, musicName, outputName, duration: validation.totalDuration, musicVolume, originalVolume: 0.8, mixOriginal });
      await runCommand(engine, args, 'تعذر مزج الموسيقى. جرّب ملفًا صوتيًا آخر مثل MP3 أو M4A.');
    }

    phaseStart = 96; phaseEnd = 100;
    setProgress('جاري حفظ النتيجة…', 'اكتمل المونتاج، نجهّز رابط التنزيل.', 98);
    const bytes = await engine.readFile(outputName);
    if (!(bytes instanceof Uint8Array) || bytes.length < 1024 || new TextDecoder().decode(bytes.subarray(4, 8)) !== 'ftyp') throw new Error('الملف الناتج مو MP4 صالح. حاول مرة ثانية بمقاطع أقصر.');
    if (state.resultUrl) URL.revokeObjectURL(state.resultUrl);
    state.resultUrl = URL.createObjectURL(new Blob([bytes], { type: 'video/mp4' }));
    resultPreview.src = state.resultUrl;
    downloadLink.href = state.resultUrl;
    resultPanel.hidden = false;
    setProgress('اكتمل التصدير', 'فيديوك جاهز للتنزيل.', 100);
    setError('');
  } catch (cause) {
    if (state.cancelled || cause?.message === 'BARHOUM_CANCELLED' || /terminated/i.test(String(cause?.message))) {
      setProgress('تم إلغاء التصدير', 'ملفاتك الأصلية لم تتغير، وتقدر تبدأ من جديد.', 0);
    } else {
      console.error(cause);
      setError(cause?.message || 'صار خطأ أثناء التصدير. جرّب مقاطع أقصر.');
    }
  } finally {
    if (engine && !state.cancelled && mounted) {
      try { await engine.unmount(mountPoint); } catch {}
    }
    if (engine) { try { engine.terminate(); } catch {} }
    state.engine = null;
    state.cancelled = false;
    setBusy(false);
    if (!errorBox.hidden) progressPanel.hidden = true;
  }
}

exportButton.addEventListener('click', exportMontage);
cancelButton.addEventListener('click', () => {
  state.cancelled = true;
  cancelButton.disabled = true;
  if (state.engine) { try { state.engine.terminate(); } catch {} }
  state.engine = null;
});
resetButton.addEventListener('click', () => {
  if (state.busy) return;
  state.clips.forEach(clip => URL.revokeObjectURL(clip.url));
  state.clips = []; state.music = null; state.selectedId = null;
  $('music-card').hidden = true; $('music-name').textContent = '';
  if (state.resultUrl) { URL.revokeObjectURL(state.resultUrl); state.resultUrl = null; }
  resultPanel.hidden = true; progressPanel.hidden = true; setError('');
  sourcePreview.removeAttribute('src'); sourcePreview.load(); sourcePreview.hidden = true;
  $('preview-empty').hidden = false; $('preview-name').hidden = true;
  renderClips();
});
window.addEventListener('beforeunload', () => {
  state.clips.forEach(clip => URL.revokeObjectURL(clip.url));
  if (state.resultUrl) URL.revokeObjectURL(state.resultUrl);
  if (state.engine) { try { state.engine.terminate(); } catch {} }
});
renderClips();
