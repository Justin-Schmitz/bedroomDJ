import { describe, it, expect } from 'vitest';
import { parseBuffer } from 'music-metadata';
import { setTagAndGenre } from '../src-electron/database/library';

/** An ID3v2.3 text frame (Latin-1). */
function frame(id: string, text: string, prefix = ''): Buffer {
  const body = Buffer.concat([Buffer.from([0]), Buffer.from(prefix + text, 'latin1')]);
  const head = Buffer.alloc(10);
  head.write(id, 0, 'latin1');
  head.writeUInt32BE(body.length, 4);
  return Buffer.concat([head, body]);
}

/** A tagged MP3 as the pipeline leaves one: ID3v2.3, then MPEG frames. */
function mp3(frames: Buffer[]): Buffer {
  const tag = Buffer.concat(frames);
  const head = Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, (tag.length >> 21) & 0x7f, (tag.length >> 14) & 0x7f, (tag.length >> 7) & 0x7f, tag.length & 0x7f]);
  const audio = Buffer.alloc(417 * 20);
  for (let i = 0; i < 20; i++) audio.set([0xff, 0xfb, 0x90, 0x00], i * 417);
  return Buffer.concat([head, tag, audio]);
}

describe('tags read from a file', () => {
  it('takes the genre and the set tag from Grouping', async () => {
    const meta = await parseBuffer(mp3([frame('TCON', 'Tech House'), frame('TIT1', 'xmas_party_2026'), frame('COMM', 'other', 'eng\0')]), { mimeType: 'audio/mpeg' });
    expect(setTagAndGenre(meta.common)).toEqual({ grouping: 'xmas_party_2026', genre: 'Tech House' });
  });
  it('falls back to the comment for the set tag, and has no genre when the file has none', async () => {
    const meta = await parseBuffer(mp3([frame('COMM', 'december_2026', 'eng\0')]), { mimeType: 'audio/mpeg' });
    expect(setTagAndGenre(meta.common)).toEqual({ grouping: 'december_2026', genre: null });
  });
});
