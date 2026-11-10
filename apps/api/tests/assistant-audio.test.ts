import { describe, expect, it } from 'vitest';
import { audioDuration } from '../src/assistant-audio.js';

function liveWebm(clusterCount: number) {
  // Chromium's streaming Segment/Clusters have unknown sizes; later Clusters are siblings.
  const header = Buffer.from(
    '1a45dfa39f4286810142f7810142f2810442f381084282847765626d42878104428581021853806701ffffffffffffff1549a966992ad7b1830f42404d80864368726f6d655741864368726f6d651654ae6bbfaebdd7810173c587deb6300bb2dab38381028686415f4f50555363a2934f707573486561640102000080bb0000000000e18db584473b80009f810262648120',
    'hex',
  );
  return Buffer.concat([
    header,
    ...Array.from({ length: clusterCount }, (_, index) => {
      const timestamp = Buffer.alloc(2);
      timestamp.writeUInt16BE(index * 1000);
      return Buffer.concat([
        Buffer.from('1f43b67501ffffffffffffffe782', 'hex'),
        timestamp,
        Buffer.from('a38781000080f8fffe', 'hex'),
      ]);
    }),
  ]);
}

describe('streaming browser audio duration', () => {
  it('still rejects genuinely excessive container nesting', () => {
    let nested = Buffer.from('2ad7b1830f4240', 'hex');
    for (let index = 0; index < 10; index++)
      nested = Buffer.concat([
        Buffer.from('1549a966', 'hex'),
        Buffer.from([0x80 | nested.length]),
        nested,
      ]);
    expect(() =>
      audioDuration(Buffer.concat([Buffer.from('1a45dfa380', 'hex'), nested]), 'audio/webm'),
    ).toThrow('invalid_webm_depth');
  });
  it('accepts many sibling unknown-size Clusters without treating them as nested', () => {
    expect(audioDuration(liveWebm(20), 'audio/webm')).toBeCloseTo(19.12);
  });
  it('still rejects recordings beyond the server duration bound', () => {
    const bytes = liveWebm(2);
    const timestampOffset = bytes.lastIndexOf(Buffer.from('e782', 'hex')) + 2;
    bytes.writeUInt16BE(65000, timestampOffset);
    // Scale changes to 2 ms, making the final frame exceed two minutes.
    const scaleOffset = bytes.indexOf(Buffer.from('2ad7b183', 'hex')) + 4;
    bytes.writeUIntBE(2_000_000, scaleOffset, 3);
    expect(() => audioDuration(bytes, 'audio/webm')).toThrow('invalid_audio_duration');
  });
});
