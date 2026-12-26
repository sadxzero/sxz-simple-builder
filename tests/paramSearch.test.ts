import { describe, expect, it } from 'vitest';
import { searchParameters, subsequenceMatch } from '../src/ui/paramSearch';

describe('paramSearch: subsequenceMatch', () => {
  it('matches exact prefix with exact indices and top score', () => {
    const res = subsequenceMatch('шер', 'Шероховатость');
    expect(res.matched).toBe(true);
    expect(res.indices).toEqual([0, 1, 2]);
    expect(res.score).toBeGreaterThan(9000);
  });

  it('matches contiguous substrings at word boundaries and mid-word', () => {
    const wordBound = subsequenceMatch('термин', 'Резкость терминатора');
    expect(wordBound.matched).toBe(true);
    expect(wordBound.indices).toEqual([9, 10, 11, 12, 13, 14]);

    const midWord = subsequenceMatch('хова', 'Шероховатость');
    expect(midWord.matched).toBe(true);
    expect(midWord.indices).toEqual([4, 5, 6, 7]);
    expect(wordBound.score).toBeGreaterThan(midWord.score);
  });

  it('matches non-contiguous ordered subsequences and ignores spaces in query', () => {
    const r1 = subsequenceMatch('шрх', 'Шероховатость');
    expect(r1.matched).toBe(true);
    expect(r1.indices).toEqual([0, 2, 4]);

    const r2 = subsequenceMatch('трм', 'Резкость терминатора');
    expect(r2.matched).toBe(true);
    expect(r2.indices).toEqual([9, 11, 12]);

    const r3 = subsequenceMatch('тон лст', 'Диапазон тонов листвы');
    expect(r3.matched).toBe(true);
    // All matched characters appear in strict ascending index order
    for (let i = 1; i < r3.indices.length; i++) {
      expect(r3.indices[i]).toBeGreaterThan(r3.indices[i - 1]);
    }
  });

  it('rejects out-of-order characters and empty queries', () => {
    expect(subsequenceMatch('хрш', 'Шероховатость').matched).toBe(false);
    expect(subsequenceMatch('мрт', 'Резкость терминатора').matched).toBe(false);
    expect(subsequenceMatch('', 'Шероховатость').matched).toBe(false);
    expect(subsequenceMatch('   ', 'Шероховатость').matched).toBe(false);
  });

  it('treats Russian ё and е as equivalent in both query and target', () => {
    const a = subsequenceMatch('четк', 'Чёткость терминатора');
    expect(a.matched).toBe(true);
    expect(a.indices).toEqual([0, 1, 2, 3]);

    const b = subsequenceMatch('шёр', 'Шероховатость');
    expect(b.matched).toBe(true);
    expect(b.indices).toEqual([0, 1, 2]);
  });

  it('ranks prefix > word-boundary substring > mid-word substring > non-contiguous subsequence', () => {
    const prefix = subsequenceMatch('свет', 'Свет солнца');
    const boundary = subsequenceMatch('свет', 'Живописный свет');
    const mid = subsequenceMatch('свет', 'Подсветка граней');
    const nonContig = subsequenceMatch('свет', 'Сила вращения теней');

    expect(prefix.matched && boundary.matched && mid.matched && nonContig.matched).toBe(true);
    expect(prefix.score).toBeGreaterThan(boundary.score);
    expect(boundary.score).toBeGreaterThan(mid.score);
    expect(mid.score).toBeGreaterThan(nonContig.score);
  });
});

describe('paramSearch: searchParameters', () => {
  const CATALOG = [
    { id: 'roughness', label: 'Шероховатость', aliases: ['roughness', 'матовость'] },
    { id: 'termSharp', label: 'Резкость терминатора', aliases: ['четкость терминатора'] },
    { id: 'bloomStrength', label: 'Сила свечения (Bloom)', aliases: ['блум сила', 'bloom strength'] },
    { id: 'bloomEnabled', label: 'Свечение (Bloom)', aliases: ['блум', 'bloom'] },
    { id: 'edgeWear', label: 'Износ кромок', aliases: ['подсветка граней', 'edge wear'] },
    { id: 'sunIntensity', label: 'Интенсивность солнца', aliases: ['сила солнца'] },
  ];

  it('finds parameters via ordered subsequence across labels and Russian aliases (e.g. блм -> Bloom)', () => {
    const resRough = searchParameters('шрх', CATALOG);
    expect(resRough.map((r) => r.item.id)).toEqual(['roughness']);
    expect(resRough[0].indices).toEqual([0, 2, 4]);

    const resTerm = searchParameters('трм', CATALOG);
    expect(resTerm.map((r) => r.item.id)).toEqual(['termSharp']);
    expect(resTerm[0].indices).toEqual([9, 11, 12]);

    const resBloom = searchParameters('блм', CATALOG);
    const bloomIds = resBloom.map((r) => r.item.id);
    expect(bloomIds).toContain('bloomStrength');
    expect(bloomIds).toContain('bloomEnabled');
  });

  it('ranks direct label matches above alias-only matches and returns [] for empty query', () => {
    expect(searchParameters('', CATALOG)).toEqual([]);
    expect(searchParameters('   ', CATALOG)).toEqual([]);

    const items = [
      { id: 'aliasHit', label: 'Износ кромок', aliases: ['свет граней'] },
      { id: 'prefixHit', label: 'Свечение (Bloom)', aliases: ['блум'] },
      { id: 'wordHit', label: 'Контровой свет (Rim)', aliases: ['рим'] },
    ];
    const ranked = searchParameters('свет', items);
    expect(ranked.map((r) => r.item.id)).toEqual(['wordHit', 'aliasHit']);
    expect(ranked[0].indices.length).toBe(4);
    expect(ranked[1].indices).toEqual([]);
  });
});
