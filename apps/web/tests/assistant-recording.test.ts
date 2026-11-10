import { describe, expect, it } from 'vitest';
import { recordedPcmToWav } from '../src/assistant-recording.js';
import { audioDuration } from '../../api/src/assistant-audio.js';

describe('recorded audio transport', () => {
  it('preserves voice samples in mono PCM accepted by independent server validation', async () => {
    const { blob, durationSeconds } = recordedPcmToWav([new Float32Array([1, -1, 0.5, 0])]);
    const bytes = Buffer.from(await blob.arrayBuffer());
    expect(blob.type).toBe('audio/wav');
    expect(audioDuration(bytes, blob.type)).toBe(durationSeconds);
    expect(bytes.readInt16LE(44)).toBe(32767);
    expect(bytes.readInt16LE(46)).toBe(-32768);
    expect(bytes.readInt16LE(48)).toBe(16384);
  });
  it('fits the full supported two minutes below the existing byte limit', async () => {
    const { blob } = recordedPcmToWav([new Float32Array(120 * 16000)]);
    expect(blob.size).toBeLessThan(4 * 1024 * 1024);
    expect(audioDuration(Buffer.from(await blob.arrayBuffer()), 'audio/wav')).toBe(120);
  });
  it('rejects empty, inconsistent, nonfinite and excessive samples before upload', () => {
    expect(() => recordedPcmToWav([])).toThrow();
    expect(() => recordedPcmToWav([new Float32Array(1), new Float32Array(2)])).toThrow();
    expect(() => recordedPcmToWav([new Float32Array([NaN])])).toThrow();
    expect(() => recordedPcmToWav([new Float32Array(120 * 16000 + 1)])).toThrow();
  });
});
