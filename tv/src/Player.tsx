import { useEffect, useRef, useState, type RefObject } from 'react';
import { playback } from './api';
import type { Movie, MediaSource } from './types';

const clock = (value: number) => {
  if (!Number.isFinite(value) || value < 0) return '0:00';
  const seconds = Math.floor(value), hours = Math.floor(seconds / 3600);
  return `${hours ? `${hours}:` : ''}${String(Math.floor(seconds / 60) % 60).padStart(hours ? 2 : 1, '0')}:${String(seconds % 60).padStart(2, '0')}`;
};

export default function Player({ movie, onClose, containerRef }: { movie: Movie; onClose: () => void; containerRef: RefObject<HTMLElement | null> }) {
  const [sources, setSources] = useState<MediaSource[]>([]);
  const [index, setIndex] = useState(0);
  const [mode, setMode] = useState<'direct' | 'embed'>('embed');
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState('');
  const [paused, setPaused] = useState(true);
  const [now, setNow] = useState(0), [length, setLength] = useState(0);
  const video = useRef<HTMLVideoElement>(null), back = useRef<HTMLButtonElement>(null);
  const resume = useRef(0);
  const source = sources[index];
  const embedUrl = `https://ok.ru/videoembed/${encodeURIComponent(movie.id)}`;

  useEffect(() => {
    back.current?.focus();
  }, [movie.id]);

  useEffect(() => {
    if (mode !== 'direct') return;
    setLoading(true); setFailed(''); setSources([]); setNow(0); setLength(0);
    const controller = new AbortController();
    let cancelled = false;
    const timer = window.setTimeout(() => controller.abort(), 30000);
    playback(movie.id, controller.signal).then(data => {
      if (cancelled || controller.signal.aborted) return;
      setSources(data.sources);
      const preferred = data.sources.findIndex(item => !item.nativeHls && item.height <= 1080);
      setIndex(preferred >= 0 ? preferred : 0);
      if (!data.sources.length) setFailed('Não encontramos um formato direto. Você pode tentar o player do OK.ru.');
    }).catch(error => {
      if (cancelled) return;
      if (!controller.signal.aborted) setFailed(error instanceof Error ? error.message : 'Não foi possível abrir o vídeo.');
      else setFailed('O vídeo demorou para responder. Tente o player do OK.ru.');
    }).finally(() => { window.clearTimeout(timer); if (!cancelled) setLoading(false); });
    return () => { cancelled = true; window.clearTimeout(timer); controller.abort(); };
  }, [movie.id, mode]);

  useEffect(() => {
    const element = video.current;
    if (!element || mode !== 'direct') return;
    if (source?.nativeHls && !element.canPlayType(source.type)) {
      setFailed('Este navegador não reproduz HLS diretamente. Tente o player do OK.ru.');
      return;
    }
    element.play().catch(() => setPaused(true));
    return () => { element.pause(); element.removeAttribute('src'); element.load(); };
  }, [source?.url, mode]);

  function toggle() {
    const element = video.current;
    if (!element) return;
    if (element.paused) element.play().catch(() => setFailed('A reprodução não começou. Tente o player do OK.ru.'));
    else element.pause();
  }
  function seek(delta: number) {
    const element = video.current;
    if (!element || !Number.isFinite(element.duration)) return;
    element.currentTime = Math.min(element.duration, Math.max(0, element.currentTime + delta));
  }
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (mode !== 'direct') return;
      if (event.key === 'MediaPlayPause' || event.keyCode === 10252 || event.keyCode === 415 || event.keyCode === 19) {
        event.preventDefault();
        if (event.keyCode === 415) video.current?.play().catch(() => setPaused(true));
        else if (event.keyCode === 19) video.current?.pause();
        else toggle();
      }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [mode]);

  function switchMode() { setFailed(''); setMode(mode === 'direct' ? 'embed' : 'direct'); }
  function fullScreen() {
    const element = containerRef.current;
    if (!element?.requestFullscreen) { setFailed('Use F11 no notebook para ampliar a tela.'); return; }
    Promise.resolve(element.requestFullscreen()).catch(() => setFailed('Use F11 no notebook para ampliar a tela.'));
  }

  return <section ref={containerRef} className="player" role="dialog" aria-modal="true" aria-labelledby="player-title">
    <header className="player-heading"><button ref={back} data-tv-focus className="back-button" onClick={onClose}>← Voltar</button><h1 id="player-title">{movie.title}</h1><span className="player-badge">{mode === 'direct' ? 'PLAYER DIRETO' : 'PLAYER OK.RU'}</span></header>
    <div className="player-stage">
      {mode === 'direct' ? <>
        {source && <video key={source.url} ref={video} src={source.url} playsInline preload="metadata" poster={movie.thumbnail} onPlay={() => { setPaused(false); setFailed(''); }} onPause={() => setPaused(true)} onEnded={() => setPaused(true)} onTimeUpdate={event => setNow(event.currentTarget.currentTime)} onLoadedMetadata={event => { const element = event.currentTarget; setLength(element.duration); if (resume.current) { element.currentTime = Math.min(resume.current, Math.max(0, element.duration - 1)); resume.current = 0; } }} onError={() => setFailed('Não foi possível reproduzir este formato. Escolha outra qualidade ou use o player do OK.ru.')} />}
        {loading && <div className="player-message" role="status"><span className="spinner"/><h2>Preparando sua sessão...</h2><p>Buscando os formatos disponíveis.</p></div>}
        {!loading && !source && <div className="player-message"><span className="big-play" aria-hidden="true">▶</span><h2>Vamos tentar outro player?</h2><p>Use o botão “Player do OK.ru” abaixo.</p></div>}
      </> : <iframe src={embedUrl} title={`Player do OK.ru: ${movie.title}`} allow="autoplay; fullscreen; picture-in-picture" allowFullScreen tabIndex={-1} />}
    </div>
    {failed && <p className="player-notice" role="alert">{failed}</p>}
    <div className="player-controls">
      {mode === 'direct' && source && <>
        <div className="timeline"><span>{clock(now)}</span><input data-tv-focus aria-label="Posição do vídeo, setas avançam ou voltam dez segundos" type="range" min="0" max={Number.isFinite(length) ? length : 0} step="10" value={now} disabled={!length || !Number.isFinite(length)} onChange={event => { if (video.current) video.current.currentTime = Number(event.target.value); }} /><span>{clock(length)}</span></div>
        <div className="transport"><button data-tv-focus className="primary" onClick={toggle}>{paused ? '▶ Reproduzir' : 'Ⅱ Pausar'}</button><button data-tv-focus onClick={() => seek(-10)}>↶ 10s</button><button data-tv-focus onClick={() => seek(10)}>10s ↷</button><label className="quality">Qualidade <select data-tv-focus value={index} onChange={event => { resume.current = video.current?.currentTime || 0; setIndex(Number(event.target.value)); setFailed(''); }}>{sources.map((item, i) => <option key={`${item.height}-${item.nativeHls}`} value={i}>{item.label}</option>)}</select></label></div>
      </>}
      <div className="player-options"><button data-tv-focus onClick={switchMode}>{mode === 'direct' ? 'Player do OK.ru' : 'Testar player direto'}</button><button data-tv-focus onClick={fullScreen}>Tela cheia</button><p>{mode === 'embed' ? 'Use o mouse ou o ponteiro no player. Para sair, use o botão Voltar acima.' : 'Setas para navegar · OK para selecionar · Esc / Voltar para sair'}</p></div>
    </div>
  </section>;
}
