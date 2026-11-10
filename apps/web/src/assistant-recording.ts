const SAMPLE_RATE = 16_000;
export const MAX_RECORDING_SECONDS = 120;

export function recordedPcmToWav(channels: Float32Array[], sampleRate = SAMPLE_RATE) {
  const length = channels[0]?.length ?? 0;
  if (
    !length ||
    !channels.length ||
    channels.some((channel) => channel.length !== length) ||
    sampleRate !== SAMPLE_RATE ||
    length / sampleRate > MAX_RECORDING_SECONDS
  )
    throw new Error('invalid_recording');
  const bytes = new ArrayBuffer(44 + length * 2);
  const view = new DataView(bytes);
  const tag = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index++)
      view.setUint8(offset + index, value.charCodeAt(index));
  };
  tag(0, 'RIFF');
  view.setUint32(4, bytes.byteLength - 8, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, length * 2, true);
  for (let index = 0; index < length; index++) {
    let value = 0;
    for (const channel of channels) value += channel[index]!;
    value /= channels.length;
    if (!Number.isFinite(value)) throw new Error('invalid_recording_sample');
    const sample = Math.max(-1, Math.min(1, value));
    view.setInt16(44 + index * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
  }
  return { blob: new Blob([bytes], { type: 'audio/wav' }), durationSeconds: length / sampleRate };
}

export async function prepareRecordedAudio(blob: Blob) {
  // Decode the browser's completed recording locally; the server still validates PCM timing.
  const decoder = new OfflineAudioContext(1, 1, SAMPLE_RATE);
  const decoded = await decoder.decodeAudioData(await blob.arrayBuffer());
  return recordedPcmToWav(
    Array.from({ length: decoded.numberOfChannels }, (_, index) => decoded.getChannelData(index)),
  );
}
