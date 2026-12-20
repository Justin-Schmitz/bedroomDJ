import { describe, it, expect } from 'vitest';
import { fileTag } from '../src-electron/database/fileTag';

describe('fileTag', () => {
  it('takes the grouping field first', () => {
    expect(fileTag({ grouping: 'xmas_party_2026', comment: ['other'] })).toBe('xmas_party_2026');
  });
  it('falls back to the first plain comment', () => {
    expect(fileTag({ comment: ['Energy:0.72', 'xmas_party_2026'] })).toBe('xmas_party_2026');
  });
  it('reads comment objects and strips padding', () => {
    expect(fileTag({ comment: [{ text: ' 2026_12\0' }] })).toBe('2026_12');
  });
  it('ignores sentences, links and empty values', () => {
    expect(fileTag({ grouping: ' ', comment: ['Bought on a great site', 'https://example.com/x'] })).toBeNull();
    expect(fileTag({})).toBeNull();
    expect(fileTag(null)).toBeNull();
  });
});
