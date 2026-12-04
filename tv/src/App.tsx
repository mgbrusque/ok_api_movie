import { useEffect, useRef, useState, type FormEvent } from 'react';
import { search } from './api';
import { moveFocus, type Direction } from './focus';
import Player from './Player';
import Details from './Details';
import YearExplorer from './YearExplorer';
import { searchSuggestions } from './suggestions';
import type { Duration, Movie } from './types';

const filters: { value: Duration; label: string }[] = [
  { value: '', label: 'Qualquer duração' }, { value: 'LONG', label: 'Vídeos longos' }, { value: 'SHORT', label: 'Vídeos curtos' }
];
const message = (error: unknown) => error instanceof Error ? error.message : 'Não foi possível pesquisar. Tente novamente.';

export default function App() {
  const [query, setQuery] = useState('');
  const [suggesting, setSuggesting] = useState(true);
  const [exploringYear, setExploringYear] = useState(false);
  const [duration, setDuration] = useState<Duration>('');
  const [movies, setMovies] = useState<Movie[]>([]);
  const [searched, setSearched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [selected, setSelected] = useState<Movie | null>(null);
  const [playing, setPlaying] = useState(false);
  const [focusTarget, setFocusTarget] = useState('');
  const [online, setOnline] = useState(navigator.onLine);
  const main = useRef<HTMLElement>(null);
  const modal = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const yearButton = useRef<HTMLButtonElement>(null);
  const searchEdits = useRef(0);
  const suggestions = searchSuggestions(query);
  const active = useRef({ query: '', duration: '' as Duration });
  const offset = useRef(0), rows = useRef<Movie[]>([]), generation = useRef(0);
  const pending = useRef<AbortController | null>(null);
  const lastMovie = useRef('');
  const pendingPage = useRef(0);

  async function run(text: string, filter: Duration, more = false) {
    const trimmed = text.trim();
    if (!trimmed) { input.current?.focus(); return; }
    pending.current?.abort();
    const controller = new AbortController(); pending.current = controller;
    const requestGeneration = ++generation.current;
    const editVersion = searchEdits.current;
    const pageOffset = more ? offset.current : 0;
    pendingPage.current = pageOffset;
    active.current = { query: trimmed, duration: filter };
    if (!more) { setSuggesting(false); setExploringYear(false); rows.current = []; setMovies([]); setTotal(0); setHasMore(false); offset.current = 0; }
    setSearched(true); setBusy(true); setError('');
    const timer = window.setTimeout(() => controller.abort(), 35000);
    try {
      const result = await search(trimmed, pageOffset, filter, controller.signal);
      if (requestGeneration !== generation.current) return;
      const existing = new Set(rows.current.map(movie => movie.id));
      const additions = result.videos.filter(movie => !existing.has(movie.id) && Boolean(existing.add(movie.id)));
      rows.current = [...rows.current, ...additions];
      setMovies(rows.current); setTotal(result.totalCount);
      offset.current = result.nextOffset;
      setHasMore(result.hasMore && result.videos.length > 0 && result.nextOffset > pageOffset);
      if (additions[0] && editVersion === searchEdits.current) setFocusTarget(`movie-${additions[0].id}`);
    } catch (problem) {
      if (requestGeneration !== generation.current) return;
      setError(controller.signal.aborted ? 'A pesquisa demorou demais. Tente novamente.' : message(problem));
    } finally {
      window.clearTimeout(timer);
      if (requestGeneration === generation.current) { setBusy(false); pending.current = null; }
    }
  }

  function open(movie: Movie) {
    lastMovie.current = `movie-${movie.id}`;
    history.pushState({ miseriaTv: 'details', movie }, '', location.pathname + location.search);
    setSelected(movie); setPlaying(false);
  }
  function play() {
    if (!selected) return;
    history.pushState({ miseriaTv: 'player', movie: selected }, '', location.pathname + location.search);
    setPlaying(true);
  }
  function close() {
    if (history.state?.miseriaTv) history.back();
    else { setSelected(null); setPlaying(false); setFocusTarget(lastMovie.current); }
  }
  useEffect(() => {
    const onPop = () => {
      const state = history.state;
      if (['details', 'player'].includes(state?.miseriaTv) && state?.movie) {
        setSelected(state.movie); setPlaying(state.miseriaTv === 'player');
      } else { setSelected(null); setPlaying(false); setFocusTarget(lastMovie.current); }
    };
    const onOnline = () => setOnline(navigator.onLine);
    window.addEventListener('popstate', onPop);
    window.addEventListener('online', onOnline); window.addEventListener('offline', onOnline);
    return () => {
      pending.current?.abort();
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('online', onOnline); window.removeEventListener('offline', onOnline);
    };
  }, []);
  useEffect(() => {
    if (!selected && focusTarget) {
      const frame = requestAnimationFrame(() => {
        const element = document.getElementById(focusTarget);
        element?.focus({ preventScroll: true }); element?.scrollIntoView({ block: 'nearest' });
        setFocusTarget('');
      });
      return () => cancelAnimationFrame(frame);
    }
  }, [focusTarget, movies, selected]);
  useEffect(() => {
    function key(event: KeyboardEvent) {
      const target = event.target as HTMLElement;
      const typing = target instanceof HTMLInputElement && target.type !== 'range';
      if (event.key === 'Escape' || event.keyCode === 461) {
        if (selected) { event.preventDefault(); close(); }
        else if (exploringYear) { event.preventDefault(); closeYearExplorer(); }
        else if (!typing) { event.preventDefault(); input.current?.focus(); }
        return;
      }
      const scope = selected ? modal.current : main.current;
      if (!scope) return;
      if (event.key === 'Tab' && selected) {
        const targets = Array.from(scope.querySelectorAll<HTMLElement>('[data-tv-focus]'))
          .filter(el => !el.matches(':disabled') && el.getClientRects().length > 0);
        const index = targets.indexOf(document.activeElement as HTMLElement);
        if (event.shiftKey && index <= 0) { event.preventDefault(); targets[targets.length - 1]?.focus(); }
        else if (!event.shiftKey && index === targets.length - 1) { event.preventDefault(); targets[0]?.focus(); }
      }
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
      if (event.key === 'ArrowDown' && target === input.current) {
        const firstSuggestion = scope.querySelector<HTMLElement>('.suggestion-list [data-tv-focus]');
        if (firstSuggestion) { event.preventDefault(); firstSuggestion.focus({ preventScroll: true }); firstSuggestion.scrollIntoView({ block: 'nearest' }); return; }
      }
      if (target.tagName === 'SELECT' || (target instanceof HTMLInputElement && target.type === 'range' && ['ArrowLeft', 'ArrowRight'].includes(event.key))) return;
      if (typing && ['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault(); moveFocus(scope, event.key as Direction);
    }
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [selected, playing, exploringYear]);

  function submit(event: FormEvent) { event.preventDefault(); run(query, duration); }
  function filter(value: Duration) { setDuration(value); if (searched) run(active.current.query, value); }
  function chooseSuggestion(text: string) {
    setQuery(text);
    searchButton.current?.focus({ preventScroll: true });
    run(text, duration);
  }
  function closeYearExplorer() {
    setExploringYear(false); setSuggesting(true);
    yearButton.current?.focus({ preventScroll: true });
  }
  function returnToSearch() {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    input.current?.focus({ preventScroll: true });
  }

  return <>
    <main ref={main} className={`tv-app ${searched ? 'has-results' : 'is-home'}`} aria-hidden={Boolean(selected)}>
      <header className="tv-header">
        <a className="brand" href="/tv" data-tv-focus aria-label="MisériaFlix TV, início">MISÉRIAFLIX <span>TV</span></a>
        <details className="help">
          <summary data-tv-focus>Como usar <span aria-hidden="true">?</span></summary>
          <div className="help-content"><strong>Seu controle é o teclado</strong><p>Use as setas para navegar e Enter para selecionar. Digite no campo de busca normalmente.</p><p>Em “Explorar filmes por ano”, escolha uma década, um ano e dublado ou legendado. A escolha do idioma já pesquisa. Esc ou Voltar retorna uma etapa.</p><p>As outras sugestões mudam conforme você digita. Selecione uma com OK para pesquisar.</p><p>No fim da lista, “Voltar ao início” fica ao lado de “Carregar mais resultados” e retorna ao campo de pesquisa sem perder os vídeos carregados.</p><p>Abra um card para ver os detalhes e escolha Assistir. O player direto abre por padrão. Use os botões para pausar, avançar e escolher a qualidade. Em tela cheia, Voltar esconde os controles; se já estiverem escondidos, retorna aos detalhes do filme.</p><p>A pesquisa usa somente vídeos da API pública do OK.ru.</p></div>
        </details>
      </header>
      {!searched && <section className="welcome"><p className="eyebrow">SEU CINEMA, DO SEU JEITO</p><h1>O que vamos assistir hoje?</h1><p>Encontre um filme, escolha seu lugar e dê o play.</p></section>}
      <section className="search-area" aria-label="Pesquisar vídeos" onBlur={event => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) { setSuggesting(false); setExploringYear(false); }
      }}>
        <form onSubmit={submit} className="tv-search">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></svg>
          <input ref={input} data-tv-focus autoFocus value={query} onFocus={() => { searchEdits.current++; setSuggesting(true); }} onChange={event => { searchEdits.current++; setQuery(event.target.value); setSuggesting(true); setExploringYear(false); }} maxLength={500} placeholder="Digite um filme, ano ou assunto..." aria-label="Pesquisar vídeos" type="search" autoComplete="off" />
          <button ref={searchButton} data-tv-focus className="primary" type="submit">Pesquisar <span aria-hidden="true">→</span></button>
        </form>
        {(suggesting || exploringYear) && <div className="search-suggestions" role="group" aria-label="Sugestões de busca">
          <p>{query.trim() ? 'Experimente também' : 'Uma ideia para começar'}<span>Selecione para pesquisar</span></p>
          <div className="suggestion-list"><button ref={yearButton} data-tv-focus type="button" className="year-explore-trigger" aria-expanded={exploringYear} aria-controls={exploringYear ? 'year-explorer' : undefined} onClick={() => {
            if (exploringYear) closeYearExplorer();
            else { searchEdits.current++; setExploringYear(true); }
          }}><span aria-hidden="true">▦</span>Explorar filmes por ano</button>{!exploringYear && suggestions.slice(0, 3).map(text => <button data-tv-focus type="button" key={text} onClick={() => chooseSuggestion(text)} aria-label={`Pesquisar ${text}`}>{text}<span aria-hidden="true">↗</span></button>)}</div>
          {exploringYear && <YearExplorer initialQuery={query} onSearch={chooseSuggestion} onClose={closeYearExplorer} />}
        </div>}
        <div className="duration-filters" role="group" aria-label="Duração do vídeo">
          {filters.map(item => <button key={item.value} data-tv-focus type="button" aria-pressed={duration === item.value} className={duration === item.value ? 'chosen' : ''} onClick={() => filter(item.value)}>{item.label}</button>)}
        </div>
      </section>
      {!online && <p role="status" className="notice">Você está sem conexão. Reconecte para pesquisar ou abrir um vídeo.</p>}
      {searched && <section className="results" aria-labelledby="results-title" aria-busy={busy}>
        <div className="results-heading"><div><p className="eyebrow">PARA A SUA SESSÃO</p><h1 id="results-title">Resultados para “{active.current.query}”</h1></div><p aria-live="polite">{movies.length > 0 && `${movies.length} de ${total.toLocaleString('pt-BR')} vídeos`}</p></div>
        {error && <div className="notice" role="alert"><p>{error}</p><button data-tv-focus onClick={() => run(active.current.query, active.current.duration, pendingPage.current > 0)}>Tentar novamente</button></div>}
        <div className="movie-grid">
          {movies.map(movie => <button key={movie.id} id={`movie-${movie.id}`} data-tv-focus className="movie-card" onClick={() => open(movie)} aria-label={`Detalhes de ${movie.title}, ${movie.duration}`}>
            <div className="poster">
              {movie.thumbnail ? <img src={movie.thumbnail} alt="" loading="lazy" decoding="async" onError={event => { event.currentTarget.style.visibility = 'hidden'; }} /> : null}
              <span className="poster-play" aria-hidden="true">▶</span><span className="duration-badge">{movie.duration}</span>
            </div>
            <h2>{movie.title}</h2><p>{movie.height && movie.height > 0 ? `${movie.height}p · ` : ''}Vídeo{typeof movie.totalViews === 'number' ? ` · ${movie.totalViews.toLocaleString('pt-BR')} visualizações` : ''}</p>
          </button>)}
        </div>
        {busy && <p className="state-message" role="status"><span className="spinner" />{movies.length ? 'Carregando mais vídeos...' : 'Buscando sua próxima sessão...'}</p>}
        {!busy && !error && movies.length === 0 && <div className="empty-state"><h2>Nenhum vídeo por aqui.</h2><p>Tente outro título, ano ou uma pesquisa mais curta.</p><button data-tv-focus onClick={() => input.current?.focus()}>Alterar pesquisa</button></div>}
        {!busy && movies.length > 0 && <div className="more-results">
          {!error && !hasMore && <p>Você chegou ao fim dos resultados disponíveis.</p>}
          <div className="results-actions">
            {!error && hasMore && <button data-tv-focus onClick={() => run(active.current.query, active.current.duration, true)}>Carregar mais resultados <span aria-hidden="true">↓</span></button>}
            <button data-tv-focus className="back-to-start" onClick={returnToSearch}>Voltar ao início <span aria-hidden="true">↑</span></button>
          </div>
        </div>}
      </section>}
      {!searched && <p className="home-hint">Não sabe o que assistir? Explore filmes de um ano.</p>}
      <footer className="tv-footer"><p><kbd>↑ ↓ ← →</kbd> Navegar <kbd>Enter / OK</kbd> Selecionar <kbd>Esc / Voltar</kbd> Retornar</p><span>API pública · OK.ru</span></footer>
    </main>
    {selected && (playing ? <Player key={selected.id} movie={selected} onClose={close} containerRef={modal} /> : <Details key={selected.id} movie={selected} onClose={close} onPlay={play} containerRef={modal} />)}
  </>;
}
