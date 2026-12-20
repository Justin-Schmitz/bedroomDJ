import { describe, it, expect } from 'vitest';
import { buildWideSet, SetCandidate } from '../src-electron/playlist/setBuilder';

const t = (id: string, bpm: number, key: string | null = null): SetCandidate => ({
  id, title: id, bpm, key, energy: null, durationMs: 200_000, mixInMs: 0, mixOutMs: 160_000, beatMs: null, grid: null, embedding: null, mix: null,
});

describe('buildWideSet', () => {
  const pool = [t('k', 174), t('a', 85.7), t('g', 129, '3A'), t('c', 105), t('e', 118.2, '6A'), t('b', 85.9), t('f', 122, '1A'),
    t('d', 114.2), t('h', 131), t('i', 136), t('j', 138.5), t('short', 120.3)];
  pool[pool.length - 1].durationMs = 60_000;

  it('keeps every track, whatever its tempo or length', () => {
    const set = buildWideSet(pool);
    expect(set.tracks.map(x => x.id).sort()).toEqual(pool.map(x => x.id).sort());
  });

  it('runs tempo groups from slow to fast, each no wider than the beat-match window', () => {
    const set = buildWideSet(pool);
    const groupOf = (bpm: number) => [[85, 86], [105, 115], [118, 130], [131, 139], [174, 174]].findIndex(([lo, hi]) => bpm >= lo && bpm <= hi);
    const groups = set.tracks.map(x => groupOf(x.bpm));
    expect(groups).toEqual([...groups].sort((a, b) => a - b));
    expect(set.notes[0]).toContain('5 tempo groups');
    expect(set.window).toEqual([85.7, 174]);
  });

  it('honours exclusions and refuses an empty pool', () => {
    expect(buildWideSet(pool, { excludeIds: ['k'] }).tracks.some(x => x.id === 'k')).toBe(false);
    expect(() => buildWideSet([])).toThrow();
  });
});
