import { describe, expect, it } from 'vitest';
import { detectPushPlatform } from '../src/notifications-client';

const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const IPHONE_CHROME =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0.6099.119 Mobile/15E148 Safari/604.1';
const IPHONE_FIREFOX =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/121.0 Mobile/15E148 Safari/605.1.15';
const IPADOS_SAFARI =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
const ANDROID_CHROME =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const ANDROID_SAMSUNG =
  'Mozilla/5.0 (Linux; Android 14; SM-G991B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36';
const DESKTOP_CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const DESKTOP_MAC_SAFARI =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';

describe('detectPushPlatform', () => {
  it('reconhece iPhone Safari', () => {
    expect(detectPushPlatform(IPHONE_SAFARI, 5, false)).toBe('ios-safari');
  });

  it('reconhece iPhone Chrome (CriOS)', () => {
    expect(detectPushPlatform(IPHONE_CHROME, 5, false)).toBe('ios-chrome');
  });

  it('reconhece iPhone Firefox (FxiOS)', () => {
    expect(detectPushPlatform(IPHONE_FIREFOX, 5, false)).toBe('ios-other-browser');
  });

  it('reconhece iPadOS Safari pelo Macintosh com toque', () => {
    expect(detectPushPlatform(IPADOS_SAFARI, 5, false)).toBe('ios-safari');
  });

  it('reconhece iPhone standalone', () => {
    expect(detectPushPlatform(IPHONE_SAFARI, 5, true)).toBe('ios-standalone');
  });

  it('reconhece Android Chrome', () => {
    expect(detectPushPlatform(ANDROID_CHROME, 5, false)).toBe('android');
  });

  it('reconhece Samsung Internet como android', () => {
    expect(detectPushPlatform(ANDROID_SAMSUNG, 5, false)).toBe('android');
  });

  it('reconhece desktop Chrome', () => {
    expect(detectPushPlatform(DESKTOP_CHROME, 0, false)).toBe('desktop');
  });

  it('Mac Safari sem toque é desktop', () => {
    expect(detectPushPlatform(DESKTOP_MAC_SAFARI, 0, false)).toBe('desktop');
  });
});
