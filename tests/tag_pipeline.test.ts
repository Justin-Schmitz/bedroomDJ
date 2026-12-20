import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { cleanTag } from '../src-electron/tag';
import { importDjTools } from '../src-electron/pipeline';

describe('set tag', () => {
  it('is written the way the files carry it', () => {
    expect(cleanTag('Xmas Party 2026')).toBe('xmas_party_2026');
    expect(cleanTag('  december_2026 ')).toBe('december_2026');
    expect(cleanTag('--month')).toBe('month');
    expect(cleanTag('')).toBe('');
  });
});

describe('DJ Tools import', () => {
  it('copies settings and remembered data once, with openDJ smart lists off', () => {
    const from = fs.mkdtempSync(path.join(os.tmpdir(), 'bdj-from-')), to = fs.mkdtempSync(path.join(os.tmpdir(), 'bdj-to-'));
    fs.mkdirSync(path.join(from, 'data'));
    fs.writeFileSync(path.join(from, 'settings.ini'), '[folders]\nlibrary = ~/Music/DJ\n\n[opendj]\napp =\nmonth_lists = yes\n');
    fs.writeFileSync(path.join(from, 'data', 'downloaded.txt'), 'youtube abc\n');
    expect(importDjTools(path.join(from, 'settings.ini'), to)).toBe(true);
    const text = fs.readFileSync(path.join(to, 'settings.ini'), 'utf-8');
    expect(text).toContain('library = ~/Music/DJ');
    expect(text).toContain('month_lists = no');
    expect(text).not.toContain('month_lists = yes');
    expect(fs.readFileSync(path.join(to, 'data', 'downloaded.txt'), 'utf-8')).toBe('youtube abc\n');
    // A second run leaves the app's own settings alone.
    fs.writeFileSync(path.join(to, 'settings.ini'), 'mine');
    expect(importDjTools(path.join(from, 'settings.ini'), to)).toBe(false);
    expect(fs.readFileSync(path.join(to, 'settings.ini'), 'utf-8')).toBe('mine');
  });
  it('does nothing without DJ Tools', () => {
    expect(importDjTools('', fs.mkdtempSync(path.join(os.tmpdir(), 'bdj-none-')))).toBe(false);
  });
});
