export type EnergyArc = 'build' | 'peak' | 'cool-down' | 'wave';
/** 'new' = arrived and not yet reviewed; 'kept' = reviewed and staying. Dropped tracks are removed. */
export type TrackStatus = 'new' | 'kept';

export interface Track {
  track_id: string;
  title: string;
  artist: string;
  album?: string;
  file_path: string;
  duration_ms: number;
  sample_rate?: number;
  bitrate?: number;
  /** The file's set tag (Grouping, else a plain comment), e.g. "xmas_party_2026". */
  grouping?: string | null;
  status: TrackStatus;
  /** 0 = not rated, else 1–5 stars. */
  rating: number;
  /** 0 = waiting, 1 = analysed, -1 = analysis failed. */
  is_analyzed: number;
  /** 1 once the beat grid and cues exist (what set building needs). */
  has_grid?: number;
  bpm?: number;
  key_camelot?: string;
  energy?: number;
  genre_primary?: string;
  created_at: string;
}

export interface PlaylistTrack {
  position: number;
  track: Track;
  cue_in_ms: number;
  cue_out_ms: number;
}

export interface Playlist {
  playlist_id: string;
  name: string;
  total_duration_ms: number;
  track_count: number;
  energy_arc: EnergyArc;
  tracks: PlaylistTrack[];
  created_at: string;
  /** What the set builder decided or could not do (returned when a set is built). */
  notes?: string[];
}

export interface SetParams {
  name: string;
  /** Only tracks whose file tag is exactly this; empty = the whole library. */
  tag?: string;
  /** Order every matching track across tempo groups; the length and energy shape are ignored. */
  use_all_tracks: boolean;
  duration_minutes: number;
  mood_arc: EnergyArc;
  /** Leave out tracks rated below this many stars (0 = no filter; unrated tracks count as 0). */
  min_rating?: number;
}

export interface CuePoint { label: string; position_ms: number }
