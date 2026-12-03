import { cancelCurrentPreparation, prepareVideo } from './reference-engine.js';

const fileInput = document.querySelector('#video-file');
if (fileInput) {
  const dropzone = document.querySelector('#dropzone');
  const infoBox = document.querySelector('#file-info');
  const nameLabel = document.querySelector('#file-name');
  const sizeLabel = document.querySelector('#file-size');
  const metadata = document.querySelector('#metadata');
  const preview = document.querySelector('#preview');
  const prepareButton = document.querySelector('#prepare');
  const cancelButton = document.querySelector('#cancel');
  const resetButton = document.querySelector('#reset');
  const status = document.querySelector('#status');
  const resultBox = document.querySelector('#result');
  const downloadLink = document.querySelector('#download');
  const progressBar = document.querySelector('#progress');
  const stagePick = document.querySelector('#stage-pick');
  const stagePrepare = document.querySelector('#stage-prepare');
  const stageSave = document.querySelector('#stage-save');
  const MAX_FILE_SIZE = 350 * 1024 * 1024;
  let selectedFile = null;
  let previewUrl = null;
  let outputUrl = null;
  let activeAbortController = null;
  let isWorking = false;

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes)) return 'غير متاح';
    const units = ['بايت', 'KB', 'MB', 'GB'];
    let value = bytes;
    let unitIndex = 0;
    while (value >= 1024 && unitIndex < units.length - 1) { value /= 1024; unitIndex += 1; }
    return `${new Intl.NumberFormat('ar', { maximumFractionDigits: 1 }).format(value)} ${units[unitIndex]}`;
  }
  function setStatus(message, kind = '') {
    status.textContent = message;
    status.className = `status${kind ? ` ${kind}` : ''}`;
  }
  function setStage(activeStage) {
    const stages = [stagePick, stagePrepare, stageSave];
    const activeIndex = stages.indexOf(activeStage);
    stages.forEach((stage, index) => {
      stage.classList.toggle('active', index === activeIndex);
      stage.classList.toggle('done', activeIndex > index);
      if (index === activeIndex) stage.setAttribute('aria-current', 'step');
      else stage.removeAttribute('aria-current');
    });
  }
  function addMetadata(label, value) {
    const item = document.createElement('div');
    item.className = 'metadata-item';
    const strong = document.createElement('strong');
    strong.textContent = value;
    item.append(document.createTextNode(`${label}: `), strong);
    metadata.append(item);
  }
  function releaseUrls() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    if (outputUrl) URL.revokeObjectURL(outputUrl);
    previewUrl = null;
    outputUrl = null;
  }
  function clearOutput() {
    if (outputUrl) URL.revokeObjectURL(outputUrl);
    outputUrl = null;
    resultBox.hidden = true;
    progressBar.hidden = true;
    progressBar.value = 0;
  }
  function setBusy(busy) {
    isWorking = busy;
    prepareButton.disabled = busy || !selectedFile;
    cancelButton.hidden = !busy;
    cancelButton.disabled = false;
    resetButton.hidden = busy || !selectedFile;
    fileInput.disabled = busy;
  }
  function validateFile(file) {
    if (!file) return 'تعذر قراءة الملف. اختر فيديو آخر.';
    if (!file.type.startsWith('video/') && !/\.(mp4|mov|m4v|3gp|webm|mkv)$/i.test(file.name)) return 'اختر ملف فيديو بصيغة معروفة مثل MP4 أو MOV.';
    if (!file.size) return 'الملف فارغ، اختر فيديو آخر.';
    if (file.size > MAX_FILE_SIZE) return 'حجم الملف يتجاوز 350 ميجابايت. اختر مقطعاً أصغر لتجنب نفاد ذاكرة الهاتف.';
    return '';
  }
  function selectFile(file) {
    if (!file) return;
    const error = validateFile(file);
    if (error) { setStatus(error, 'error'); return; }
    releaseUrls();
    clearOutput();
    selectedFile = file;
    previewUrl = URL.createObjectURL(file);
    nameLabel.textContent = file.name;
    sizeLabel.textContent = formatBytes(file.size);
    metadata.replaceChildren();
    addMetadata('النوع', file.type || 'غير متاح');
    addMetadata('الحجم', formatBytes(file.size));
    infoBox.hidden = false;
    preview.hidden = false;
    preview.src = previewUrl;
    preview.load();
    prepareButton.disabled = false;
    resetButton.hidden = false;
    setStage(stagePick);
    setStatus('تم اختيار الملف. يتحقق وضوح من الترميز، ويجهّز مسارات H.264/HEVC المتوافقة محلياً دون إعادة ضغط الصورة.');
  }

  fileInput.addEventListener('change', () => selectFile(fileInput.files?.[0]));
  preview.addEventListener('loadedmetadata', () => {
    if (!selectedFile) return;
    metadata.querySelectorAll('[data-video-metadata]').forEach((item) => item.remove());
    const values = [
      ['المدة', Number.isFinite(preview.duration) ? `${preview.duration.toFixed(2)} ثانية` : 'غير متاح'],
      ['الأبعاد', preview.videoWidth && preview.videoHeight ? `${preview.videoWidth} × ${preview.videoHeight}` : 'غير متاح'],
      ['نسبة الأبعاد', preview.videoWidth && preview.videoHeight ? `${(preview.videoWidth / preview.videoHeight).toFixed(3)}:1` : 'غير متاح'],
    ];
    values.forEach(([label, value]) => { addMetadata(label, value); metadata.lastElementChild.dataset.videoMetadata = 'true'; });
  });
  for (const eventName of ['dragenter', 'dragover']) {
    dropzone.addEventListener(eventName, (event) => { event.preventDefault(); dropzone.classList.add('dragging'); });
  }
  for (const eventName of ['dragleave', 'drop']) {
    dropzone.addEventListener(eventName, (event) => { event.preventDefault(); dropzone.classList.remove('dragging'); });
  }
  dropzone.addEventListener('drop', (event) => selectFile(event.dataTransfer?.files?.[0]));

  prepareButton.addEventListener('click', async () => {
    if (!selectedFile || isWorking) return;
    clearOutput();
    setBusy(true);
    setStage(stagePrepare);
    progressBar.hidden = false;
    progressBar.value = 0.02;
    setStatus('جارٍ فحص الفيديو وتجهيزه محلياً. لا يُرفع الفيديو إلى أي خادم.');
    activeAbortController = new AbortController();
    try {
      const prepared = await prepareVideo(selectedFile, {
        mode: document.querySelector('input[name="engine-mode"]:checked')?.value || 'max',
        signal: activeAbortController.signal,
        onProgress: ({ progress, message, detail }) => {
          progressBar.value = Math.max(0, Math.min(1, progress));
          setStatus(detail ? `${message} ${detail}` : message);
        },
      });
      if (activeAbortController.signal.aborted) throw new DOMException('تم الإلغاء.', 'AbortError');
      outputUrl = URL.createObjectURL(new Blob([prepared.bytes], { type: 'video/mp4' }));
      downloadLink.href = outputUrl;
      downloadLink.download = `${selectedFile.name.replace(/\.[^.]+$/, '')}-wudooh.mp4`;
      resultBox.hidden = false;
      setStage(stageSave);
      setStatus(
        prepared.path === 'direct-hevc'
          ? 'اكتمل ترتيب ملف HEVC محلياً؛ لم تُعَد معالجة الصورة. احفظه ثم ارفعه يدوياً إلى TikTok Studio.'
          : prepared.path === 'ffmpeg-h264'
            ? 'اكتمل ضغط H.264 محلياً وفحص الناتج. قد تختلف التفاصيل أو ألوان HDR عن الأصل. احفظ النسخة وارفعها يدوياً إلى TikTok Studio.'
            : 'اكتمل التجهيز والفحص. نُسخت الصورة كما هي وحُوّل الصوت محلياً إلى AAC. احفظ الملف ثم ارفعه يدوياً إلى TikTok Studio.',
        'success',
      );
    } catch (error) {
      const cancelled = activeAbortController?.signal.aborted || error?.name === 'AbortError';
      setStage(stagePick);
      setStatus(
        cancelled
          ? 'أُلغي التجهيز. الملف الأصلي لم يتغير؛ يمكنك المحاولة من جديد.'
          : `لم يجهز الملف: ${error?.message || 'صيغة غير مدعومة'}`,
        cancelled ? '' : 'error',
      );
    } finally {
      activeAbortController = null;
      progressBar.hidden = true;
      setBusy(false);
    }
  });

  cancelButton.addEventListener('click', () => {
    if (!activeAbortController || !isWorking) return;
    cancelButton.disabled = true;
    setStatus('جارٍ إيقاف التجهيز…');
    activeAbortController.abort();
    cancelCurrentPreparation();
  });

  resetButton.addEventListener('click', () => {
    if (isWorking) return;
    releaseUrls();
    selectedFile = null;
    fileInput.value = '';
    infoBox.hidden = true;
    preview.removeAttribute('src');
    preview.load();
    preview.hidden = true;
    metadata.replaceChildren();
    clearOutput();
    setBusy(false);
    setStage(stagePick);
    setStatus('اختر الملف الأصلي للبدء. وضوح مجاني بالكامل والفيديو يبقى على جهازك.');
  });
  window.addEventListener('pagehide', () => {
    if (activeAbortController) activeAbortController.abort();
    cancelCurrentPreparation();
    releaseUrls();
  }, { once: true });
}
