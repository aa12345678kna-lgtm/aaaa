const HEVC_CODECS = [
  'video/mp4; codecs="hvc1.1.6.L93.B0"',
  'video/mp4; codecs="hev1.1.6.L93.B0"',
];

const canPlay = (mime) => {
  const video = document.createElement('video');
  return video.canPlayType(mime) !== '' || Boolean(window.MediaSource?.isTypeSupported?.(mime));
};

export const getCodecSupport = () => ({
  hevc: HEVC_CODECS.some(canPlay),
  wasm: typeof WebAssembly !== 'undefined',
  worker: typeof Worker !== 'undefined',
});

export const HEVC_MIME_TYPES = HEVC_CODECS;
