/**
 * A set tag as it is written into the files: lower case, words joined by underscores
 * ("Xmas Party 2026" → "xmas_party_2026"). Empty when nothing usable is left.
 */
export function cleanTag(text: string | null | undefined): string {
  return String(text ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 64);
}
