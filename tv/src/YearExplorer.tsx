import { useEffect, useRef, useState } from 'react';

type Step = 'decade' | 'year' | 'language';

export default function YearExplorer({ initialQuery, onSearch, onClose }: {
  initialQuery: string; onSearch: (query: string) => void; onClose: () => void;
}) {
  const currentYear = new Date().getFullYear();
  const queryYear = Number(initialQuery.match(/\b(?:19|20)\d{2}\b/)?.[0]);
  const initialYear = queryYear >= 1900 && queryYear <= currentYear ? queryYear : null;
  const [step, setStep] = useState<Step>('decade');
  const [decade, setDecade] = useState(Math.floor((initialYear || Math.min(1990, currentYear)) / 10) * 10);
  const [year, setYear] = useState<number | null>(initialYear);
  const panel = useRef<HTMLElement>(null);
  const decades = Array.from({ length: Math.floor(currentYear / 10) - 190 + 1 }, (_, i) => Math.floor(currentYear / 10) * 10 - i * 10);
  const years = Array.from({ length: Math.min(10, currentYear - decade + 1) }, (_, i) => decade + i);

  useEffect(() => {
    const target = panel.current?.querySelector<HTMLElement>('[data-year-default]');
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'nearest' });
  }, [step, decade, year]);

  function back() {
    if (step === 'language') setStep('year');
    else if (step === 'year') setStep('decade');
    else onClose();
  }

  return <section ref={panel} id="year-explorer" className="year-explorer" aria-labelledby="year-explorer-title" onKeyDown={event => {
    if (event.key === 'Escape' || event.keyCode === 461) { event.preventDefault(); event.stopPropagation(); back(); }
  }}>
    <header className="year-explorer-heading"><div><p className="eyebrow">PASSO {step === 'decade' ? 1 : step === 'year' ? 2 : 3} DE 3</p><h2 id="year-explorer-title">{step === 'decade' ? 'Filmes de qual época?' : step === 'year' ? 'Escolha o ano' : 'Como prefere assistir?'}</h2></div><div className="year-explorer-nav">{step !== 'decade' && <button data-tv-focus type="button" onClick={back}>← Voltar</button>}<button data-tv-focus type="button" onClick={onClose}>Fechar</button></div></header>
    <p className="year-explorer-description">{step === 'decade' ? 'Escolha uma década para descobrir filmes.' : step === 'year' ? `Anos ${decade} · Selecione um ano.` : `Filmes de ${year} · Selecione o idioma para pesquisar.`}</p>
    {step === 'decade' && <div className="decade-grid" role="group" aria-label="Escolher década">{decades.map(value => <button key={value} data-tv-focus data-year-default={value === decade ? true : undefined} type="button" onClick={() => { setDecade(value); if (year === null || Math.floor(year / 10) * 10 !== value) setYear(null); setStep('year'); }}>Anos {value}</button>)}</div>}
    {step === 'year' && <div className="year-grid" role="group" aria-label={`Escolher ano da década de ${decade}`}>{years.map(value => <button key={value} data-tv-focus data-year-default={value === (year || decade) ? true : undefined} type="button" onClick={() => { setYear(value); setStep('language'); }}>{value}</button>)}</div>}
    {step === 'language' && <div className="language-choices" role="group" aria-label={`Idioma dos filmes de ${year}`}><button data-tv-focus data-year-default type="button" className="language-choice" onClick={() => onSearch(`${year} dublado`)}>Dublado<small>Pesquisar “{year} dublado”</small></button><button data-tv-focus type="button" className="language-choice" onClick={() => onSearch(`${year} legendado`)}>Legendado<small>Pesquisar “{year} legendado”</small></button></div>}
  </section>;
}
