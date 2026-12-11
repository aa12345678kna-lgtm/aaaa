// Minimal MP4 surgery used after the local FFmpeg remux. It only removes a
// leading HEVC prefix-SEI when it is safe to update the sample and chunk tables.
// Picture samples themselves are never re-encoded.
const FOUR_GB = 0x1_0000_0000;

const ascii = (view, offset, length) => {
  let value = '';
  for (let index = 0; index < length; index += 1) value += String.fromCharCode(view.getUint8(offset + index));
  return value;
};

function readBoxes(view, start, end) {
  const boxes = [];
  let cursor = start;
  while (cursor + 8 <= end) {
    let size = view.getUint32(cursor);
    const type = ascii(view, cursor + 4, 4);
    let headerSize = 8;
    if (size === 1) {
      if (cursor + 16 > end) throw new Error('Extended MP4 box is incomplete.');
      const high = view.getUint32(cursor + 8);
      const low = view.getUint32(cursor + 12);
      size = high * FOUR_GB + low;
      headerSize = 16;
    } else if (size === 0) {
      size = end - cursor;
    }
    if (!Number.isSafeInteger(size) || size < headerSize || cursor + size > end) throw new Error('Invalid MP4 box layout.');
    boxes.push({ type, offset: cursor, size, headerSize, dataOffset: cursor + headerSize, end: cursor + size });
    cursor += size;
  }
  if (cursor !== end) throw new Error('MP4 box boundary is invalid.');
  return boxes;
}

const child = (boxes, type) => boxes.find(box => box.type === type);

function readChunkTable(view, box) {
  const count = view.getUint32(box.dataOffset + 4);
  const entrySize = box.type === 'co64' ? 8 : 4;
  const entriesOffset = box.dataOffset + 8;
  if (entriesOffset + count * entrySize > box.end) throw new Error('MP4 chunk table is incomplete.');
  const entries = [];
  for (let index = 0; index < count; index += 1) {
    const offset = entriesOffset + index * entrySize;
    const value = box.type === 'co64'
      ? view.getUint32(offset) * FOUR_GB + view.getUint32(offset + 4)
      : view.getUint32(offset);
    if (!Number.isSafeInteger(value)) throw new Error('MP4 chunk offset is too large.');
    entries.push({ offset, value });
  }
  return entries;
}

function inspectTrack(view, movie, track) {
  const trackBoxes = readBoxes(view, track.dataOffset, track.end);
  const media = child(trackBoxes, 'mdia');
  if (!media) return null;
  const mediaBoxes = readBoxes(view, media.dataOffset, media.end);
  const handler = child(mediaBoxes, 'hdlr');
  const mediaInfo = child(mediaBoxes, 'minf');
  if (!handler || !mediaInfo || handler.dataOffset + 12 > handler.end) return null;
  const handlerType = ascii(view, handler.dataOffset + 8, 4);
  const mediaInfoBoxes = readBoxes(view, mediaInfo.dataOffset, mediaInfo.end);
  const sampleTable = child(mediaInfoBoxes, 'stbl');
  if (!sampleTable) return null;
  const sampleBoxes = readBoxes(view, sampleTable.dataOffset, sampleTable.end);
  const sampleSizes = child(sampleBoxes, 'stsz');
  const chunkBoxes = sampleBoxes.filter(box => box.type === 'stco' || box.type === 'co64');
  return { handlerType, sampleSizes, chunkBoxes, sampleTable, mediaInfo, media, track, movie };
}

function locateTracks(view, movie) {
  const movieBoxes = readBoxes(view, movie.dataOffset, movie.end);
  return movieBoxes
    .filter(box => box.type === 'trak')
    .map(track => inspectTrack(view, movie, track))
    .filter(Boolean);
}

function mapOffsetAfterRemoval(offset, start, amount) {
  return offset < start ? offset : offset - amount;
}

function listChunkEntries(view, tracks) {
  return tracks.flatMap(track => track.chunkBoxes.flatMap(table =>
    readChunkTable(view, table).map(entry => ({ ...entry, type: table.type }))
  ));
}

function shiftChunkOffsets(outputView, entries, removedAt, change) {
  for (const entry of entries) {
    const location = mapOffsetAfterRemoval(entry.offset, removedAt, change);
    // Only media placed after the removed bytes moves left. Camera MOV files
    // often keep `moov` after `mdat`, in which case their media offsets stay.
    const value = entry.value >= removedAt ? entry.value - change : entry.value;
    if (value < 0) throw new Error('MP4 chunk offset would become negative.');
    if (entry.type === 'co64') {
      outputView.setUint32(location, Math.floor(value / FOUR_GB));
      outputView.setUint32(location + 4, value % FOUR_GB);
    } else outputView.setUint32(location, value);
  }
}

function writeFourCC(target, offset, value) {
  for (let index = 0; index < 4; index += 1) target[offset + index] = value.charCodeAt(index);
}

function makeStandardAudioEntry(source, view, entryStart, wave, channel = null) {
  const esds = child(readBoxes(view, wave.dataOffset, wave.end), 'esds');
  if (!esds) return null;
  const entry = new Uint8Array(36 + esds.size + (channel?.size || 0));
  const entryView = new DataView(entry.buffer);
  entryView.setUint32(0, entry.length);
  writeFourCC(entry, 4, 'mp4a');
  entry.set(source.subarray(entryStart + 8, entryStart + 16), 8);
  // Version 0 AAC sample entry: the browser FFmpeg output instead writes a
  // QuickTime v1 `wave` wrapper. The video and AAC payloads are unchanged.
  entryView.setUint16(16, 0);
  entryView.setUint16(18, 0);
  entryView.setUint32(20, 0);
  entry.set(source.subarray(entryStart + 24, entryStart + 28), 24);
  entryView.setUint16(28, 0);
  entryView.setUint16(30, 0);
  entry.set(source.subarray(entryStart + 32, entryStart + 36), 32);
  entry.set(source.subarray(esds.offset, esds.end), 36);
  if (channel) entry.set(source.subarray(channel.offset, channel.end), 36 + esds.size);
  return entry;
}

function normalizeBrowserAudioEntry(sourceBytes) {
  const source = sourceBytes instanceof Uint8Array ? sourceBytes : new Uint8Array(sourceBytes);
  const view = new DataView(source.buffer, source.byteOffset, source.byteLength);
  const topLevel = readBoxes(view, 0, source.byteLength);
  const movie = child(topLevel, 'moov');
  const mediaData = child(topLevel, 'mdat');
  if (!movie || !mediaData) return { bytes: source, normalized: false };
  const tracks = locateTracks(view, movie);
  const audio = tracks.find(track => track.handlerType === 'soun');
  const sampleDescription = audio && child(readBoxes(view, audio.sampleTable.dataOffset, audio.sampleTable.end), 'stsd');
  if (!audio || !sampleDescription || sampleDescription.dataOffset + 16 > sampleDescription.end) return { bytes: source, normalized: false };

  const entryStart = sampleDescription.dataOffset + 8;
  const entrySize = view.getUint32(entryStart);
  if (entrySize < 52 || entryStart + entrySize > sampleDescription.end || ascii(view, entryStart + 4, 4) !== 'mp4a') return { bytes: source, normalized: false };
  if (view.getUint16(entryStart + 16) !== 1) return { bytes: source, normalized: false };
  const waveStart = entryStart + 52;
  if (waveStart + 8 > entryStart + entrySize) return { bytes: source, normalized: false };
  const waveSize = view.getUint32(waveStart);
  if (ascii(view, waveStart + 4, 4) !== 'wave' || waveSize < 8 || waveStart + waveSize > entryStart + entrySize) return { bytes: source, normalized: false };
  const wave = { type: 'wave', offset: waveStart, size: waveSize, dataOffset: waveStart + 8, end: waveStart + waveSize };
  let channel = null;
  if (wave.end < entryStart + entrySize) {
    if (wave.end + 8 > entryStart + entrySize) return { bytes: source, normalized: false };
    const channelSize = view.getUint32(wave.end);
    if (ascii(view, wave.end + 4, 4) !== 'chan' || channelSize < 8 || wave.end + channelSize !== entryStart + entrySize) return { bytes: source, normalized: false };
    channel = { type: 'chan', offset: wave.end, size: channelSize, dataOffset: wave.end + 8, end: wave.end + channelSize };
  }
  const entry = makeStandardAudioEntry(source, view, entryStart, wave, channel);
  if (!entry || entry.length >= entrySize) return { bytes: source, normalized: false };
  const removed = entrySize - entry.length;
  const chunkEntries = listChunkEntries(view, tracks);

  const output = new Uint8Array(source.length - removed);
  output.set(source.subarray(0, entryStart));
  output.set(entry, entryStart);
  output.set(source.subarray(entryStart + entrySize), entryStart + entry.length);
  const outputView = new DataView(output.buffer, output.byteOffset, output.byteLength);
  for (const box of [movie, audio.track, audio.media, audio.mediaInfo, audio.sampleTable, sampleDescription]) {
    outputView.setUint32(box.offset, box.size - removed);
  }
  shiftChunkOffsets(outputView, chunkEntries, entryStart + entrySize, removed);
  return { bytes: output, normalized: true, removedBytes: removed };
}

// A QuickTime-v1 `wave` audio wrapper is accepted by many players but is not
// the standard AAC sample entry we target for mobile uploads. Verify the final
// file after all local surgery; do not let a fallback container be downloaded.
function hasStandardMobileAudio(sourceBytes) {
  const source = sourceBytes instanceof Uint8Array ? sourceBytes : new Uint8Array(sourceBytes);
  const view = new DataView(source.buffer, source.byteOffset, source.byteLength);
  const topLevel = readBoxes(view, 0, source.byteLength);
  const movie = child(topLevel, 'moov');
  const audio = movie && locateTracks(view, movie).find(track => track.handlerType === 'soun');
  const sampleDescription = audio && child(readBoxes(view, audio.sampleTable.dataOffset, audio.sampleTable.end), 'stsd');
  if (!sampleDescription || sampleDescription.dataOffset + 16 > sampleDescription.end) return false;
  const entryStart = sampleDescription.dataOffset + 8;
  const entrySize = view.getUint32(entryStart);
  if (entrySize < 36 || entryStart + entrySize > sampleDescription.end) return false;
  if (ascii(view, entryStart + 4, 4) !== 'mp4a' || view.getUint16(entryStart + 16) !== 0) return false;
  const payloadStart = entryStart + 36;
  return payloadStart + 8 <= entryStart + entrySize && ascii(view, payloadStart + 4, 4) === 'esds';
}

function hasStandardQuickTimeLayout(sourceBytes) {
  const source = sourceBytes instanceof Uint8Array ? sourceBytes : new Uint8Array(sourceBytes);
  const view = new DataView(source.buffer, source.byteOffset, source.byteLength);
  const topLevel = readBoxes(view, 0, source.byteLength);
  const ftyp = child(topLevel, 'ftyp');
  const movie = child(topLevel, 'moov');
  const spacer = child(topLevel, 'free');
  const userData = movie && child(readBoxes(view, movie.dataOffset, movie.end), 'udta');
  return Boolean(ftyp && movie && spacer && userData && hasStandardMobileAudio(source));
}

function firstSampleEntry(view, track) {
  const sampleBoxes = readBoxes(view, track.sampleTable.dataOffset, track.sampleTable.end);
  const sampleDescription = child(sampleBoxes, 'stsd');
  if (!sampleDescription || sampleDescription.dataOffset + 16 > sampleDescription.end) return null;
  const entryStart = sampleDescription.dataOffset + 8;
  const size = view.getUint32(entryStart);
  if (size < 16 || entryStart + size > sampleDescription.end) return null;
  return { type: ascii(view, entryStart + 4, 4), entryStart, size };
}

function isDirectAppleMobileSource(view, movie) {
  const tracks = locateTracks(view, movie);
  const video = tracks.find(track => track.handlerType === 'vide');
  const audio = tracks.find(track => track.handlerType === 'soun');
  if (!video || !audio) return false;
  const videoEntry = firstSampleEntry(view, video);
  const audioEntry = firstSampleEntry(view, audio);
  if (videoEntry?.type !== 'hvc1' || audioEntry?.type !== 'mp4a') return false;
  // The direct path intentionally keeps media payloads byte-for-byte. Use it
  // only for the proven iPhone HEVC + 48 kHz stereo capture profile; other
  // supported sources remain on the separate compatibility path.
  if (audioEntry.entryStart + 36 > audioEntry.entryStart + audioEntry.size) return false;
  const channels = view.getUint16(audioEntry.entryStart + 24);
  const sampleRate = view.getUint32(audioEntry.entryStart + 32) >>> 16;
  return channels === 2 && sampleRate === 48000;
}

function readSampleSizes(view, sampleSizes) {
  const fixed = view.getUint32(sampleSizes.dataOffset + 4);
  const count = view.getUint32(sampleSizes.dataOffset + 8);
  if (sampleSizes.dataOffset + 12 + (fixed ? 0 : count * 4) > sampleSizes.end) throw new Error('Audio sample sizes are incomplete.');
  return Array.from({ length: count }, (_, index) => fixed || view.getUint32(sampleSizes.dataOffset + 12 + index * 4));
}

function locateAudioSamples(view, audio) {
  const sampleBoxes = readBoxes(view, audio.sampleTable.dataOffset, audio.sampleTable.end);
  const sampleToChunk = child(sampleBoxes, 'stsc');
  if (!sampleToChunk || sampleToChunk.dataOffset + 8 > sampleToChunk.end || !audio.sampleSizes) throw new Error('Audio chunk map is unavailable.');
  const entryCount = view.getUint32(sampleToChunk.dataOffset + 4);
  const entries = [];
  for (let index = 0, offset = sampleToChunk.dataOffset + 8; index < entryCount && offset + 12 <= sampleToChunk.end; index += 1, offset += 12) {
    entries.push({ firstChunk: view.getUint32(offset), samplesPerChunk: view.getUint32(offset + 4) });
  }
  const chunks = audio.chunkBoxes.flatMap(box => readChunkTable(view, box));
  const sizes = readSampleSizes(view, audio.sampleSizes);
  const samples = [];
  let sampleIndex = 0;
  for (let chunkIndex = 0, ruleIndex = 0; chunkIndex < chunks.length && sampleIndex < sizes.length; chunkIndex += 1) {
    while (ruleIndex + 1 < entries.length && entries[ruleIndex + 1].firstChunk <= chunkIndex + 1) ruleIndex += 1;
    const count = entries[ruleIndex]?.samplesPerChunk;
    if (!count) throw new Error('Audio chunk rule is invalid.');
    let offset = chunks[chunkIndex].value;
    for (let index = 0; index < count && sampleIndex < sizes.length; index += 1, sampleIndex += 1) {
      samples.push({ offset, size: sizes[sampleIndex] });
      offset += sizes[sampleIndex];
    }
  }
  if (samples.length !== sizes.length) throw new Error('Audio samples cannot be mapped safely.');
  return samples;
}

// This is an opt-in compatibility profile observed in the user's reference
// file: the final four AAC access units carry padding rather than programme
// audio. It keeps every video byte and all MP4 tables unchanged.
export function applyReferenceAacTail(sourceBytes) {
  const bytes = new Uint8Array(sourceBytes instanceof Uint8Array ? sourceBytes : new Uint8Array(sourceBytes));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const topLevel = readBoxes(view, 0, bytes.length);
  const movie = child(topLevel, 'moov');
  const mediaData = child(topLevel, 'mdat');
  const audio = movie && locateTracks(view, movie).find(track => track.handlerType === 'soun');
  if (!movie || !mediaData || !audio) throw new Error('AAC compatibility profile requires an MP4 with audio.');
  const samples = locateAudioSamples(view, audio);
  if (samples.length < 4) throw new Error('The audio track is too short for this compatibility profile.');
  const padding = new Uint8Array([0xa0, 0xa0, 0x00, 0x40, 0x01, 0x28, 0x00, 0x64, 0x00, 0x00, 0x03, 0x50, 0x00, 0x00, 0x38]);
  for (const sample of samples.slice(-4)) {
    if (!sample.size || sample.offset < mediaData.dataOffset || sample.offset + sample.size > mediaData.end) throw new Error('Final AAC samples are not safe to patch.');
    bytes.fill(0, sample.offset, sample.offset + sample.size);
    // The final access unit can legitimately be shorter than the fixed
    // padding signature. Preserve its declared sample size and copy only the
    // portion that fits; this is how the reference MP4 stores its 6-byte tail.
    bytes.set(padding.subarray(0, sample.size), sample.offset);
  }
  return { bytes, patchedSamples: 4 };
}

function createToolUserData() {
  const label = 'BARHOUM browser file preparation';
  if (label.length !== 32) throw new Error('Tool metadata label must remain a fixed 32-byte ASCII value.');
  const replacement = new Uint8Array(117);
  const replacementView = new DataView(replacement.buffer);
  replacementView.setUint32(0, 117); writeFourCC(replacement, 4, 'udta');
  replacementView.setUint32(8, 109); writeFourCC(replacement, 12, 'meta');
  replacementView.setUint32(20, 33); writeFourCC(replacement, 24, 'hdlr');
  writeFourCC(replacement, 36, 'mdir');
  replacementView.setUint32(52, 64); writeFourCC(replacement, 56, 'ilst');
  replacementView.setUint32(60, 56); replacement[64] = 0xa9; writeFourCC(replacement, 65, 'too');
  replacementView.setUint32(68, 48); writeFourCC(replacement, 72, 'data');
  replacementView.setUint32(76, 1);
  replacement.set(new TextEncoder().encode(label), 84);
  return replacement;
}

function addStandardToolMetadata(sourceBytes) {
  const source = sourceBytes instanceof Uint8Array ? sourceBytes : new Uint8Array(sourceBytes);
  const view = new DataView(source.buffer, source.byteOffset, source.byteLength);
  const topLevel = readBoxes(view, 0, source.byteLength);
  const movie = child(topLevel, 'moov');
  const mediaData = child(topLevel, 'mdat');
  if (!movie || !mediaData) return { bytes: source, normalized: false };
  const movieBoxes = readBoxes(view, movie.dataOffset, movie.end);
  const userData = child(movieBoxes, 'udta');
  if (!userData || userData.end !== movie.end) return { bytes: source, normalized: false };
  const tracks = locateTracks(view, movie);
  const replacement = createToolUserData();
  const change = replacement.length - userData.size;
  const output = new Uint8Array(source.length + change);
  output.set(source.subarray(0, userData.offset));
  output.set(replacement, userData.offset);
  output.set(source.subarray(userData.end), userData.offset + replacement.length);
  const outputView = new DataView(output.buffer, output.byteOffset, output.byteLength);
  outputView.setUint32(movie.offset, movie.size + change);
  for (const track of tracks) {
    for (const table of track.chunkBoxes) {
      for (const entry of readChunkTable(outputView, table)) {
        const value = entry.value + change;
        if (table.type === 'co64') {
          outputView.setUint32(entry.offset, Math.floor(value / FOUR_GB));
          outputView.setUint32(entry.offset + 4, value % FOUR_GB);
        } else {
          outputView.setUint32(entry.offset, value);
        }
      }
    }
  }
  const free = child(readBoxes(outputView, 0, output.length), 'wide');
  if (free && free.size === 8) writeFourCC(output, free.offset + 4, 'free');
  return { bytes: output, normalized: true, addedBytes: change };
}

// iPhone HDR MOV files keep several `mebx` data tracks beside the video and
// audio tracks. A normal FFmpeg remux can rewrite or discard those tracks.
// This move keeps their sample tables and all media bytes intact, replacing
// only camera metadata with our fixed-size tool marker.
function moveAppleMovieToFront(sourceBytes) {
  const source = sourceBytes instanceof Uint8Array ? sourceBytes : new Uint8Array(sourceBytes);
  const view = new DataView(source.buffer, source.byteOffset, source.byteLength);
  const topLevel = readBoxes(view, 0, source.byteLength);
  const ftyp = child(topLevel, 'ftyp');
  const movie = child(topLevel, 'moov');
  const mediaData = child(topLevel, 'mdat');
  if (!ftyp || !movie || !mediaData || ftyp.offset !== 0 || movie.offset <= mediaData.offset || movie.end !== source.length || !isDirectAppleMobileSource(view, movie)) {
    return { bytes: source, moved: false };
  }
  const { head, removedMetadataBytes } = buildFrontMovieHead(source, view, ftyp, movie, mediaData);
  const output = new Uint8Array(head.length + mediaData.size);
  output.set(head);
  output.set(source.subarray(mediaData.offset, mediaData.end), head.length);
  return { bytes: output, moved: true, removedMetadataBytes };
}

// v24: الجزء اللي يبني بداية الملف (ftyp + moov + free). `source` يحتوي ftyp و moov
// فقط أو الملف كامل؛ `mediaData` دايماً بمكانه وحجمه الحقيقي في الملف الأصلي.
function buildFrontMovieHead(source, view, ftyp, movie, mediaData) {
  const movieBoxes = readBoxes(view, movie.dataOffset, movie.end);
  const retained = movieBoxes.filter(box => box.type !== 'meta' && box.type !== 'udta');
  const userData = createToolUserData();
  const movieSize = 8 + retained.reduce((total, box) => total + box.size, 0) + userData.length;
  if (movieSize > 0xffff_ffff) throw new Error('Movie metadata is too large.');
  const rebuiltMovie = new Uint8Array(movieSize);
  const rebuiltView = new DataView(rebuiltMovie.buffer);
  rebuiltView.setUint32(0, movieSize);
  writeFourCC(rebuiltMovie, 4, 'moov');
  let destination = 8;
  for (const box of retained) {
    rebuiltMovie.set(source.subarray(box.offset, box.end), destination);
    destination += box.size;
  }
  rebuiltMovie.set(userData, destination);

  const free = new Uint8Array(8);
  new DataView(free.buffer).setUint32(0, 8);
  writeFourCC(free, 4, 'free');
  const newMediaDataOffset = ftyp.size + rebuiltMovie.length + free.length + mediaData.headerSize;
  const offsetChange = newMediaDataOffset - mediaData.dataOffset;
  if (!Number.isSafeInteger(offsetChange)) throw new Error('MP4 media offset is too large.');

  const rebuiltMovieView = new DataView(rebuiltMovie.buffer);
  const rebuiltTop = readBoxes(rebuiltMovieView, 0, rebuiltMovie.length);
  const rebuiltMovieBox = child(rebuiltTop, 'moov');
  if (!rebuiltMovieBox) throw new Error('Rebuilt movie is invalid.');
  for (const track of locateTracks(rebuiltMovieView, rebuiltMovieBox)) {
    for (const table of track.chunkBoxes) {
      for (const entry of readChunkTable(rebuiltMovieView, table)) {
        const value = entry.value >= mediaData.dataOffset && entry.value < mediaData.end
          ? entry.value + offsetChange
          : entry.value;
        if (value < 0 || !Number.isSafeInteger(value)) throw new Error('MP4 chunk offset is invalid.');
        if (table.type === 'co64') {
          rebuiltMovieView.setUint32(entry.offset, Math.floor(value / FOUR_GB));
          rebuiltMovieView.setUint32(entry.offset + 4, value % FOUR_GB);
        } else rebuiltMovieView.setUint32(entry.offset, value);
      }
    }
  }

  const head = new Uint8Array(ftyp.size + rebuiltMovie.length + free.length);
  head.set(source.subarray(ftyp.offset, ftyp.end));
  head.set(rebuiltMovie, ftyp.size);
  head.set(free, ftyp.size + rebuiltMovie.length);
  return { head, removedMetadataBytes: movie.size - rebuiltMovie.length };
}

// v24: نفس تجهيز الآيفون المباشر بالضبط، بس بدون تحميل الفيديو كامل في الذاكرة.
// نقرأ من الملف رأسه وفهرسه (moov) فقط، ونبني بداية الملف الجديد، وبيانات الصورة
// والصوت تنضاف كقطع من الملف الأصلي نفسه. الناتج نفس ناتج الطريقة القديمة بايت ببايت.
const LEAN_MAX_MOVIE = 64 * 1024 * 1024;
const REFERENCE_PADDING = new Uint8Array([0xa0, 0xa0, 0x00, 0x40, 0x01, 0x28, 0x00, 0x64, 0x00, 0x00, 0x03, 0x50, 0x00, 0x00, 0x38]);

async function readFileRange(file, start, end) {
  return new Uint8Array(await file.slice(start, end).arrayBuffer());
}

async function scanTopLevelBoxes(file) {
  const boxes = [];
  const end = file.size;
  let cursor = 0;
  while (cursor + 8 <= end) {
    if (boxes.length >= 64) return null;
    const header = await readFileRange(file, cursor, Math.min(end, cursor + 16));
    const view = new DataView(header.buffer);
    let size = view.getUint32(0);
    const type = ascii(view, 4, 4);
    let headerSize = 8;
    if (size === 1) {
      if (header.length < 16) return null;
      size = view.getUint32(8) * FOUR_GB + view.getUint32(12);
      headerSize = 16;
    } else if (size === 0) {
      size = end - cursor;
    }
    if (!Number.isSafeInteger(size) || size < headerSize || cursor + size > end) return null;
    boxes.push({ type, offset: cursor, size, headerSize, dataOffset: cursor + headerSize, end: cursor + size });
    cursor += size;
  }
  return cursor === end ? boxes : null;
}

function emptyMediaDataBox(headerSize) {
  const box = new Uint8Array(headerSize);
  const view = new DataView(box.buffer);
  writeFourCC(box, 4, 'mdat');
  if (headerSize === 16) { view.setUint32(0, 1); view.setUint32(12, 16); } else view.setUint32(0, 8);
  return box;
}

// v27: نفس ترتيب ملف المحرك بالضبط (normalizeMp4ForMobileUpload ثم applyReferenceAacTail)،
// بس نشتغل على بداية الملف (moov) بدل ما ننسخ الفيديو كامل كذا مرة. بيانات الصورة
// والصوت تبقى في نفس مصفوفة المحرك، ونعدّل آخر 4 عينات صوت في مكانها.
// يرجّع null إذا شكل الملف غير معتاد، وقتها تشتغل الطريقة القديمة كما هي.
export function prepareEngineOutput(rawBytes, { reference = false } = {}) {
  const view = new DataView(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength);
  let topLevel;
  try { topLevel = readBoxes(view, 0, rawBytes.length); } catch { return null; }
  const mediaBoxes = topLevel.filter(box => box.type === 'mdat');
  const movie = child(topLevel, 'moov');
  const mediaData = mediaBoxes[0];
  if (mediaBoxes.length !== 1 || !movie || movie.offset > mediaData.offset || mediaData.end !== rawBytes.length) return null;

  const proxy = new Uint8Array(mediaData.offset + mediaData.headerSize);
  proxy.set(rawBytes.subarray(0, mediaData.offset));
  proxy.set(emptyMediaDataBox(mediaData.headerSize), mediaData.offset);
  const normalized = normalizeMp4ForMobileUpload(proxy);
  if (!normalized.standardContainer) return { standardContainer: false };
  const shaped = normalized.bytes;
  const head = shaped.slice(0, shaped.length - mediaData.headerSize);
  const finalDataOffset = head.length + mediaData.headerSize;
  const finalEnd = head.length + mediaData.size;
  const payload = rawBytes.subarray(mediaData.dataOffset);

  if (reference) {
    const shapedView = new DataView(shaped.buffer, shaped.byteOffset, shaped.byteLength);
    const finalMovie = child(readBoxes(shapedView, 0, shaped.length), 'moov');
    const audio = finalMovie && locateTracks(shapedView, finalMovie).find(track => track.handlerType === 'soun');
    if (!finalMovie || !audio) throw new Error('AAC compatibility profile requires an MP4 with audio.');
    const samples = locateAudioSamples(shapedView, audio);
    if (samples.length < 4) throw new Error('The audio track is too short for this compatibility profile.');
    for (const sample of samples.slice(-4)) {
      if (!sample.size || sample.offset < finalDataOffset || sample.offset + sample.size > finalEnd) throw new Error('Final AAC samples are not safe to patch.');
      const at = sample.offset - finalDataOffset;
      payload.fill(0, at, at + sample.size);
      payload.set(REFERENCE_PADDING.subarray(0, sample.size), at);
    }
  }
  const mediaHeader = rawBytes.slice(mediaData.offset, mediaData.dataOffset);
  return { blob: new Blob([head, mediaHeader, payload], { type: 'video/mp4' }), standardContainer: true };
}

// يرجّع null إذا الملف مو من نوع التجهيز المباشر (أو فيه شي غير معتاد)، وقتها
// تشتغل الطريقة القديمة كما هي.
export async function prepareAppleMobileFile(file, { reference = false } = {}) {
  const topLevel = await scanTopLevelBoxes(file);
  if (!topLevel) return null;
  const ftyp = child(topLevel, 'ftyp');
  const movie = child(topLevel, 'moov');
  const mediaData = child(topLevel, 'mdat');
  // v27: نفس شروط الطريقة القديمة بالضبط؛ لو ما انطبقت، الملف أصلاً مو من نوع التجهيز المباشر.
  if (!ftyp || !movie || !mediaData || ftyp.offset !== 0 || movie.offset <= mediaData.offset || movie.end !== file.size) return { standardContainer: false };
  if (topLevel.filter(box => box.type === 'mdat' || box.type === 'moov').length !== 2) return null;
  if (movie.size > LEAN_MAX_MOVIE || ftyp.size > 4096) return null;

  const [ftypBytes, movieBytes, mediaHeader] = await Promise.all([
    readFileRange(file, ftyp.offset, ftyp.end),
    readFileRange(file, movie.offset, movie.end),
    readFileRange(file, mediaData.offset, mediaData.dataOffset),
  ]);
  const proxy = new Uint8Array(ftypBytes.length + movieBytes.length);
  proxy.set(ftypBytes);
  proxy.set(movieBytes, ftypBytes.length);
  const proxyView = new DataView(proxy.buffer);
  const [proxyFtyp, proxyMovie] = readBoxes(proxyView, 0, proxy.length);
  if (proxyFtyp?.type !== 'ftyp' || proxyMovie?.type !== 'moov') return null;
  if (!isDirectAppleMobileSource(proxyView, proxyMovie)) return { standardContainer: false };

  const { head } = buildFrontMovieHead(proxy, proxyView, proxyFtyp, proxyMovie, mediaData);
  const moved = new Uint8Array(head.length + mediaData.headerSize);
  moved.set(head);
  moved.set(emptyMediaDataBox(mediaData.headerSize), head.length);
  const audio = normalizeBrowserAudioEntry(moved);
  if (!hasStandardQuickTimeLayout(audio.bytes)) return { standardContainer: false };
  const finalHead = audio.bytes.slice(0, audio.bytes.length - mediaData.headerSize);

  const finalDataOffset = finalHead.length + mediaData.headerSize;
  const finalEnd = finalHead.length + mediaData.size;
  const patches = [];
  if (reference) {
    const view = new DataView(audio.bytes.buffer, audio.bytes.byteOffset, audio.bytes.byteLength);
    const finalMovie = child(readBoxes(view, 0, audio.bytes.length), 'moov');
    const track = finalMovie && locateTracks(view, finalMovie).find(item => item.handlerType === 'soun');
    if (!finalMovie || !track) throw new Error('AAC compatibility profile requires an MP4 with audio.');
    const samples = locateAudioSamples(view, track);
    if (samples.length < 4) throw new Error('The audio track is too short for this compatibility profile.');
    for (const sample of samples.slice(-4)) {
      if (!sample.size || sample.offset < finalDataOffset || sample.offset + sample.size > finalEnd) throw new Error('Final AAC samples are not safe to patch.');
      const bytes = new Uint8Array(sample.size);
      bytes.set(REFERENCE_PADDING.subarray(0, sample.size));
      patches.push({ offset: sample.offset, bytes });
    }
    patches.sort((a, b) => a.offset - b.offset);
  }

  const parts = [finalHead, mediaHeader];
  const toSource = offset => offset - finalDataOffset + mediaData.dataOffset;
  let cursor = mediaData.dataOffset;
  for (const patch of patches) {
    const start = toSource(patch.offset);
    // عيّنات متداخلة ما تصير في ملفات الكاميرا؛ لو صارت نخلي الطريقة القديمة تتعامل معها.
    if (start < cursor) return null;
    if (start > cursor) parts.push(file.slice(cursor, start));
    parts.push(patch.bytes);
    cursor = start + patch.bytes.length;
  }
  if (cursor < mediaData.end) parts.push(file.slice(cursor, mediaData.end));
  const blob = new Blob(parts, { type: 'video/mp4' });
  if (blob.size !== finalEnd) throw new Error('Prepared file size is inconsistent.');
  return { blob, standardContainer: true, audioNormalized: audio.normalized, patchedSamples: patches.length };
}

// Fast-start local profile for compatible iPhone MOV sources. It preserves
// every video and auxiliary data sample, so HDR / motion metadata remains in
// the same track layout as the camera file.
export function prepareAppleMobileSource(sourceBytes) {
  const moved = moveAppleMovieToFront(sourceBytes);
  if (!moved.moved) return { bytes: moved.bytes, normalized: false, standardContainer: false };
  const audio = normalizeBrowserAudioEntry(moved.bytes);
  return {
    bytes: audio.bytes,
    normalized: true,
    audioNormalized: audio.normalized,
    standardContainer: hasStandardQuickTimeLayout(audio.bytes),
  };
}

// Use a compact movie/video clock (600 ticks/second) for the delivered MOV.
// It represents the exact same timestamps as FFmpeg's larger clocks, but keeps
// the QuickTime timing tables consistent with the mobile delivery profile.
function normalizeMovieTimescale(sourceBytes) {
  const bytes = new Uint8Array(sourceBytes instanceof Uint8Array ? sourceBytes : new Uint8Array(sourceBytes));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const topLevel = readBoxes(view, 0, bytes.length);
  const movie = child(topLevel, 'moov');
  if (!movie) return bytes;
  const movieBoxes = readBoxes(view, movie.dataOffset, movie.end);
  const movieHeader = child(movieBoxes, 'mvhd');
  if (!movieHeader || movieHeader.dataOffset + 20 > movieHeader.end || view.getUint8(movieHeader.dataOffset) !== 0) return bytes;
  const oldMovieScale = view.getUint32(movieHeader.dataOffset + 12);
  if (!oldMovieScale) return bytes;
  const targetScale = 600;
  const scale = value => Math.max(0, Math.min(0xffff_ffff, Math.round(value * targetScale / oldMovieScale)));
  view.setUint32(movieHeader.dataOffset + 12, targetScale);
  view.setUint32(movieHeader.dataOffset + 16, scale(view.getUint32(movieHeader.dataOffset + 16)));

  for (const track of movieBoxes.filter(box => box.type === 'trak')) {
    const trackBoxes = readBoxes(view, track.dataOffset, track.end);
    const trackHeader = child(trackBoxes, 'tkhd');
    const media = child(trackBoxes, 'mdia');
    if (!trackHeader || !media || trackHeader.dataOffset + 24 > trackHeader.end || view.getUint8(trackHeader.dataOffset) !== 0) continue;
    view.setUint32(trackHeader.dataOffset + 20, scale(view.getUint32(trackHeader.dataOffset + 20)));
    const mediaBoxes = readBoxes(view, media.dataOffset, media.end);
    const mediaHeader = child(mediaBoxes, 'mdhd');
    const handler = child(mediaBoxes, 'hdlr');
    // v2: the video media clock changes, so every value counted in that clock
    // must change with it: stts deltas, ctts composition offsets (B-frames),
    // cslg, and the edit list's media_time. Before v2 only stts was rescaled,
    // which broke the timing of any non-iPhone source that uses B-frames.
    let mediaScaleFrom = 0;
    const rescaleMedia = value => Math.round(value * targetScale / mediaScaleFrom);
    if (mediaHeader && handler && mediaHeader.dataOffset + 20 <= mediaHeader.end && view.getUint8(mediaHeader.dataOffset) === 0 && ascii(view, handler.dataOffset + 8, 4) === 'vide') {
      const oldVideoScale = view.getUint32(mediaHeader.dataOffset + 12);
      if (oldVideoScale) {
        const duration = view.getUint32(mediaHeader.dataOffset + 16);
        view.setUint32(mediaHeader.dataOffset + 12, targetScale);
        view.setUint32(mediaHeader.dataOffset + 16, Math.max(0, Math.min(0xffff_ffff, Math.round(duration * targetScale / oldVideoScale))));
        const mediaInfo = child(mediaBoxes, 'minf');
        const sampleTable = mediaInfo && child(readBoxes(view, mediaInfo.dataOffset, mediaInfo.end), 'stbl');
        const sampleBoxes = sampleTable ? readBoxes(view, sampleTable.dataOffset, sampleTable.end) : [];
        const timeToSample = child(sampleBoxes, 'stts');
        if (!timeToSample || timeToSample.dataOffset + 8 > timeToSample.end) return bytes;
        const entries = view.getUint32(timeToSample.dataOffset + 4);
        for (let index = 0, offset = timeToSample.dataOffset + 8; index < entries && offset + 8 <= timeToSample.end; index += 1, offset += 8) {
          const delta = view.getUint32(offset + 4);
          view.setUint32(offset + 4, Math.max(1, Math.min(0xffff_ffff, Math.round(delta * targetScale / oldVideoScale))));
        }
        mediaScaleFrom = oldVideoScale;
        const compositionOffsets = child(sampleBoxes, 'ctts');
        if (compositionOffsets && compositionOffsets.dataOffset + 8 <= compositionOffsets.end) {
          const signed = view.getUint8(compositionOffsets.dataOffset) === 1;
          const count = view.getUint32(compositionOffsets.dataOffset + 4);
          for (let index = 0, offset = compositionOffsets.dataOffset + 8; index < count && offset + 8 <= compositionOffsets.end; index += 1, offset += 8) {
            if (signed) view.setInt32(offset + 4, rescaleMedia(view.getInt32(offset + 4)));
            else view.setUint32(offset + 4, Math.max(0, Math.min(0xffff_ffff, rescaleMedia(view.getUint32(offset + 4)))));
          }
        }
        const compositionShift = child(sampleBoxes, 'cslg');
        if (compositionShift && compositionShift.dataOffset + 24 <= compositionShift.end && view.getUint8(compositionShift.dataOffset) === 0) {
          for (let field = 0; field < 5; field += 1) {
            const at = compositionShift.dataOffset + 4 + field * 4;
            view.setInt32(at, rescaleMedia(view.getInt32(at)));
          }
        }
      }
    }
    const edits = child(trackBoxes, 'edts');
    if (!edits) continue;
    const editList = child(readBoxes(view, edits.dataOffset, edits.end), 'elst');
    if (!editList || editList.dataOffset + 8 > editList.end || view.getUint8(editList.dataOffset) !== 0) continue;
    const entries = view.getUint32(editList.dataOffset + 4);
    for (let index = 0, offset = editList.dataOffset + 8; index < entries && offset + 12 <= editList.end; index += 1, offset += 12) {
      view.setUint32(offset, scale(view.getUint32(offset)));
      const mediaTime = view.getInt32(offset + 4);
      if (mediaScaleFrom && mediaTime > 0) view.setInt32(offset + 4, rescaleMedia(mediaTime));
    }
  }
  return bytes;
}

/**
 * Remove only a leading HEVC prefix-SEI NAL from a FFmpeg-produced MP4/MOV.
 * This is a container compatibility normalization, not an image enhancement.
 */
export function normalizeLeadingHevcPrefixSei(sourceBytes) {
  const source = sourceBytes instanceof Uint8Array ? sourceBytes : new Uint8Array(sourceBytes);
  const view = new DataView(source.buffer, source.byteOffset, source.byteLength);
  const topLevel = readBoxes(view, 0, source.byteLength);
  const movie = child(topLevel, 'moov');
  const mediaData = child(topLevel, 'mdat');
  if (!movie || !mediaData || mediaData.size === 1) return { bytes: source, normalized: false };

  const tracks = locateTracks(view, movie);
  const video = tracks.find(track => track.handlerType === 'vide');
  if (!video?.sampleSizes || video.chunkBoxes.length === 0) return { bytes: source, normalized: false };

  const sampleSizeBox = video.sampleSizes;
  if (sampleSizeBox.dataOffset + 12 > sampleSizeBox.end) return { bytes: source, normalized: false };
  const fixedSampleSize = view.getUint32(sampleSizeBox.dataOffset + 4);
  const sampleCount = view.getUint32(sampleSizeBox.dataOffset + 8);
  const firstSampleSizeOffset = sampleSizeBox.dataOffset + 12;
  if (fixedSampleSize !== 0 || sampleCount === 0 || firstSampleSizeOffset + 4 > sampleSizeBox.end) return { bytes: source, normalized: false };

  const videoChunks = video.chunkBoxes.flatMap(box => readChunkTable(view, box));
  if (videoChunks.length === 0) return { bytes: source, normalized: false };
  const firstVideoOffset = videoChunks[0].value;
  const firstSampleSize = view.getUint32(firstSampleSizeOffset);
  if (firstVideoOffset < mediaData.dataOffset || firstVideoOffset + 6 > mediaData.end || firstSampleSize < 6) return { bytes: source, normalized: false };

  const nalLength = view.getUint32(firstVideoOffset);
  const nalType = (view.getUint8(firstVideoOffset + 4) >> 1) & 0x3f;
  const removeLength = 4 + nalLength;
  if (nalType !== 39 || removeLength >= firstSampleSize || firstVideoOffset + removeLength > mediaData.end) return { bytes: source, normalized: false };

  const bytes = new Uint8Array(source);
  const outputView = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  outputView.setUint32(mediaData.offset, mediaData.size - removeLength);
  outputView.setUint32(firstSampleSizeOffset, firstSampleSize - removeLength);

  for (const track of tracks) for (const table of track.chunkBoxes) for (const entry of readChunkTable(outputView, table)) {
    if (entry.value <= firstVideoOffset) continue;
    const adjusted = entry.value - removeLength;
    if (table.type === 'co64') {
      outputView.setUint32(entry.offset, Math.floor(adjusted / FOUR_GB));
      outputView.setUint32(entry.offset + 4, adjusted % FOUR_GB);
    } else outputView.setUint32(entry.offset, adjusted);
  }

  const normalized = new Uint8Array(bytes.length - removeLength);
  normalized.set(bytes.subarray(0, firstVideoOffset));
  normalized.set(bytes.subarray(firstVideoOffset + removeLength), firstVideoOffset);
  return { bytes: normalized, normalized: true, removedBytes: removeLength };
}

export function normalizeMp4ForMobileUpload(sourceBytes) {
  const audio = normalizeBrowserAudioEntry(sourceBytes);
  const metadata = addStandardToolMetadata(audio.bytes);
  const timing = normalizeMovieTimescale(metadata.bytes);
  return {
    bytes: timing,
    normalized: audio.normalized || metadata.normalized,
    audioNormalized: audio.normalized,
    videoNormalized: false,
    standardContainer: hasStandardQuickTimeLayout(timing)
  };
}
