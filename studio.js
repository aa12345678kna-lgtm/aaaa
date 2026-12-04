import { getCodecSupport, getOutputFormat, makeOutputName } from './mp4-hevc.js';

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
const startInput = $('#start-time');
const endInput = $('#end-time');
const qualityInput = $('#quality');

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
  const progress = Math.max(0, Math.min(100, value));
  progressBar.style.width = `${progress}%`;
  progressBar.setAttribute('aria-valuenow', String(progress));
};

const resetOutput = () => {
  if (outputUrl) URL.revokeObjectURL(outputUrl);
  outputUrl = null;
  downloadButton.hidden = true;
  downloadButton.removeAttribute('href');
  setProgress(0);
};

const acceptFile = (file) => {
  if (!file || (!file.type.startsWith('video/') && !/\.(mp4|mov|m4v|webm|mkv|avi|mpeg|mpg)$/i.test(file.name))) {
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
  fileState.textContent = 'جاهز للتحويل';
  processButton.disabled = false;
  setStatus('الملف جاهز. اختر الإعدادات ثم ابدأ التحويل.', 'ready');
  endInput.value = '';
  endInput.placeholder = Number.isFinite(preview.duration) ? preview.duration.toFixed(1) : 'نهاية المقطع';
};

const failProcessing = (message) => {
  processButton.disabled = false;
  fileState.textContent = 'فشل التحويل';
  setStatus(message || 'تعذر تحويل الملف. تحقق من الصيغة وحاول مجدداً.', 'error');
};

const startProcessing = async () => {
  if (!selectedFile || processor) return;
  const start = Number(startInput.value || 0);
  const end = Number(endInput.value || 0);
  if (start < 0 || end < 0 || (end > 0 && end <= start)) {
    setStatus('وقت النهاية يجب أن يكون أكبر من وقت البداية.', 'error');
    return;
  }
  resetOutput();
  processButton.disabled = true;
  fileState.textContent = 'جارٍ التحويل…';
  setStatus('جارٍ تجهيز محرك التحويل…', 'running');
  processor = new Worker('../worker.js', { type: 'module' });
  processor.onmessage = ({ data }) => {
    if (data.type === 'status') {
      setStatus(data.message, 'running');
    } else if (data.type === 'progress') {
      setProgress(data.value);
      setStatus(`جارٍ تحويل الفيديو… ${data.value}%`, 'running');
    } else if (data.type === 'log') {
      // FFmpeg diagnostics stay out of the main interface.
    } else if (data.type === 'complete') {
      const format = getOutputFormat(data.format);
      outputUrl = URL.createObjectURL(new Blob([data.buffer], { type: format.mimeType }));
      downloadButton.href = outputUrl;
      downloadButton.download = makeOutputName(selectedFile.name, data.format);
      downloadButton.hidden = false;
      fileState.textContent = 'اكتمل التحويل';
      setProgress(100);
      setStatus(`اكتمل التحويل بنجاح · ${formatBytes(data.size)}`, 'ready');
      processButton.disabled = false;
      processor.terminate();
      processor = null;
    } else if (data.type === 'error') {
      processor.terminate();
      processor = null;
      failProcessing(data.message);
    }
  };
  processor.onerror = (event) => {
    processor?.terminate();
    processor = null;
    failProcessing(event.message || 'تعذر تشغيل محرك FFmpeg. افتح الموقع عبر HTTPS وتحقق من اتصال الإنترنت لتحميل المحرك.');
  };
  try {
    const buffer = await selectedFile.arrayBuffer();
    const extension = selectedFile.name.includes('.') ? selectedFile.name.split('.').pop().toLowerCase() : 'mp4';
    processor.postMessage({
      type: 'transcode',
      file: buffer,
      inputExtension: extension,
      format: formatSelect.value,
      start,
      end,
      quality: Number(qualityInput.value),
    }, [buffer]);
  } catch (error) {
    processor?.terminate();
    processor = null;
    failProcessing(error.message);
  }
};

fileInput.addEventListener('change', (event) => acceptFile(event.target.files[0]));
processButton.addEventListener('click', startProcessing);
['dragenter', 'dragover'].forEach((eventName) => dropzone.addEventListener(eventName, (event) => {
  event.preventDefault();
  dropzone.classList.add('dragging');
}));
['dragleave', 'drop'].forEach((eventName) => dropzone.addEventListener(eventName, (event) => {
  event.preventDefault();
  dropzone.classList.remove('dragging');
}));
dropzone.addEventListener('drop', (event) => acceptFile(event.dataTransfer.files[0]));
window.addEventListener('beforeunload', () => {
  processor?.terminate();
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  if (outputUrl) URL.revokeObjectURL(outputUrl);
});

const support = getCodecSupport();
codecSupport.textContent = support.ffmpegWasm
  ? 'FFmpeg WASM جاهز للتحميل · HEVC حسب دعم المحرك'
  : 'هذا المتصفح لا يدعم WebAssembly Workers';
