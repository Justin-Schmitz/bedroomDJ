import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorText } from './api';
import { CuePoint, Track } from './types';

export interface Player {
  track: Track | null;
  playing: boolean;
  /** Seconds. */
  time: number;
  duration: number;
  cues: CuePoint[];
  error: string;
  /** Load and play a track; `fromDrop` starts where the beat comes in instead of at the top. */
  play: (track: Track, fromDrop: boolean) => void;
  toggle: () => void;
  seek: (seconds: number) => void;
  stop: () => void;
}

/** One audio element for auditioning tracks: no decks, no mixing. */
export function usePlayer(): Player {
  const audio = useRef<HTMLAudioElement | null>(null);
  const url = useRef('');
  const wanted = useRef('');
  const [track, setTrack] = useState<Track | null>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [cues, setCues] = useState<CuePoint[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    const el = new Audio();
    audio.current = el;
    const onTime = () => setTime(el.currentTime);
    const onMeta = () => setDuration(Number.isFinite(el.duration) ? el.duration : 0);
    const onPlay = () => setPlaying(true), onPause = () => setPlaying(false);
    el.addEventListener('timeupdate', onTime);
    el.addEventListener('loadedmetadata', onMeta);
    el.addEventListener('play', onPlay);
    el.addEventListener('pause', onPause);
    return () => { el.pause(); el.removeAttribute('src'); if (url.current) URL.revokeObjectURL(url.current); };
  }, []);

  const play = useCallback(async (t: Track, fromDrop: boolean) => {
    const el = audio.current!;
    wanted.current = t.track_id;
    setTrack(t); setError(''); setTime(0); setCues([]);
    el.pause();
    try {
      const [bytes, points] = await Promise.all([api.audio(t.track_id), api.cues(t.track_id)]);
      if (wanted.current !== t.track_id) return;       // another track was chosen meanwhile
      if (url.current) URL.revokeObjectURL(url.current);
      url.current = URL.createObjectURL(new Blob([bytes]));
      el.src = url.current;
      setCues(points);
      const drop = points.find(p => p.label === 'Drop');
      if (fromDrop && drop) el.currentTime = drop.position_ms / 1000;
      await el.play();
    } catch (e) {
      // AbortError: paused or replaced before it started; not a fault.
      if (wanted.current === t.track_id && (e as Error)?.name !== 'AbortError') setError(errorText(e));
    }
  }, []);

  const toggle = useCallback(() => { const el = audio.current!; if (!el.src) return; if (el.paused) void el.play(); else el.pause(); }, []);
  const seek = useCallback((s: number) => { const el = audio.current!; if (el.src) el.currentTime = Math.max(0, Math.min(s, el.duration || s)); }, []);
  const stop = useCallback(() => {
    const el = audio.current!;
    wanted.current = '';
    el.pause(); el.removeAttribute('src'); el.load();
    setTrack(null); setTime(0); setDuration(0); setCues([]);
  }, []);

  return { track, playing, time, duration, cues, error, play, toggle, seek, stop };
}
