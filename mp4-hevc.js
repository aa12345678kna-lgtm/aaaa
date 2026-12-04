const HEVC_MIME_TYPES = [
  'video/mp4;codecs="hvc1.1.6.L93.B0"',
  'video/mp4;codecs="hev1.1.6.L93.B0"',
];

export const getCodecSupport = () => ({
  hevc: HEVC_MIME_TYPES.some((type) => window.MediaRecorder?.isTypeSupported?.(type)),
  webm: Boolean(window.MediaRecorder?.isTypeSupported?.('video/webm;codecs=vp9,opus')),
  mediaRecorder: Boolean(window.MediaRecorder),
});

export const getRecorderMimeType = (preference = 'auto') => {
  const support = getCodecSupport();
  if (preference === 'hevc' && support.hevc) return HEVC_MIME_TYPES.find((type) => window.MediaRecorder.isTypeSupported(type));
  if (preference === 'webm' && support.webm) return 'video/webm;codecs=vp9,opus';
  if (support.hevc) return HEVC_MIME_TYPES.find((type) => window.MediaRecorder.isTypeSupported(type));
  if (support.webm) return 'video/webm;codecs=vp9,opus';
  return window.MediaRecorder?.isTypeSupported?.('video/webm') ? 'video/webm' : '';
};
