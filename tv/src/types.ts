export interface Movie {
  id: string; title: string; thumbnail: string; duration: string; durationMs: number;
  width?: number; height?: number; totalViews?: number; likesCount?: number;
}
export interface SearchPage { videos: Movie[]; totalCount: number; nextOffset: number; hasMore: boolean }
export interface MediaSource { url: string; type: string; label: string; height: number; quality?: number; nativeHls: boolean }
export interface Playback { sources: MediaSource[]; embedUrl: string }
export interface MovieDetails {
  titulo: string; sinopse?: string; imagem?: string; generos?: string;
  nota?: string | number; id_imdb?: string; provider: string; empty: boolean;
}
export type Duration = '' | 'LONG' | 'SHORT';
