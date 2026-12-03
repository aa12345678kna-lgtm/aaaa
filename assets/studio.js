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
  let activeConversion = null;
  let isWorking = false;

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes)) return 'غير متاح';
    const units = ['بايت', 'KB', 'MB', 'GB'];
    let value = bytes;
    let unitIndex = 0;
    while (value >= 1024 && unitIndex < units.length - 1) { value /= 1024; unitIndex += 1; }
    return `${new Intl.NumberFormat('ar', { maximumFractionDigits: 1 }).format(value)} ${units[unitIndex]}`;
  }
  function setStatus(message, kind = '') { status.textContent = message; status.className = `status${kind ? ` ${kind}` : ''}`; }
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
    setStatus('تم اختيار الملف. راجع المعاينة؛ سيحاول وضوح نسخ المسارات المتوافقة، وإعادة ترميز غير المتوافق محلياً إذا دعم المتصفح ذلك.');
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
    setStatus('جارٍ تجهيز MP4 داخل متصفحك. قد تُنسخ المسارات أو يعاد ترميزها محلياً؛ الملف لا يُرفع.');
    let input;
    try {
      const { ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output } = await import(/* @vite-ignore */ 'https://cdn.jsdelivr.net/npm/mediabunny@1.59.0/+esm');
      input = new Input({ source: new BlobSource(selectedFile), formats: ALL_FORMATS });
      const videoTrack = await input.getPrimaryVideoTrack();
      if (!videoTrack) throw new Error('لم يُعثر على مسار فيديو يمكن قراءته.');
      const audioTrack = await input.getPrimaryAudioTrack();
      const target = new BufferTarget();
      const output = new Output({ format: new Mp4OutputFormat(), target });
      const conversion = await Conversion.init({
        input, output, tracks: 'primary',
        video: { codec: 'avc', forceTranscode: false },
        audio: audioTrack ? { codec: 'aac', forceTranscode: false } : undefined,
        copy: { mode: 'preferred' }, showWarnings: false,
      });
      activeConversion = conversion;
      if (!conversion.isValid || conversion.discardedTracks.length) {
        const reasons = conversion.discardedTracks.map((track) => `${track.track.type}: ${track.reason}`).join('، ');
        throw new Error(`تعذر تجهيز كل المسارات المطلوبة في هذا المتصفح. ${reasons}`);
      }
      conversion.onProgress = (value) => {
        progressBar.value = Math.max(0, Math.min(1, value));
        setStatus(`جارٍ تجهيز MP4 محلياً (نسخ أو إعادة ترميز حسب التوافق)… ${Math.round(value * 100)}٪`);
      };
      await conversion.execute();
      if (!target.buffer?.byteLength) throw new Error('لم ينتج محرك المعالجة ملفاً صالحاً للتنزيل.');
      outputUrl = URL.createObjectURL(new Blob([target.buffer], { type: 'video/mp4' }));
      downloadLink.href = outputUrl;
      downloadLink.download = `${selectedFile.name.replace(/\.[^.]+$/, '')}-wudooh.mp4`;
      resultBox.hidden = false;
      setStage(stageSave);
      setStatus('اكتمل تجهيز ملف MP4 محلياً. تحقق من الناتج قبل رفعه؛ الفيديو لم يغادر جهازك.', 'success');
    } catch (error) {
      const canceled = error?.name === 'ConversionCanceledError';
      setStage(stagePick);
      setStatus(canceled ? 'أُلغي التجهيز. الملف الأصلي لم يتغير.' : `لم يجهز الملف: ${error?.message || 'صيغة غير مدعومة'} لا تغيّر الملف الأصلي.`, canceled ? '' : 'error');
    } finally {
      if (input) await input.dispose().catch(() => {});
      activeConversion = null;
      progressBar.hidden = true;
      setBusy(false);
    }
  });
  cancelButton.addEventListener('click', async () => {
    if (!activeConversion) return;
    cancelButton.disabled = true;
    setStatus('جارٍ إيقاف التجهيز…');
    try { await activeConversion.cancel(); }
    finally { cancelButton.disabled = false; }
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
  window.addEventListener('pagehide', releaseUrls, { once: true });
}
