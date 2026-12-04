import type { MediaSource } from './types';

export function hlsFallbackIndex(current: MediaSource, sources: MediaSource[], canPlay: (type: string) => string): number {
  if (current.nativeHls) return -1;
  return sources.findIndex(source => source.nativeHls && Boolean(canPlay(source.type)));
}
