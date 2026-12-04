import { getCodecSupport } from './mp4-hevc.js';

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
  if (!file || (!file.type.startsWith('video/') && !file.name.match(/\.(mp4|mov|mkv|webm|avi|m4v)$/i))) {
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
  fileState.textContent = 'جاهز لـ FFmpeg WASM';
  processButton.disabled = false;
  setStatus('الملف جاهز. اختر الصيغة ثم ابدأ المعالجة.', 'ready');
};

const finishProcessing = (data) => {
  outputUrl = URL.createObjectURL(new Blob([data.buffer], { type: data.mimeType }));
  downloadButton.href = outputUrl;
  downloadButton.download = `barhoum-${Date.now()}-${data.fileName}`;
  downloadButton.hidden = false;
  fileState.textContent = 'تم تجهيز النسخة بواسطة FFmpeg';
  setStatus('اكتملت المعالجة. النسخة جاهزة للتنزيل.', 'ready');
  setProgress(100);
  processButton.disabled = false;
};

const startProcessing = async () => {
  if (!selectedFile || processor) return;
  resetOutput();
  processButton.disabled = true;
  fileState.textContent = 'قيد المعالجة داخل Worker…';
  setStatus('جارٍ تجهيز FFmpeg WASM…', 'running');
  processor = new Worker('./worker.js', { type: 'module' });
  processor.onmessage = ({ data }) => {
    if (data.type === 'progress') {
      setProgress(data.value);
      setStatus(data.message, 'running');
    }
    if (data.type === 'done') {
      processor.terminate();
      processor = null;
      finishProcessing(data);
    }
    if (data.type === 'error') {
      processor.terminate();
      processor = null;
      processButton.disabled = false;
      fileState.textContent = 'تعذرت المعالجة';
      setStatus(`خطأ FFmpeg: ${data.message}`, 'error');
    }
  };
  processor.onerror = (error) => {
    processor?.terminate();
    processor = null;
    processButton.disabled = false;
    fileState.textContent = 'تعذرت المعالجة';
    setStatus(`تعذر تشغيل Worker: ${error.message || 'خطأ في الخلفية'}`, 'error');
  };
  const buffer = await selectedFile.arrayBuffer();
  processor.postMessage({ type: 'process', buffer, fileName: selectedFile.name, format: formatSelect.value === 'webm' ? 'webm' : 'mp4' }, [buffer]);
};

fileInput.addEventListener('change', (event) => acceptFile(event.target.files[0]));
processButton.addEventListener('click', startProcessing);
['dragenter', 'dragover'].forEach((eventName) => dropzone.addEventListener(eventName, (event) => { event.preventDefault(); dropzone.classList.add('dragging'); }));
['dragleave', 'drop'].forEach((eventName) => dropzone.addEventListener(eventName, (event) => { event.preventDefault(); dropzone.classList.remove('dragging'); }));
dropzone.addEventListener('drop', (event) => acceptFile(event.dataTransfer.files[0]));

const support = getCodecSupport();
codecSupport.textContent = support.hevc ? 'HEVC/H.265 مدعوم' : 'FFmpeg يعمل؛ HEVC يعتمد على الملف';
