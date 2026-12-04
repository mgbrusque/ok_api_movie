import { describe, expect, it } from 'vitest';
import { hlsFallbackIndex } from './playbackRecovery';
import type { MediaSource } from './types';

const mp4: MediaSource = { url: 'https://video.okcdn.ru/movie.mp4', type: 'video/mp4', label: 'HD', height: 720, nativeHls: false };
const hls: MediaSource = { url: 'https://video.okcdn.ru/movie.m3u8', type: 'application/vnd.apple.mpegurl', label: 'Automática', height: 0, nativeHls: true };
describe('recovering a failed MP4', () => {
  it('uses an available HLS source only on devices that support it', () => {
    expect(hlsFallbackIndex(mp4, [mp4, hls], () => 'maybe')).toBe(1);
    expect(hlsFallbackIndex(mp4, [mp4, hls], () => '')).toBe(-1);
    expect(hlsFallbackIndex(mp4, [mp4], () => 'probably')).toBe(-1);
  });
  it('stops after HLS fails instead of retrying in a loop', () => {
    expect(hlsFallbackIndex(hls, [mp4, hls], () => 'probably')).toBe(-1);
  });
});
