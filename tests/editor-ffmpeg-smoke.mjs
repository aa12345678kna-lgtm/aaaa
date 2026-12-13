import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildAudioProbeArgs, buildConcatArgs, buildConcatList, buildMusicMixArgs, buildSegmentArgs, FRAME_PRESETS } from '../editor-core.mjs';

const dir = mkdtempSync(join(tmpdir(), 'barhoum-editor-'));
const run = (cmd, args) => execFileSync(cmd, args, { stdio: 'pipe' });
const quiet = (args) => execFileSync('ffmpeg', args, { stdio: ['ignore', 'ignore', 'ignore'] });
try {
  const sourceA = join(dir, 'a.mp4'), sourceB = join(dir, 'b.mp4');
  const segA = join(dir, 'seg-a.mp4'), segB = join(dir, 'seg-b.mp4');
  const list = join(dir, 'concat.txt'), joined = join(dir, 'joined.mp4');
  const music = join(dir, 'music.wav'), output = join(dir, 'output.mp4');
  quiet(['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=24:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=2', '-map', '0:v', '-map', '1:a', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', sourceA]);
  quiet(['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=240x320:rate=30:duration=2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', sourceB]);
  quiet(['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=660:sample_rate=48000:duration=1', '-c:a', 'pcm_s16le', music]);
  assert.equal(run('ffmpeg', buildAudioProbeArgs(sourceA)).length >= 0, true);
  let silentProbe = false;
  try { run('ffmpeg', buildAudioProbeArgs(sourceB)); } catch { silentProbe = true; }
  assert.equal(silentProbe, true, 'the video-only sample should be detected as silent');
  const preset = FRAME_PRESETS.portrait;
  quiet(buildSegmentArgs({ inputName: sourceA, outputName: segA, start: 0.25, duration: 1.1, ...preset, fit: 'crop', hasAudio: true }));
  quiet(buildSegmentArgs({ inputName: sourceB, outputName: segB, start: 0.1, duration: 1.0, ...preset, fit: 'pad', hasAudio: false }));
  writeFileSync(list, buildConcatList([segA, segB]));
  quiet(buildConcatArgs(list, joined));
  quiet(buildMusicMixArgs({ videoName: joined, musicName: music, outputName: output, duration: 2.1, musicVolume: 0.25, originalVolume: 0.8, mixOriginal: true }));
  const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_name,width,height,sample_rate,channels', '-of', 'json', output], { encoding: 'utf8' }));
  const video = probe.streams.find(stream => stream.codec_name === 'h264');
  const audio = probe.streams.find(stream => stream.codec_name === 'aac');
  assert.ok(video, 'final output should contain H.264 video');
  assert.equal(video.width, 720);
  assert.equal(video.height, 1280);
  assert.ok(audio, 'final output should contain AAC audio');
  assert.ok(Number(probe.format.duration) > 1.8 && Number(probe.format.duration) < 2.3, 'trimmed/concatenated duration should be close to expected');
  const bytes = readFileSync(output);
  assert.equal(bytes.toString('ascii', 4, 8), 'ftyp');
  assert.ok(['isom', 'mp42', 'iso2'].includes(bytes.toString('ascii', 8, 12)), 'output should have a standard ISO MP4 brand');
  console.log('FFmpeg montage integration smoke test passed: 2 clips, trim, crop/pad, silent audio, concat, music mix, standard MP4.');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
