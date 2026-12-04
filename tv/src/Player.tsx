import { useEffect, useRef, useState, type RefObject } from 'react';
import { playback } from './api';
import type { Movie, MediaSource } from './types';
import QualityPicker from './QualityPicker';
import { activeFullscreen, enterFullscreen, leaveFullscreen } from './fullscreen';
import { playerBackAction } from './playerNavigation';
import { hlsFallbackIndex } from './playbackRecovery';

const clock = (value: number) => {
  if (!Number.isFinite(value) || value < 0) return '0:00';
  const seconds = Math.floor(value), hours = Math.floor(seconds / 3600);
  return `${hours ? `${hours}:` : ''}${String(Math.floor(seconds / 60) % 60).padStart(hours ? 2 : 1, '0')}:${String(seconds % 60).padStart(2, '0')}`;
};

export default function Player({ movie, onClose, containerRef }: { movie: Movie; onClose: () => void; containerRef: RefObject<HTMLElement | null> }) {
  const [sources, setSources] = useState<MediaSource[]>([]);
  const [index, setIndex] = useState(0);
  const [mode, setMode] = useState<'direct' | 'embed'>('direct');
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState('');
  const [recovery, setRecovery] = useState('');
  const [paused, setPaused] = useState(true);
  const [now, setNow] = useState(0), [length, setLength] = useState(0);
  const [expanded, setExpanded] = useState(false), [controlsVisible, setControlsVisible] = useState(true);
  const [qualityOpen, setQualityOpen] = useState(false);
  const video = useRef<HTMLVideoElement>(null), back = useRef<HTMLButtonElement>(null);
  const fullscreenButton = useRef<HTMLButtonElement>(null), playButton = useRef<HTMLButtonElement>(null);
  const hideTimer = useRef<number | undefined>(undefined), ownedFullscreen = useRef(false);
  const resume = useRef(0);
  const source = sources[index];
  const embedUrl = `https://ok.ru/videoembed/${encodeURIComponent(movie.id)}`;

  function revealControls() {
    window.clearTimeout(hideTimer.current); setControlsVisible(true);
    if (expanded && !qualityOpen && !loading && !failed) hideTimer.current = window.setTimeout(() => setControlsVisible(false), 4000);
  }
  useEffect(() => {
    window.clearTimeout(hideTimer.current);
    if (expanded && controlsVisible && !qualityOpen && !loading && !failed) hideTimer.current = window.setTimeout(() => setControlsVisible(false), 4000);
    return () => window.clearTimeout(hideTimer.current);
  }, [expanded, controlsVisible, qualityOpen, loading, failed]);
  useEffect(() => {
    const root = containerRef.current;
    const changed = () => {
      const element = activeFullscreen();
      if (root && element && (element === root || root.contains(element))) { ownedFullscreen.current = true; setExpanded(true); }
      else if (ownedFullscreen.current) { ownedFullscreen.current = false; setExpanded(false); setControlsVisible(true); fullscreenButton.current?.focus({ preventScroll: true }); }
    };
    document.addEventListener('fullscreenchange', changed);
    document.addEventListener('webkitfullscreenchange', changed);
    return () => {
      document.removeEventListener('fullscreenchange', changed);
      document.removeEventListener('webkitfullscreenchange', changed);
      if (root) void leaveFullscreen(root);
    };
  }, [containerRef]);

  useEffect(() => {
    back.current?.focus();
  }, [movie.id]);

  useEffect(() => {
    const htmlOverflow = document.documentElement.style.overflow;
    const bodyOverflow = document.body.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    return () => { document.documentElement.style.overflow = htmlOverflow; document.body.style.overflow = bodyOverflow; };
  }, []);

  useEffect(() => {
    if (mode !== 'direct') return;
    setLoading(true); setFailed(''); setSources([]); setNow(0); setLength(0);
    const controller = new AbortController();
    let cancelled = false;
    const timer = window.setTimeout(() => controller.abort(), 30000);
    playback(movie.id, controller.signal).then(data => {
      if (cancelled || controller.signal.aborted) return;
      setSources(data.sources);
      const preferred = data.sources.findIndex(item => !item.nativeHls && (item.height || item.quality || 0) <= 1080);
      setIndex(preferred >= 0 ? preferred : 0);
      if (!data.sources.length) setFailed('Não encontramos um formato direto. Você pode tentar o player do OK.ru.');
    }).catch(error => {
      if (cancelled) return;
      if (!controller.signal.aborted) setFailed(error instanceof Error ? error.message : 'Não foi possível abrir o vídeo.');
      else setFailed('O vídeo demorou para responder. Tente o player do OK.ru.');
    }).finally(() => { window.clearTimeout(timer); if (!cancelled) setLoading(false); });
    return () => { cancelled = true; window.clearTimeout(timer); controller.abort(); };
  }, [movie.id, mode, attempt]);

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

  function switchMode() { setFailed(''); setRecovery(''); setQualityOpen(false); setMode(mode === 'direct' ? 'embed' : 'direct'); }
  function hideControls() {
    window.clearTimeout(hideTimer.current);
    setQualityOpen(false); setControlsVisible(false);
    containerRef.current?.focus({ preventScroll: true });
  }
  function restorePosition(element: HTMLVideoElement) {
    setLength(element.duration);
    if (resume.current && Number.isFinite(element.duration) && element.duration > 0) {
      const position = Math.min(resume.current, Math.max(0, element.duration - 1));
      resume.current = 0; element.currentTime = position;
    }
  }
  function exitFullScreen() {
    setExpanded(false); setControlsVisible(true); setQualityOpen(false);
    if (containerRef.current) void leaveFullscreen(containerRef.current);
    fullscreenButton.current?.focus({ preventScroll: true });
  }
  function fullScreen() {
    if (expanded) { exitFullScreen(); return; }
    setExpanded(true); setControlsVisible(true);
    if (containerRef.current) void enterFullscreen(containerRef.current);
  }

  return <section ref={containerRef} tabIndex={-1} className={`player mode-${mode} ${expanded ? 'is-fullscreen' : ''} ${expanded && !controlsVisible ? 'controls-collapsed' : ''}`} role="dialog" aria-modal="true" aria-labelledby="player-title" onMouseMove={revealControls} onTouchStart={revealControls} onFocusCapture={event => { if (event.target !== event.currentTarget) revealControls(); }} onKeyDownCapture={event => {
    if (event.key === 'Escape' || event.keyCode === 461) {
      const action = playerBackAction(expanded, controlsVisible, qualityOpen);
      if (action === 'quality') return;
      event.preventDefault(); event.stopPropagation();
      if (action === 'hide') hideControls(); else onClose();
      return;
    }
    if (qualityOpen) return;
    if (expanded && !controlsVisible && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', ' '].includes(event.key)) {
      event.preventDefault(); event.stopPropagation(); revealControls();
      (playButton.current || fullscreenButton.current)?.focus({ preventScroll: true });
    } else revealControls();
  }}>
    <header className="player-heading"><button ref={back} data-tv-focus className="back-button" onClick={onClose}>← Voltar</button><h1 id="player-title">{movie.title}</h1><span className="player-badge">{mode === 'direct' ? 'PLAYER DIRETO' : 'PLAYER OK.RU'}</span></header>
    <div className="player-stage">
      {mode === 'direct' ? <>
        {source && <video key={source.url} ref={video} src={source.url} playsInline preload="metadata" poster={movie.thumbnail} onPlay={() => { setPaused(false); setFailed(''); }} onPlaying={() => setRecovery('')} onPause={() => setPaused(true)} onEnded={() => setPaused(true)} onTimeUpdate={event => setNow(event.currentTarget.currentTime)} onLoadedMetadata={event => restorePosition(event.currentTarget)} onDurationChange={event => restorePosition(event.currentTarget)} onError={event => {
          const element = event.currentTarget;
          if (element !== video.current || element.error?.code === 1) return;
          console.warn('[tv-player] Falha de mídia', { code: element.error?.code, quality: source.label });
          const alternative = hlsFallbackIndex(source, sources, type => element.canPlayType(type));
          if (alternative >= 0) {
            resume.current = element.currentTime || resume.current || now;
            setRecovery('O formato MP4 falhou. Tentando HLS automático…');
            setQualityOpen(false); setIndex(alternative); setFailed('');
            return;
          }
          setRecovery(''); setControlsVisible(true);
          setFailed('Este formato não pôde continuar. Tente novamente para atualizar o link, escolha outra qualidade ou use o player do OK.ru.');
        }} />}
        {loading && <div className="player-message" role="status"><span className="spinner"/><h2>Preparando sua sessão...</h2><p>Buscando os formatos disponíveis.</p></div>}
        {!loading && !source && <div className="player-message"><span className="big-play" aria-hidden="true">▶</span><h2>Vamos tentar outro player?</h2><p>Use o botão “Player do OK.ru” abaixo.</p></div>}
      </> : <iframe data-tv-focus src={embedUrl} title={`Player do OK.ru: ${movie.title}`} allow="autoplay; fullscreen; picture-in-picture" allowFullScreen tabIndex={0} />}
    </div>
    {failed && <p className="player-notice" role="alert">{failed}</p>}
    {recovery && <p className="player-notice" role="status">{recovery}</p>}
    <div className="player-controls" onMouseMove={event => { event.stopPropagation(); window.clearTimeout(hideTimer.current); setControlsVisible(true); }} onMouseLeave={() => { if (controlsVisible) revealControls(); }}>
      {mode === 'direct' && failed && <button data-tv-focus className="retry-playback" disabled={loading} onClick={() => { resume.current = video.current?.currentTime || now; setAttempt(value => value + 1); }}>Tentar novamente</button>}
      {mode === 'direct' && source && <>
        <div className="timeline"><span>{clock(now)}</span><input data-tv-focus aria-label="Posição do vídeo, setas avançam ou voltam dez segundos" type="range" min="0" max={Number.isFinite(length) ? length : 0} step="10" value={now} disabled={!length || !Number.isFinite(length)} onChange={event => { if (video.current) video.current.currentTime = Number(event.target.value); }} /><span>{clock(length)}</span></div>
        <div className="transport"><button ref={playButton} data-tv-focus className="primary" onClick={toggle}>{paused ? '▶ Reproduzir' : 'Ⅱ Pausar'}</button><button data-tv-focus onClick={() => seek(-10)}>↶ 10s</button><button data-tv-focus onClick={() => seek(10)}>10s ↷</button><QualityPicker sources={sources} value={index} open={qualityOpen} onOpenChange={setQualityOpen} onChange={next => { resume.current = video.current?.currentTime || 0; setIndex(next); setFailed(''); setRecovery(''); }} /></div>
      </>}
      <div className="player-options"><button data-tv-focus onClick={switchMode}>{mode === 'direct' ? 'Player do OK.ru' : 'Player direto'}</button><button ref={fullscreenButton} data-tv-focus onClick={fullScreen}>{expanded ? 'Sair da tela cheia' : 'Tela cheia'}</button><p>{expanded ? 'Setas ou ponteiro mostram os controles · Voltar oculta os controles; novamente sai do filme' : mode === 'embed' ? 'Use o mouse ou o ponteiro no player. Para sair, use o botão Voltar acima.' : 'Setas para navegar · OK para selecionar · Esc / Voltar para sair'}</p></div>
    </div>
    {expanded && <><div className="fullscreen-edge fullscreen-edge-top" onMouseEnter={revealControls} aria-hidden="true"/>{mode === 'direct' && <div className="fullscreen-edge fullscreen-edge-bottom" onMouseEnter={revealControls} aria-hidden="true"/>}<button data-tv-focus className="fullscreen-exit" onClick={exitFullScreen}>Sair da tela cheia</button></>}
  </section>;
}
