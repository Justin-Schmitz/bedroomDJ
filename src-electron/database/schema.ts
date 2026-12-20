export const SCHEMA = `
CREATE TABLE IF NOT EXISTS tracks (
    track_id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    artist TEXT NOT NULL DEFAULT 'Unknown Artist',
    album TEXT,
    year INTEGER,
    file_path TEXT NOT NULL UNIQUE,
    file_sha256 TEXT,
    duration_ms INTEGER,
    file_format TEXT,
    bitrate INTEGER,
    sample_rate INTEGER,
    fingerprint TEXT,
    quality_flag INTEGER DEFAULT 0,
    is_analyzed BOOLEAN DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    analyzed_at DATETIME
);

CREATE TABLE IF NOT EXISTS audio_features (
    track_id TEXT PRIMARY KEY REFERENCES tracks(track_id) ON DELETE CASCADE,
    bpm REAL,
    bpm_confidence REAL,
    key_camelot TEXT,
    key_name TEXT,
    key_confidence REAL,
    energy REAL,
    danceability REAL,
    loudness_lufs REAL,
    intro_end_ms INTEGER,
    drop_start_ms INTEGER,
    outro_start_ms INTEGER,
    phrase_boundaries_json TEXT,
    vocal_segments_json TEXT,
    beatgrid_json TEXT,
    mfccs_json TEXT,
    chroma_json TEXT
);

CREATE TABLE IF NOT EXISTS classifications (
    track_id TEXT PRIMARY KEY REFERENCES tracks(track_id) ON DELETE CASCADE,
    genre_primary TEXT,
    genre_secondary TEXT,
    mood_primary TEXT,
    mood_secondary TEXT,
    genre_confidence REAL,
    mood_confidence REAL,
    raw_scores_json TEXT
);

CREATE TABLE IF NOT EXISTS playlists (
    playlist_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT,
    energy_arc TEXT DEFAULT 'wave',
    total_duration_ms INTEGER DEFAULT 0,
    track_count INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS playlist_tracks (
    playlist_id TEXT REFERENCES playlists(playlist_id) ON DELETE CASCADE,
    track_id TEXT REFERENCES tracks(track_id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    cue_in_ms INTEGER DEFAULT 0,
    cue_out_ms INTEGER,
    transition_type TEXT DEFAULT 'equal_power',
    transition_duration_ms INTEGER DEFAULT 8000,
    automation_json TEXT,
    PRIMARY KEY (playlist_id, position)
);

-- Performance indexes
CREATE INDEX IF NOT EXISTS idx_features_bpm ON audio_features(bpm);
CREATE INDEX IF NOT EXISTS idx_features_key ON audio_features(key_camelot);
CREATE INDEX IF NOT EXISTS idx_features_energy ON audio_features(energy);
CREATE INDEX IF NOT EXISTS idx_class_genre ON classifications(genre_primary, mood_primary);
CREATE INDEX IF NOT EXISTS idx_tracks_analyzed ON tracks(is_analyzed);
CREATE INDEX IF NOT EXISTS idx_tracks_artist ON tracks(artist);

-- Beat grid + section analysis (Beat This! / librosa, spectral or MERT segmentation).
-- Kept apart from audio_features, which the main analysis rewrites with INSERT OR REPLACE.
CREATE TABLE IF NOT EXISTS track_structure (
    track_id TEXT PRIMARY KEY REFERENCES tracks(track_id) ON DELETE CASCADE,
    bpm REAL,
    duration_ms REAL,
    beats_json TEXT NOT NULL DEFAULT '[]',
    downbeats_json TEXT NOT NULL DEFAULT '[]',
    sections_json TEXT NOT NULL DEFAULT '[]',
    backend_json TEXT,
    analyzed_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 512-dim audio embedding per track: tells two files of the same song apart from two similar songs.
CREATE TABLE IF NOT EXISTS embeddings (
    track_id TEXT PRIMARY KEY REFERENCES tracks(track_id) ON DELETE CASCADE,
    embedding_json TEXT NOT NULL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Is the file a mixable music track (no dropouts, has a kick/bass)? See audio/mixability.ts.
CREATE TABLE IF NOT EXISTS track_mixability (
    track_id TEXT PRIMARY KEY REFERENCES tracks(track_id) ON DELETE CASCADE,
    gaps INTEGER NOT NULL,
    silence_ratio REAL NOT NULL,
    quiet_ratio REAL NOT NULL,
    bass_ratio REAL NOT NULL,
    measured_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 8 hot-cue pads per track. source='user' rows are never overwritten by AI generation.
CREATE TABLE IF NOT EXISTS hot_cues (
    track_id TEXT NOT NULL REFERENCES tracks(track_id) ON DELETE CASCADE,
    slot INTEGER NOT NULL CHECK (slot BETWEEN 0 AND 7),
    position_ms REAL NOT NULL CHECK (position_ms >= 0),
    label TEXT NOT NULL,
    color TEXT NOT NULL,
    source TEXT NOT NULL CHECK (source IN ('ai', 'user')),
    basis TEXT NOT NULL DEFAULT 'structure',
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (track_id, slot)
);

`;

// Column additions, each run once; "duplicate column" errors are ignored (see DatabaseManager.init).
export const COLUMN_MIGRATIONS: string[] = [
    `ALTER TABLE tracks ADD COLUMN grouping TEXT`,
    // Imported libraries are all tracks the DJ already plays: 'kept'. New arrivals are inserted as 'new'.
    `ALTER TABLE tracks ADD COLUMN status TEXT NOT NULL DEFAULT 'kept'`,
    `ALTER TABLE tracks ADD COLUMN rating INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE audio_features ADD COLUMN phrase_boundaries_json TEXT`,
    `ALTER TABLE audio_features ADD COLUMN vocal_segments_json TEXT`,
    `ALTER TABLE audio_features ADD COLUMN beatgrid_json TEXT`,
    `ALTER TABLE track_mixability ADD COLUMN audible_end_ms REAL`,
    `ALTER TABLE track_mixability ADD COLUMN bass_in_ms REAL`,
    `ALTER TABLE track_mixability ADD COLUMN bass_in_rule INTEGER`,
];

/** Tables of the AI DJ app this one does not use; dropped from an imported library. */
export const RETIRED_TABLES = ['schema_migrations', 'artists', 'custom_tags', 'stem_cache', 'waveform_cache',
    'user_settings', 'audit_log', 'smart_folders', 'track_vocals'];
