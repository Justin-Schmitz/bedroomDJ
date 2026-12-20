/**
 * The set tag a file carries: its Grouping field, else its first plain comment.
 * Taggers that mark tracks for an event or a month ("xmas_party_2026") write it there.
 * Our own "Energy:0.72" comment (see tagger.ts) is not a tag.
 */
export function fileTag(common: { grouping?: unknown; comment?: unknown } | null | undefined): string | null {
  const clean = (v: unknown): string => {
    const s = typeof v === 'string' ? v : v && typeof (v as any).text === 'string' ? (v as any).text : '';
    return s.replace(/\0/g, '').trim();
  };
  const grouping = clean(common?.grouping);
  if (grouping) return grouping;
  const comments = Array.isArray(common?.comment) ? common!.comment as unknown[] : common?.comment != null ? [common.comment] : [];
  for (const c of comments) {
    const s = clean(c);
    // A tag is one short word-like value; a sentence, a URL or our energy note is not.
    if (s && s.length <= 64 && !/\s/.test(s) && !/^Energy:/i.test(s) && !/^https?:/i.test(s)) return s;
  }
  return null;
}
