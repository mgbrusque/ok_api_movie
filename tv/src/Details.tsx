import { useEffect, useRef, useState, type RefObject } from 'react';
import { details } from './api';
import type { Movie, MovieDetails } from './types';

export default function Details({ movie, onClose, onPlay, containerRef }: {
  movie: Movie; onClose: () => void; onPlay: () => void; containerRef: RefObject<HTMLElement | null>;
}) {
  const [info, setInfo] = useState<MovieDetails | null>(null);
  const [busy, setBusy] = useState(true), [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0), [expanded, setExpanded] = useState(false);
  const watch = useRef<HTMLButtonElement>(null);
  const poster = info?.imagem || movie.thumbnail;

  useEffect(() => { watch.current?.focus(); }, []);
  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    setBusy(true); setError('');
    const timer = window.setTimeout(() => controller.abort(), 30000);
    details(movie.title, controller.signal).then(data => {
      if (!cancelled && !controller.signal.aborted) setInfo(data);
    }).catch(() => {
      if (!cancelled) setError('Não foi possível carregar os detalhes agora. Você já pode assistir ao vídeo.');
    }).finally(() => { window.clearTimeout(timer); if (!cancelled) setBusy(false); });
    return () => { cancelled = true; controller.abort(); window.clearTimeout(timer); };
  }, [movie.title, attempt]);

  return <section ref={containerRef} className="details-view" role="dialog" aria-modal="true" aria-labelledby="details-title">
    <header className="details-heading"><button data-tv-focus onClick={onClose}>← Voltar</button><span className="brand">MISÉRIAFLIX <span>TV</span></span></header>
    <div className="details-layout">
      <div className="details-poster">{poster ? <img key={poster} src={poster} alt={`Pôster de ${info?.titulo || movie.title}`} onError={event => {
        if (event.currentTarget.getAttribute('src') !== movie.thumbnail && movie.thumbnail) event.currentTarget.src = movie.thumbnail;
        else event.currentTarget.style.visibility = 'hidden';
      }} /> : <span aria-hidden="true">▶</span>}</div>
      <div className="details-copy">
        <p className="eyebrow">ANTES DE DAR O PLAY</p><h1 id="details-title">{info?.titulo || movie.title}</h1>
        <p className="details-video-title">No OK.ru: {movie.title}</p>
        <div className="details-facts"><span>{movie.duration}</span>{movie.height ? <span>{movie.height}p</span> : null}{info?.nota !== undefined && info.nota !== '' && <strong className="details-rating">★ {info.nota} / 10 <small>{info.provider}</small></strong>}</div>
        {info?.generos && <p className="details-genres">{info.generos}</p>}
        <div className="details-synopsis-area" aria-live="polite">
          {busy && <p className="details-loading" role="status"><span className="spinner"/>Buscando sinopse, nota e pôster...</p>}
          {info?.sinopse ? <><p className={`details-synopsis ${expanded ? 'expanded' : ''}`}>{info.sinopse}</p>{info.sinopse.length > 420 && <button data-tv-focus className="synopsis-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? 'Recolher sinopse' : 'Ler sinopse completa'}</button>}</> : !busy && <p className="details-missing">Sinopse não encontrada para este título. O vídeo continua disponível para tentar assistir.</p>}
          {error && <p className="details-missing" role="alert">{error}</p>}
        </div>
        <div className="details-actions"><button ref={watch} data-tv-focus className="primary" onClick={onPlay}>▶ Assistir</button>{error && <button data-tv-focus onClick={() => setAttempt(attempt + 1)}>Tentar detalhes novamente</button>}</div>
        <p className="details-statistics">{typeof movie.totalViews === 'number' && `${movie.totalViews.toLocaleString('pt-BR')} visualizações`}{typeof movie.likesCount === 'number' && ` · ${movie.likesCount.toLocaleString('pt-BR')} curtidas`}</p>
        {info?.provider && <p className="details-source">Informações de {info.provider}, encontradas pelo título do vídeo.</p>}
      </div>
    </div>
    <footer className="details-footer">Setas para navegar · Enter / OK para selecionar · Esc / Voltar para retornar</footer>
  </section>;
}
