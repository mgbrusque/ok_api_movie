import type { Duration, MovieDetails, Playback, SearchPage } from './types';
import { nativePlayback } from './webos';

const detailCache = new Map<string, MovieDetails>();

async function json<T>(url: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(url, { ...options, credentials: 'omit' });
  let data;
  try { data = await response.json(); }
  catch { throw new Error('O serviço não respondeu como esperado. Tente novamente.'); }
  if (!response.ok) throw new Error(data.error || 'Não foi possível concluir. Tente novamente.');
  return data as T;
}
export function search(query: string, offset: number, duration: Duration, signal: AbortSignal) {
  return json<SearchPage>('/api/tv/search', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, offset, duration }), signal
  });
}
export function playback(id: string, signal: AbortSignal) {
  return nativePlayback(id, signal) || json<Playback>(`/api/tv/playback/${encodeURIComponent(id)}`, { signal });
}

export async function details(title: string, signal: AbortSignal) {
  const key = title.slice(0, 500);
  const cached = detailCache.get(key);
  if (cached) return cached;
  const result = await json<MovieDetails>('/api/tv/details', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: key }), signal,
  });
  if (!signal.aborted && !result.empty) {
    if (detailCache.size >= 30) detailCache.delete(detailCache.keys().next().value!);
    detailCache.set(key, result);
  }
  return result;
}
