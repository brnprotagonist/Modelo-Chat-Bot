export const MAX_AUDIO_BYTES = 4 * 1024 * 1024;
export const MAX_AUDIO_SECONDS = 120;

// Read container timing server-side; a client duration is never a cost/security boundary.
export function audioDuration(bytes: Buffer, mimeType: string): number {
  if (!bytes.length || bytes.length > MAX_AUDIO_BYTES) throw new Error('invalid_audio_size');
  let seconds = NaN;
  if (mimeType === 'audio/wav' || mimeType === 'audio/x-wav') {
    if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE')
      throw new Error('invalid_wav');
    let rate = 0,
      size = 0;
    for (let i = 12; i + 8 <= bytes.length;) {
      const length = bytes.readUInt32LE(i + 4),
        tag = bytes.toString('ascii', i, i + 4);
      if (i + 8 + length > bytes.length) throw new Error('truncated_wav');
      if (tag === 'fmt ' && length >= 16) {
        if (![1, 3].includes(bytes.readUInt16LE(i + 8))) throw new Error('unsupported_wav_codec');
        rate = bytes.readUInt32LE(i + 16);
        const channels = bytes.readUInt16LE(i + 10),
          sampleRate = bytes.readUInt32LE(i + 12),
          alignment = bytes.readUInt16LE(i + 20),
          bits = bytes.readUInt16LE(i + 22);
        if (
          ![1, 2].includes(channels) ||
          ![8, 16, 24, 32].includes(bits) ||
          sampleRate < 8000 ||
          sampleRate > 96000 ||
          alignment !== (channels * bits) / 8 ||
          rate !== sampleRate * alignment
        )
          throw new Error('invalid_wav_rate');
      }
      if (tag === 'data') size += length;
      i += 8 + length + (length % 2);
    }
    seconds = size / rate;
  } else if (mimeType === 'audio/ogg') {
    let granule = 0,
      pages = 0;
    if (!bytes.includes(Buffer.from('OpusHead'))) throw new Error('unsupported_ogg_codec');
    for (let i = 0; i < bytes.length;) {
      if (i + 27 > bytes.length || bytes.toString('ascii', i, i + 4) !== 'OggS')
        throw new Error('invalid_ogg');
      const segments = bytes[i + 26]!;
      if (i + 27 + segments > bytes.length) throw new Error('truncated_ogg');
      const size = bytes.subarray(i + 27, i + 27 + segments).reduce((a, b) => a + b, 0);
      const raw = bytes.readBigUInt64LE(i + 6);
      if (raw !== 0xffffffffffffffffn) granule = Math.max(granule, Number(raw));
      i += 27 + segments + size;
      if (i > bytes.length) throw new Error('truncated_ogg');
      pages++;
    }
    if (pages) seconds = granule / 48000;
  } else if (mimeType === 'audio/webm') {
    if (bytes.readUInt32BE(0) !== 0x1a45dfa3) throw new Error('invalid_webm');
    let scale = 1_000_000,
      duration = 0,
      latest = -1;
    const vint = (offset: number, strip: boolean) => {
      const first = bytes[offset];
      if (!first) throw new Error('invalid_webm_vint');
      let n = 1,
        mask = 128;
      while (!(first & mask) && n <= 8) {
        mask >>= 1;
        n++;
      }
      if (n > 8 || offset + n > bytes.length) throw new Error('invalid_webm_vint');
      let value = strip ? first & (mask - 1) : first;
      for (let j = 1; j < n; j++) value = value * 256 + bytes[offset + j]!;
      return { n, value, unknown: strip && value === 2 ** (7 * n) - 1 };
    };
    const scan = (
      start: number,
      end: number,
      depth: number,
      timestamp = 0,
      parent = 0,
      unknownParent = false,
    ): number => {
      if (depth > 8) throw new Error('invalid_webm_depth');
      for (let i = start; i < end;) {
        const id = vint(i, false),
          size = vint(i + id.n, true),
          begin = i + id.n + size.n;
        // Unknown-size streaming Clusters end at the next sibling Cluster.
        if (parent === 0x1f43b675 && id.value === 0x1f43b675) {
          if (!unknownParent) throw new Error('invalid_webm_cluster');
          return i;
        }
        if (size.unknown && ![0x18538067, 0x1f43b675].includes(id.value))
          throw new Error('invalid_webm_unknown_size');
        const stop = size.unknown ? end : begin + size.value;
        if (stop > end || stop < begin) throw new Error('truncated_webm');
        const uint = () => {
          let v = 0;
          if (stop - begin > 8) throw new Error('invalid_webm_integer');
          for (let j = begin; j < stop; j++) v = v * 256 + bytes[j]!;
          return v;
        };
        if (id.value === 0x2ad7b1) scale = uint();
        if (id.value === 0x4489)
          duration =
            stop - begin === 8
              ? bytes.readDoubleBE(begin)
              : stop - begin === 4
                ? bytes.readFloatBE(begin)
                : NaN;
        if (id.value === 0xe7) timestamp = uint();
        if (id.value === 0xa3 || id.value === 0xa1) {
          const track = vint(begin, true);
          if (begin + track.n + 3 > stop) throw new Error('invalid_webm_block');
          const blockTime = bytes.readInt16BE(begin + track.n);
          // Lacing can pack many frames. Reserve the maximum possible Opus duration.
          const padding = bytes[begin + track.n + 2]! & 6 ? 30_720 : 120;
          latest = Math.max(latest, timestamp + blockTime + padding);
        }
        i = [0x18538067, 0x1549a966, 0x1f43b675, 0xa0].includes(id.value)
          ? scan(begin, stop, depth + 1, timestamp, id.value, size.unknown)
          : stop;
      }
      return end;
    };
    scan(0, bytes.length, 0);
    seconds = (Math.max(duration, latest) * scale) / 1e9;
  } else if (mimeType === 'audio/mp4') {
    const scan = (start: number, end: number, depth: number) => {
      if (depth > 5) throw new Error('invalid_mp4_depth');
      for (let i = start; i + 8 <= end;) {
        const size = bytes.readUInt32BE(i),
          tag = bytes.toString('ascii', i + 4, i + 8);
        if (size < 8 || i + size > end) throw new Error('invalid_mp4_box');
        if (['moov', 'trak', 'mdia'].includes(tag)) scan(i + 8, i + size, depth + 1);
        if (tag === 'mvhd' || tag === 'mdhd') {
          const v1 = bytes[i + 8] === 1,
            offset = i + (v1 ? 28 : 20);
          if (offset + (v1 ? 12 : 8) > i + size) throw new Error('truncated_mp4');
          const scale = bytes.readUInt32BE(offset);
          const trackSeconds =
            (v1 ? Number(bytes.readBigUInt64BE(offset + 4)) : bytes.readUInt32BE(offset + 4)) /
            scale;
          seconds = Number.isNaN(seconds) ? trackSeconds : Math.max(seconds, trackSeconds);
        }
        i += size;
      }
    };
    scan(0, bytes.length, 0);
  }
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > MAX_AUDIO_SECONDS)
    throw new Error('invalid_audio_duration');
  return seconds;
}
