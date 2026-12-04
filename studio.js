import { getCodecSupport, getRecorderMimeType } from './mp4-hevc.js';

const $ = (selector) => document.querySelector(selector);
const fileInput = $('#file-input');
const dropzone = $('#dropzone');
const fileMeta = $('#file-meta');
const fileName = $('#file-name');
const fileSize = $('#file-size');
const fileState = $('#file-state');
const preview = $('#preview');
const placeholder = $('#preview-placeholder');
const previewLabel = $('#preview-label');
const processButton = $('#process-button');
const downloadButton = $('#download-button');
const statusText = $('#status-text');
const statusDot = $('#status-dot');
const progressBar = $('#progress-bar');
const codecSupport = $('#codec-support');
const formatSelect = $('#format');

let selectedFile = null;
let previewUrl = null;
let outputUrl = null;
let processor = null;

const formatBytes = (bytes) => {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / (1024 ** index)).toFixed(index ? 1 : 0)} ${units[index]}`;
};

const setStatus = (message, state = '') => {
  statusText.textContent = message;
  statusDot.className = `status-dot ${state}`.trim();
};

const setProgress = (value) => {
  progressBar.style.width = `${Math.max(0, Math.min(100, value))}%`;
};

const resetOutput = () => {
  if (outputUrl) URL.revokeObjectURL(outputUrl);
  outputUrl = null;
  downloadButton.hidden = true;
  downloadButton.removeAttribute('href');
  setProgress(0);
};

const acceptFile = (file) => {
  if (!file || !file.type.startsWith('video/')) {
    setStatus('الرجاء اختيار ملف فيديو صالح.', 'error');
    return;
  }
  selectedFile = file;
  resetOutput();
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = URL.createObjectURL(file);
  preview.src = previewUrl;
  preview.hidden = false;
  placeholder.hidden = true;
  previewLabel.hidden = false;
  fileMeta.classList.add('visible');
  fileName.textContent = file.name;
  fileSize.textContent = formatBytes(file.size);
  fileState.textContent = 'جاهز للمعالجة';
  processButton.disabled = false;
  setStatus('الملف جاهز. يمكنك بدء المعالجة.', 'ready');
};

const finishExport = async () => {
  const mimeType = getRecorderMimeType(formatSelect.value);
  if (!mimeType || !preview.captureStream || !window.MediaRecorder) {
    fileState.textContent = 'المتصفح لا يدعم التصدير المحلي هنا';
    setStatus('المعاينة جاهزة، لكن التصدير غير مدعوم في هذا المتصفح.', 'error');
    processButton.disabled = false;
    return;
  }

  const stream = preview.captureStream();
  const chunks = [];
  const recorder = new MediaRecorder(stream, { mimeType });
  recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
  recorder.onstop = () => {
    outputUrl = URL.createObjectURL(new Blob(chunks, { type: mimeType }));
    const extension = mimeType.includes('mp4') ? 'mp4' : 'webm';
    downloadButton.href = outputUrl;
    downloadButton.download = `barhoum-${Date.now()}.${extension}`;
    downloadButton.hidden = false;
    fileState.textContent = 'تم تجهيز النسخة';
    setStatus('اكتملت المعالجة. النسخة جاهزة للتنزيل.', 'ready');
    setProgress(100);
    processButton.disabled = false;
  };

  try {
    preview.currentTime = 0;
    await preview.play();
    recorder.start(250);
    setStatus('جارٍ تسجيل النسخة محليًا…', 'running');
    const duration = Number.isFinite(preview.duration) && preview.duration > 0 ? preview.duration : 5;
    const startedAt = performance.now();
    const tick = () => {
      const elapsed = (performance.now() - startedAt) / 1000;
      setProgress(Math.min(98, (elapsed / duration) * 100));
      if (elapsed < duration && !preview.ended) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    setTimeout(() => { if (recorder.state !== 'inactive') recorder.stop(); preview.pause(); }, Math.max(800, duration * 1000 + 200));
  } catch (error) {
    setStatus('تعذر تشغيل الفيديو للتصدير. جرّب تشغيل المعاينة أولًا.', 'error');
    processButton.disabled = false;
  }
};

const startProcessing = () => {
  if (!selectedFile || processor) return;
  resetOutput();
  processButton.disabled = true;
  fileState.textContent = 'قيد المعالجة…';
  setStatus('جارٍ تجهيز الملف محليًا…', 'running');
  processor = new Worker('./worker.js', { type: 'module' });
  processor.onmessage = async ({ data }) => {
    if (data.type === 'progress') {
      setProgress(data.value);
      setStatus(data.message, 'running');
    }
    if (data.type === 'ready') {
      processor.terminate();
      processor = null;
      await finishExport();
    }
  };
  processor.onerror = () => {
    processor?.terminate();
    processor = null;
    processButton.disabled = false;
    fileState.textContent = 'تعذر بدء المعالجة';
    setStatus('حدث خطأ محلي أثناء المعالجة.', 'error');
  };
  processor.postMessage({ type: 'prepare', fileName: selectedFile.name, format: formatSelect.value });
};

fileInput.addEventListener('change', (event) => acceptFile(event.target.files[0]));
processButton.addEventListener('click', startProcessing);
['dragenter', 'dragover'].forEach((eventName) => dropzone.addEventListener(eventName, (event) => { event.preventDefault(); dropzone.classList.add('dragging'); }));
['dragleave', 'drop'].forEach((eventName) => dropzone.addEventListener(eventName, (event) => { event.preventDefault(); dropzone.classList.remove('dragging'); }));
dropzone.addEventListener('drop', (event) => acceptFile(event.dataTransfer.files[0]));

const support = getCodecSupport();
codecSupport.textContent = support.hevc ? 'HEVC متاح' : 'HEVC غير متاح؛ WebM متاح';
