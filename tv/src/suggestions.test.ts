import { describe, expect, it } from 'vitest';
import { searchSuggestions } from './suggestions';

describe('contextual search suggestions', () => {
  it('offers a small set of discovery queries for an empty search', () => {
    expect(searchSuggestions(' ')).toEqual(['Dublagem clássica', 'Desenho dublado', 'Faroeste dublado', 'Episódio dublado']);
  });
  it('turns a year into separate dubbed and subtitled searches', () => {
    expect(searchSuggestions('1989')).toEqual(['1989 dublado', '1989 legendado']);
  });
  it('offers the other word order without repeating the current search', () => {
    expect(searchSuggestions('DUBLADO   1989')).toEqual(['1989 dublado', '1989 legendado', 'legendado 1989']);
  });
  it('splits a mixed-language year search into alternatives', () => {
    const ideas = searchSuggestions('1989 dublado legendado');
    expect(ideas).toHaveLength(4);
    expect(ideas.every(idea => !(/dublado/.test(idea) && /legendado/.test(idea)))).toBe(true);
  });
  it('recognizes accents and avoids suggesting the exact same dubbing query', () => {
    expect(searchSuggestions('DUBLAGEM CLASSICA')).toEqual(['Dublagem Herbert Richers']);
  });
  it('preserves the title while replacing its existing language', () => {
    expect(searchSuggestions('Tom e Jerry dublado')).toEqual(['Tom e Jerry legendado', 'Tom e Jerry episódio', 'Tom e Jerry']);
  });
  it('keeps episode identifiers without appending a second episode marker', () => {
    expect(searchSuggestions('Os Pioneiros T01E01')).toEqual(['Os Pioneiros T01E01 dublado', 'Os Pioneiros T01E01 legendado']);
  });
  it('suggests established cartoon queries and episode formats for broad topics', () => {
    expect(searchSuggestions('desenhos')).toContain('Hanna Barbera dublado');
    expect(searchSuggestions('séries')).toContain('T01E01 dublado');
  });
  it('does not produce premature or overlong searches', () => {
    expect(searchSuggestions('19')).toEqual([]);
    expect(searchSuggestions('x'.repeat(500))).toEqual([]);
  });
  it('offers language variations for a genre without suggesting a genre episode', () => {
    expect(searchSuggestions('faroeste')).toEqual(['faroeste dublado', 'faroeste legendado']);
  });
});
