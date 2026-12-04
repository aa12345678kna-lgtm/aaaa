export const OUTPUT_FORMATS = Object.freeze({
  mp4: {
    extension: 'mp4',
    mimeType: 'video/mp4',
    label: 'MP4 · H.264',
  },
  webm: {
    extension: 'webm',
    mimeType: 'video/webm',
    label: 'WebM · VP9',
  },
});

export const getCodecSupport = () => ({
  webCodecs: Boolean(window.VideoEncoder && window.VideoDecoder),
  mediaRecorder: Boolean(window.MediaRecorder),
  hevcDecode: Boolean(document.createElement('video').canPlayType('video/mp4; codecs="hvc1"')),
  ffmpegWasm: typeof Worker !== 'undefined' && typeof WebAssembly !== 'undefined',
});

export const getOutputFormat = (value = 'mp4') =>
  OUTPUT_FORMATS[value] || OUTPUT_FORMATS.mp4;

export const makeOutputName = (inputName, format) => {
  const stem = inputName.replace(/\.[^.]+$/, '').replace(/[^\w\-\u0600-\u06FF]+/g, '-').slice(0, 80) || 'video';
  return `barhoum-${stem}.${getOutputFormat(format).extension}`;
};
