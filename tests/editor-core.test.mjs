import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FRAME_PRESETS,
  MAX_TOTAL_BYTES,
  buildAudioProbeArgs,
  buildConcatArgs,
  buildConcatList,
  buildMusicMixArgs,
  buildSegmentArgs,
  validateProject,
} from '../editor-core.mjs';

const clip = (start, end, duration = 5, size = 1024) => ({ start, end, duration, size });

test('accepts one or more clips and validates a complete montage', () => {
  assert.equal(validateProject([clip(0, 2)]).ok, true);
  const result = validateProject([clip(0.5, 2), clip(0, 3)]);
  assert.equal(result.ok, true);
  assert.equal(result.totalDuration, 4.5);
});

test('rejects invalid trims, excessive total size and excessive duration', () => {
  assert.equal(validateProject([clip(0, 2), clip(2, 2)]).ok, false);
  assert.match(validateProject([clip(0, 100, 100), clip(0, 100, 100)]).reason, /٣ دقائق/);
  assert.match(validateProject([clip(0, 1, 5, MAX_TOTAL_BYTES), clip(0, 1, 5, 1)]).reason, /٢٥٠/);
});

test('builds consistent portrait and padded H.264/AAC segments, including silent-source input', () => {
  const args = buildSegmentArgs({ inputName: '/input/clip.mp4', outputName: '/segment.mp4', start: 1.25, duration: 3, ...FRAME_PRESETS.portrait, fit: 'pad', hasAudio: false });
  assert.ok(args.includes('anullsrc=channel_layout=stereo:sample_rate=48000'));
  assert.ok(args.some(arg => arg.includes('pad=720:1280')));
  assert.ok(args.includes('libx264'));
  assert.ok(args.includes('aac'));
  assert.ok(args.includes('mp4'));
  assert.ok(args.includes('1.250'));
});

test('builds concat list and MP4 concat command', () => {
  assert.equal(buildConcatList(['/seg/a.mp4', '/seg/b.mp4']), "file '/seg/a.mp4'\nfile '/seg/b.mp4'\n");
  assert.deepEqual(buildConcatArgs('/list.txt', '/final.mp4').slice(-4), ['+faststart', '-f', 'mp4', '/final.mp4']);
});

test('mixes optional music with original audio at bounded volumes', () => {
  const args = buildMusicMixArgs({ videoName: '/joined.mp4', musicName: '/music.mp3', outputName: '/out.mp4', duration: 12, musicVolume: 0.25, originalVolume: 0.8, mixOriginal: true });
  assert.ok(args.some(arg => arg.includes('amix=inputs=2')));
  assert.ok(args.some(arg => arg.includes('volume=0.80')));
  assert.ok(args.some(arg => arg.includes('volume=0.25')));
  const replaceArgs = buildMusicMixArgs({ videoName: '/joined.mp4', musicName: '/music.mp3', outputName: '/out.mp4', duration: 12, mixOriginal: false });
  assert.equal(replaceArgs.includes('-filter_complex'), false);
});

test('audio probe asks FFmpeg for the first audio stream', () => {
  assert.deepEqual(buildAudioProbeArgs('/input.mov'), ['-hide_banner', '-loglevel', 'error', '-i', '/input.mov', '-map', '0:a:0', '-t', '0.05', '-f', 'null', '-']);
});

test('enforces file-size limit when editor clips contain File objects', () => {
  const clips = [{ start: 0, end: 1, duration: 2, file: { size: MAX_TOTAL_BYTES + 1 } }];
  assert.match(validateProject(clips).reason, /٢٥٠/);
});
