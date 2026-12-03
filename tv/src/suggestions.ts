const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const language = /\b(?:dublad[oa]s?|legendad[oa]s?)\b/gi;

/** Local query ideas, not provider filters or promises about the returned videos. */
export function searchSuggestions(value: string): string[] {
  const text = value.trim().replace(/\s+/g, ' ');
  const key = normalize(text);
  let ideas: string[];
  if (!text) {
    ideas = ['Dublagem clássica', 'Desenho dublado', 'Faroeste dublado', 'Episódio dublado'];
  } else if (text.length < 3) {
    return [];
  } else {
    const base = text.replace(language, '').replace(/\s+/g, ' ').trim();
    if (/^(?:18|19|20)\d{2}$/.test(base)) {
      ideas = [`${base} dublado`, `${base} legendado`];
      if (base !== text) ideas.push(`dublado ${base}`, `legendado ${base}`);
    } else if (key.startsWith('dublagem') || 'dublagem'.startsWith(key)) {
      ideas = ['Dublagem clássica', 'Dublagem Herbert Richers'];
    } else if (/^(?:desenhos?|desenhos? (?:antigos?|classicos?)|animacao)$/.test(key)) {
      ideas = ['Desenho dublado', 'Hanna Barbera dublado', 'Tom e Jerry dublado', 'Animação dublado'];
    } else if (/^(?:series?|seriados?)$/.test(key)) {
      ideas = ['Episódio dublado', 'S01E01 dublado', 'T01E01 dublado', 'Episódio legendado'];
    } else if (!base) {
      const suffix = key.startsWith('legend') ? 'legendado' : 'dublado';
      ideas = [`Filme completo ${suffix}`, `Desenho ${suffix}`, `Episódio ${suffix}`, `1995 ${suffix}`];
    } else {
      ideas = [`${base} dublado`, `${base} legendado`];
      if (!/^(?:terror|faroeste|comedia|acao|suspense|aventura|romance|drama|ficcao cientifica)$/.test(normalize(base))
          && !/\b(?:episodio|temporada|s\d{1,2}e\d{1,2}|t\d{1,2}e\d{1,2}|\d{1,2}x\d{1,2}|(?:18|19|20)\d{2})\b/.test(normalize(base))) {
        ideas.push(`${base} episódio`);
      }
      if (base !== text) ideas.push(base);
    }
  }
  const seen = new Set([key]);
  return ideas.filter(idea => {
    const normalized = normalize(idea);
    if (idea.length > 500 || seen.has(normalized)) return false;
    seen.add(normalized);
    return true;
  }).slice(0, 4);
}
