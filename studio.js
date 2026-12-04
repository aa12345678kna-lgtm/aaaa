const $ = (selector) => document.querySelector(selector);
const fileInput = $('#file-input');
const pickZone = $('#pick-zone');
const selectedFileBox = $('#selected-file');
const preview = $('#preview');
const fileName = $('#file-name');
const fileSize = $('#file-size');
const fileState = $('#file-state');
const processButton = $('#process-button');
const statusBox = $('#status-box');
const statusText = $('#status-text');
const statusError = $('#status-error');
const progressBar = $('#progress-bar');
const progressLabel = $('#progress-label');
const downloadButton = $('#download-button');
const stepPick = $('#step-pick');
const stepPrepare = $('#step-prepare');
const stepSave = $('#step-save');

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

const setStep = (active, done = false) => {
  [stepPick, stepPrepare, stepSave].forEach((step) => step?.classList.remove('active', 'done'));
  if (active === 1) stepPick?.classList.add(done ? 'done' : 'active');
  if (active === 2) { stepPick?.classList.add('done'); stepPrepare?.classList.add(done ? 'done' : 'active'); }
  if (active === 3) { stepPick?.classList.add('done'); stepPrepare?.classList.add('done'); stepSave?.classList.add('active'); }
};

const setProgress = (value, message) => {
  const safeValue = Math.max(0, Math.min(100, Math.round(value)));
  progressBar.style.width = `${safeValue}%`;
  progressLabel.textContent = `${safeValue}%`;
  if (message) statusText.textContent = message;
};

const resetOutput = () => {
  if (outputUrl) URL.revokeObjectURL(outputUrl);
  outputUrl = null;
  downloadButton.hidden = true;
  downloadButton.classList.remove('visible');
  downloadButton.removeAttribute('href');
  setProgress(0, 'جاهز للتجهيز');
  statusError.hidden = true;
  statusError.textContent = '';
};

const acceptFile = (file) => {
  if (!file || (!file.type.startsWith('video/') && !file.name.match(/\.(mp4|mov|mkv|webm|avi|m4v)$/i))) {
    statusBox.classList.add('visible');
    statusError.hidden = false;
    statusError.textContent = 'اختر ملف فيديو أصلي بصيغة MP4 أو MOV أو WebM.';
    return;
  }
  selectedFile = file;
  resetOutput();
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = URL.createObjectURL(file);
  preview.src = previewUrl;
  selectedFileBox.classList.add('visible');
  fileName.textContent = file.name;
  fileSize.textContent = formatBytes(file.size);
  fileState.textContent = 'جاهز للتجهيز';
  processButton.disabled = false;
  statusBox.classList.remove('visible');
  statusError.hidden = true;
  setStep(1);
};

const showError = (message) => {
  statusBox.classList.add('visible');
  statusError.hidden = false;
  statusError.textContent = message;
  fileState.textContent = 'تعذرت المعالجة';
  processButton.disabled = false;
  setStep(2);
};

const finishProcessing = (data) => {
  outputUrl = URL.createObjectURL(new Blob([data.buffer], { type: data.mimeType }));
  downloadButton.href = outputUrl;
  downloadButton.download = `wudooh-ready-${Date.now()}-${data.fileName}`;
  downloadButton.hidden = false;
  downloadButton.classList.add('visible');
  fileState.textContent = 'الملف جاهز للحفظ';
  statusText.textContent = 'تم تجهيز الملف. اضغط احفظ الملف.';
  statusError.hidden = true;
  setProgress(100);
  processButton.disabled = false;
  setStep(3);
};

const startProcessing = async () => {
  if (!selectedFile || processor) return;
  resetOutput();
  processButton.disabled = true;
  statusBox.classList.add('visible');
  fileState.textContent = 'قيد التجهيز…';
  statusText.textContent = 'جارٍ تشغيل FFmpeg WASM…';
  statusError.hidden = true;
  setStep(2);
  processor = new Worker('../worker.js?build=quality-v2', { type: 'module' });
  processor.onmessage = ({ data }) => {
    if (data.type === 'progress') setProgress(data.value, data.message);
    if (data.type === 'done') {
      processor.terminate();
      processor = null;
      finishProcessing(data);
    }
    if (data.type === 'error') {
      processor.terminate();
      processor = null;
      showError(`خطأ FFmpeg: ${data.message}`);
    }
  };
  processor.onerror = (error) => {
    processor?.terminate();
    processor = null;
    showError(`تعذر تشغيل Worker: ${error.message || 'خطأ في المعالجة الخلفية'}`);
  };
  try {
    const buffer = await selectedFile.arrayBuffer();
    processor.postMessage({ type: 'process', buffer, fileName: selectedFile.name, format: 'mp4' }, [buffer]);
  } catch (error) {
    processor?.terminate();
    processor = null;
    showError(`تعذر قراءة الملف: ${error.message}`);
  }
};

fileInput.addEventListener('change', (event) => acceptFile(event.target.files[0]));
processButton.addEventListener('click', startProcessing);
['dragenter', 'dragover'].forEach((eventName) => pickZone.addEventListener(eventName, (event) => { event.preventDefault(); pickZone.classList.add('dragging'); }));
['dragleave', 'drop'].forEach((eventName) => pickZone.addEventListener(eventName, (event) => { event.preventDefault(); pickZone.classList.remove('dragging'); }));
pickZone.addEventListener('drop', (event) => acceptFile(event.dataTransfer.files[0]));
