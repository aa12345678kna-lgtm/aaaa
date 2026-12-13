export const MAX_CLIPS = 4;
export const MAX_TOTAL_BYTES = 250 * 1024 * 1024;
export const MAX_PROJECT_SECONDS = 180;

export const FRAME_PRESETS = Object.freeze({
  portrait: { width: 720, height: 1280 },
  square: { width: 720, height: 720 },
  landscape: { width: 1280, height: 720 },
});

export function validateProject(clips) {
  if (!Array.isArray(clips) || clips.length < 1) return { ok: false, reason: 'أضف مقطع فيديو واحدًا على الأقل.' };
  if (clips.length > MAX_CLIPS) return { ok: false, reason: `الحد الأعلى ${MAX_CLIPS} مقاطع.` };
  const totalBytes = clips.reduce((sum, clip) => sum + Number(clip.size ?? clip.file?.size ?? 0), 0);
  if (totalBytes > MAX_TOTAL_BYTES) return { ok: false, reason: 'مجموع الملفات أكبر من ٢٥٠ ميغابايت. أزل مقطعًا أو استخدم ملفات أصغر.' };
  let totalDuration = 0;
  for (const clip of clips) {
    const start = Number(clip.start);
    const end = Number(clip.end);
    const duration = Number(clip.duration);
    if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(duration) || start < 0 || end > duration + 0.05 || end - start < 0.2) {
      return { ok: false, reason: 'راجع وقت البداية والنهاية لكل مقطع؛ لازم يبقى من كل مقطع ٠٫٢ ثانية على الأقل.' };
    }
    totalDuration += end - start;
  }
  if (totalDuration > MAX_PROJECT_SECONDS) return { ok: false, reason: 'مدة المونتاج بعد القص لازم تكون ٣ دقائق أو أقل.' };
  return { ok: true, totalBytes, totalDuration };
}

export function buildAudioProbeArgs(inputName) {
  return ['-hide_banner', '-loglevel', 'error', '-i', inputName, '-map', '0:a:0', '-t', '0.05', '-f', 'null', '-'];
}

export function buildSegmentArgs({ inputName, outputName, start, duration, width, height, fit = 'crop', hasAudio }) {
  const w = Number(width), h = Number(height), trimStart = Math.max(0, Number(start)), clipDuration = Number(duration);
  if (![w, h, trimStart, clipDuration].every(Number.isFinite) || w < 2 || h < 2 || clipDuration <= 0) throw new Error('Invalid segment settings');
  const scale = fit === 'pad'
    ? `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=black`
    : `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}`;
  const audioInput = hasAudio ? 0 : 1;
  const args = ['-hide_banner', '-loglevel', 'error', '-ss', trimStart.toFixed(3), '-i', inputName];
  if (!hasAudio) args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
  const seconds = clipDuration.toFixed(3);
  args.push(
    '-t', seconds,
    '-filter_complex', `[0:v:0]${scale},fps=30,setsar=1,setpts=PTS-STARTPTS[v];[${audioInput}:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=duration=${seconds},asetpts=PTS-STARTPTS[a]`,
    '-map', '[v]', '-map', '[a]',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '22', '-pix_fmt', 'yuv420p', '-r', '30',
    '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2',
    '-movflags', '+faststart', '-f', 'mp4', outputName,
  );
  return args;
}

export function buildConcatList(paths) {
  if (!Array.isArray(paths) || paths.length < 2) throw new Error('At least two segment paths are required');
  return paths.map(path => `file '${String(path).replaceAll("'", "'\\''")}'`).join('\n') + '\n';
}

export function buildConcatArgs(listName, outputName) {
  return ['-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', listName, '-c', 'copy', '-movflags', '+faststart', '-f', 'mp4', outputName];
}

export function buildMusicMixArgs({ videoName, musicName, outputName, duration, musicVolume = 0.25, originalVolume = 0.8, mixOriginal = true }) {
  const total = Number(duration), mv = Math.max(0, Math.min(1, Number(musicVolume))), ov = Math.max(0, Math.min(1, Number(originalVolume)));
  if (![total, mv, ov].every(Number.isFinite) || total <= 0) throw new Error('Invalid mix settings');
  const args = ['-hide_banner', '-loglevel', 'error', '-i', videoName, '-stream_loop', '-1', '-i', musicName];
  if (mixOriginal) {
    args.push('-filter_complex', `[0:a:0]volume=${ov.toFixed(2)}[orig];[1:a:0]volume=${mv.toFixed(2)}[music];[orig][music]amix=inputs=2:duration=first:dropout_transition=2:normalize=0[mix]`, '-map', '0:v:0', '-map', '[mix]');
  } else {
    args.push('-map', '0:v:0', '-map', '1:a:0');
  }
  args.push('-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-t', total.toFixed(3), '-movflags', '+faststart', '-f', 'mp4', outputName);
  return args;
}
