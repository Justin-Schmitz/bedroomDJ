import * as path from 'path';

export interface ExportCue {
    slot: number;          // 0–7
    position_ms: number;
    label: string;
    color: string;         // #RRGGBB
}

export interface ExportTrack {
    file_path: string;
    title: string;
    artist: string;
    duration_ms: number;
    bpm?: number;
    key_camelot?: string;
    position: number;
    album?: string;
    genre?: string;
    sample_rate?: number;
    bitrate?: number;
    /** Hot cues (AI or user), exported as Rekordbox POSITION_MARKs. */
    cues?: ExportCue[];
    /** First downbeat (ms) of the beat grid, exported as the Rekordbox TEMPO anchor. */
    first_downbeat_ms?: number;
}

interface ExportPlaylist {
    name: string;
    playlist_id: string;
    tracks: ExportTrack[];
}

/**
 * Export playlist as M3U (standard extended M3U with #EXTINF metadata).
 * Compatible with VLC, Winamp, Traktor, Serato, and most DJ software.
 */
export function exportM3U(playlist: ExportPlaylist): string {
    const lines: string[] = ['#EXTM3U', `#PLAYLIST:${playlist.name}`, ''];

    for (const t of playlist.tracks) {
        const durationSec = Math.round((t.duration_ms ?? 0) / 1000);
        const info = `#EXTINF:${durationSec},${t.artist} - ${t.title}`;
        const meta = [
            t.bpm ? `#EXTTAG:BPM:${t.bpm.toFixed(1)}` : null,
            t.key_camelot ? `#EXTTAG:KEY:${t.key_camelot}` : null,
        ].filter(Boolean).join('\n');

        lines.push(info);
        if (meta) lines.push(meta);
        lines.push(t.file_path.replace(/\\/g, '/'));
        lines.push('');
    }

    return lines.join('\n');
}

const xmlAttr = (s: string) =>
    String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        // XML 1.0 forbids most control characters.
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

/**
 * Rekordbox Location URL: file://localhost/ + the path with forward slashes,
 * each segment percent-encoded (spaces, #, ?, %, non-ASCII), drive letter kept.
 */
export function rekordboxLocation(filePath: string): string {
    const parts = filePath.replace(/\\/g, '/').replace(/^\/+/, '').split('/');
    const enc = parts.map((seg, i) => (i === 0 && /^[A-Za-z]:$/.test(seg) ? seg : encodeURIComponent(seg)));
    return `file://localhost/${enc.join('/')}`;
}

const KIND: Record<string, string> = {
    '.mp3': 'MP3 File', '.wav': 'WAV File', '.aiff': 'AIFF File', '.aif': 'AIFF File',
    '.flac': 'FLAC File', '.m4a': 'M4A File', '.aac': 'AAC File', '.ogg': 'OGG File',
};

function rgb(hex: string): [number, number, number] {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex);
    const v = m ? parseInt(m[1], 16) : 0xffffff;
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

/** Camelot → the key names Rekordbox shows and parses in Tonality (it does not read Camelot codes). */
const CAMELOT_TO_KEY: Record<string, string> = {
    '1A': 'Abm', '2A': 'Ebm', '3A': 'Bbm', '4A': 'Fm', '5A': 'Cm', '6A': 'Gm',
    '7A': 'Dm', '8A': 'Am', '9A': 'Em', '10A': 'Bm', '11A': 'F#m', '12A': 'Dbm',
    '1B': 'B', '2B': 'F#', '3B': 'Db', '4B': 'Ab', '5B': 'Eb', '6B': 'Bb',
    '7B': 'F', '8B': 'C', '9B': 'G', '10B': 'D', '11B': 'A', '12B': 'E',
};
export function rekordboxTonality(camelot?: string): string | undefined {
    if (!camelot) return undefined;
    return CAMELOT_TO_KEY[camelot.trim().toUpperCase()];
}

/**
 * Export playlist as Rekordbox XML (Pioneer "rekordbox xml" import).
 * Tracks carry a TEMPO anchor (first downbeat, BPM, 4/4) and their hot cues as
 * POSITION_MARK Type="0" Num="0..7" with the pad colours.
 */
export function exportRekordboxXml(playlist: ExportPlaylist): string {
    // TrackID: 1-based and unique (playlist positions can start at 0).
    const tracks = playlist.tracks.map((t, i) => {
        const tonality = rekordboxTonality(t.key_camelot);
        const attrs = [
            `TrackID="${i + 1}"`,
            `Name="${xmlAttr(t.title)}"`,
            `Artist="${xmlAttr(t.artist)}"`,
            t.album ? `Album="${xmlAttr(t.album)}"` : '',
            t.genre ? `Genre="${xmlAttr(t.genre)}"` : '',
            `Kind="${KIND[path.extname(t.file_path).toLowerCase()] ?? 'Audio File'}"`,
            `TotalTime="${Math.round((t.duration_ms ?? 0) / 1000)}"`,
            t.sample_rate ? `SampleRate="${t.sample_rate}"` : '',
            t.bitrate ? `BitRate="${Math.round(t.bitrate > 10000 ? t.bitrate / 1000 : t.bitrate)}"` : '',
            t.bpm ? `AverageBpm="${t.bpm.toFixed(2)}"` : '',
            tonality ? `Tonality="${tonality}"` : '',
            `Location="${xmlAttr(rekordboxLocation(t.file_path))}"`,
        ].filter(Boolean).join(' ');
        const inner: string[] = [];
        if (t.bpm && t.first_downbeat_ms != null) {
            inner.push(`      <TEMPO Inizio="${(Math.max(0, t.first_downbeat_ms) / 1000).toFixed(3)}" Bpm="${t.bpm.toFixed(2)}" Metro="4/4" Battito="1" />`);
        }
        for (const c of [...(t.cues ?? [])].sort((a, b) => a.slot - b.slot)) {
            if (c.slot < 0 || c.slot > 7) continue;
            const [r, g, b] = rgb(c.color);
            inner.push(`      <POSITION_MARK Name="${xmlAttr(c.label)}" Type="0" Start="${(Math.max(0, c.position_ms) / 1000).toFixed(3)}" Num="${c.slot}" Red="${r}" Green="${g}" Blue="${b}" />`);
        }
        return inner.length ? `    <TRACK ${attrs}>\n${inner.join('\n')}\n    </TRACK>` : `    <TRACK ${attrs} />`;
    }).join('\n');
    const entries = playlist.tracks.map((_t, i) => `        <TRACK Key="${i + 1}" />`).join('\n');
    return `<?xml version="1.0" encoding="UTF-8"?>
<DJ_PLAYLISTS Version="1.0.0">
  <PRODUCT Name="bedroomDJ" Version="1.0.0" Company="bedroomDJ" />
  <COLLECTION Entries="${playlist.tracks.length}">
${tracks}
  </COLLECTION>
  <PLAYLISTS>
    <NODE Type="0" Name="ROOT" Count="1">
      <NODE Name="${xmlAttr(playlist.name)}" Type="1" KeyType="0" Entries="${playlist.tracks.length}">
${entries}
      </NODE>
    </NODE>
  </PLAYLISTS>
</DJ_PLAYLISTS>
`;
}

/**
 * Export playlist as CSV (compatible with Excel, Serato history import, basic DJ set logs).
 */
export function exportCsv(playlist: ExportPlaylist): string {
    const header = '#,Title,Artist,Duration,BPM,Key,File\n';
    const rows = playlist.tracks.map(t => {
        const dur = `${Math.floor((t.duration_ms ?? 0) / 60000)}:${String(Math.floor(((t.duration_ms ?? 0) % 60000) / 1000)).padStart(2, '0')}`;
        const cols = [
            t.position,
            `"${t.title.replace(/"/g, '""')}"`,
            `"${t.artist.replace(/"/g, '""')}"`,
            dur,
            t.bpm?.toFixed(1) ?? '',
            t.key_camelot ?? '',
            `"${t.file_path.replace(/"/g, '""')}"`,
        ];
        return cols.join(',');
    });
    return header + rows.join('\n');
}
