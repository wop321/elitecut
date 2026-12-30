import { Fragment, useEffect, useRef, useState, type DragEvent, type PointerEvent } from 'react';
import {
  ASSET_MIME,
  addAsset,
  editActive,
  removeSelection,
  split,
  toMarker,
  toggleMarker,
  zoomBy,
} from '../app/actions';
import { onVisuals } from '../engine/assetVisuals';
import { player } from '../engine/player';
import {
  addTrack,
  clipDuration,
  clipEnd,
  findClip,
  moveClips,
  projectDuration,
  quantize,
  splitClips,
  removeTrack,
  snap,
  snapPoints,
  trimClip,
  updateTrack,
} from '../model/ops';
import type { Clip, Track, TrackKind, Us } from '../model/types';
import { importFiles } from '../state/media';
import { editor, useEditor } from '../state/store';
import {
  RULER_HEIGHT,
  TRACK_COLORS,
  drawOverview,
  drawRuler,
  drawTracks,
  prepare,
  rowHeight,
  splitTracks,
  timeToX,
  trackAt,
  tracksHeight,
  xToTime,
  type Rows,
  type TracksScene,
  type View,
} from './drawTimeline';
import { Edge, Tool } from './controls';
import { timecode } from './format';
import { Icon } from './Icon';
import { LevelBox } from './MixerFader';
import { LevelMeter } from './MixerMeter';

/** Width of the track heads, by page. */
const SIDES: Record<Rows, number> = { cut: 232, edit: 258, sound: 230, small: 258 };
/** Space before the start of a free timeline. */
const MARGIN = 2;
const OVERVIEW_HEIGHT = 89;
const EDGE = 7;
/** Height of the bar between video and sound. */
const BAR = 7;
const SNAP_PIXELS = 8;

/** Shows the tools that are on in the accent colour. */
const TOOLS =
  '[&_.tool]:h-6 [&_.tool]:min-w-6 [&_.tool[aria-pressed=true]]:text-bright';

function Pointers() {
  const tool = useEditor((s) => s.tool);
  return (
    <span className="flex gap-2 [&_.tool[aria-pressed=true]]:text-mark!">
      <Tool size={17} icon="pointer" label="Selection tool" shortcut="A" on={tool === 'select'} onClick={() => editor().set({ tool: 'select' })} />
      <Tool size={17} icon="blade" label="Blade tool" shortcut="B" on={tool === 'blade'} onClick={() => editor().set({ tool: 'blade' })} />
    </span>
  );
}

function Snapping() {
  const snapping = useEditor((s) => s.snapping);
  return <Tool size={17} icon="snap" label="Snapping" shortcut="N" on={snapping} onClick={() => editor().set({ snapping: !snapping })} />;
}

function Cuts() {
  const selected = useEditor((s) => s.selection.length > 0);
  return (
    <>
      <Tool size={17} icon="scissors" label="Split at playhead" shortcut="S" onClick={split} />
      <Tool size={17} icon="trash" label="Delete" shortcut="Del" disabled={!selected} onClick={() => removeSelection()} />
      <Tool size={17} icon="ripple" label="Delete and close the gap" shortcut="Shift+Del" disabled={!selected} onClick={() => removeSelection(true)} />
    </>
  );
}

function AddTrack({ named = false }: { named?: boolean }) {
  return (
    <label className={`relative ${named ? 'flex h-6 items-center gap-2 px-1 hover:text-bright' : 'tool'}`} title="Add track">
      <Icon name="addTrack" size={17} />
      {named && 'Add track'}
      <select
        className="absolute inset-0 w-full opacity-0"
        aria-label="Add track"
        value=""
        onChange={(e) => editor().commit((p) => addTrack(p, e.target.value as TrackKind))}
      >
        <option value="" disabled hidden />
        <option value="video">Video track</option>
        <option value="audio">Audio track</option>
        <option value="text">Text track</option>
      </select>
    </label>
  );
}

function Zoom() {
  const zoom = useEditor((s) => s.zoom);
  return (
    <>
      <Tool size={16} icon="zoomOut" label="Zoom out" shortcut="-" onClick={() => zoomBy(1 / 1.4)} />
      <input
        type="range"
        aria-label="Timeline zoom"
        className="w-24 min-w-0 shrink"
        min={Math.log(2)}
        max={Math.log(600)}
        step={0.01}
        value={Math.log(zoom)}
        onChange={(e) => editor().set({ zoom: Math.exp(e.target.valueAsNumber) })}
      />
      <Tool size={16} icon="zoomIn" label="Zoom in" shortcut="+" onClick={() => zoomBy(1.4)} />
    </>
  );
}

const Rule = () => <span className="mx-1 h-6 w-px shrink-0 bg-line" />;

function Speaker() {
  const muted = useEditor((s) => s.muted);
  return <Tool size={18} icon={muted ? 'speakerOff' : 'speaker'} label={muted ? 'Unmute preview' : 'Mute preview'} on={!muted} onClick={() => editor().set({ muted: !muted })} />;
}

/** Every timeline tool in one strip, above a free timeline. */
function ToolRow({ onFit, low = false, sound = false }: { onFit(): void; low?: boolean; sound?: boolean }) {
  const ready = useEditor((s) => s.activeAsset !== null);
  const marked = useEditor((s) => !!s.project.markers?.length);
  const content = useEditor((s) => projectDuration(s.project) > 0);
  return (
    <div role="toolbar" aria-label="Timeline tools" className={`grid ${low ? 'h-10' : 'h-12.5'} shrink-0 grid-cols-[1fr_auto_1fr] items-center overflow-hidden border-b border-line px-3.5 ${TOOLS}`}>
      <div className="flex">
        <AddTrack />
      </div>
      <div className="flex items-center gap-2">
        <Pointers />
        <Cuts />
        <Rule />
        <Tool size={18} icon="insert" label="Insert selected media at playhead" disabled={!ready} onClick={() => editActive('insert')} />
        <Tool size={18} icon="append" label="Append selected media" disabled={!ready} onClick={() => editActive('append')} />
        <Tool size={18} icon="top" label="Place selected media on top" disabled={!ready} onClick={() => editActive('top')} />
        <Rule />
        <Snapping />
        <Rule />
        <Tool size={16} icon="stepBack" label="Previous marker" shortcut="Shift+↑" disabled={!marked} onClick={() => toMarker(-1)} />
        <span className="[&_.tool]:text-[#2e8ae6]">
          <Tool size={15} icon="marker" label="Add or remove marker" shortcut="M" onClick={toggleMarker} />
        </span>
        <Tool size={16} icon="stepForward" label="Next marker" shortcut="Shift+↓" disabled={!marked} onClick={() => toMarker(1)} />
        <Rule />
        <Tool size={18} icon="fit" label="Zoom to fit the whole timeline" disabled={!content} onClick={onFit} />
        <Zoom />
      </div>
      <div className="flex justify-end">
        {!sound && <Speaker />}
      </div>
    </div>
  );
}

/** The same tools beside the ruler, where the overview takes the space above. */
function Toolbar({ side }: { side: number }) {
  return (
    <div className={`flex shrink-0 items-center justify-between border-r border-b border-line px-2.5 ${TOOLS}`} style={{ width: side, height: RULER_HEIGHT }}>
      <Pointers />
      <Cuts />
      <Snapping />
      <span className="[&_.tool]:text-[#2e8ae6]">
        <Tool size={15} icon="marker" label="Add or remove marker" shortcut="M" onClick={toggleMarker} />
      </span>
    </div>
  );
}

function Position({ side }: { side: number }) {
  const text = useEditor((s) => timecode(s.playhead, s.project.settings.fps));
  return (
    <div
      aria-label="Playhead position"
      className="grid shrink-0 place-items-center border-r border-b border-line text-[20px] leading-none text-ink tabular-nums"
      style={{ width: side, height: RULER_HEIGHT }}
    >
      {text}
    </div>
  );
}

/** The marked range beside the Fairlight tools and ruler. */
function Marks({ side }: { side: number }) {
  const { markIn, markOut } = useEditor((s) => s.project);
  const { fps } = useEditor((s) => s.project.settings);
  const length = useEditor((s) => projectDuration(s.project));
  const [from, to] = [markIn ?? 0, markOut ?? length];
  const rows = [
    ['markIn', 'In', from],
    ['markOut', 'Out', to],
    ['timer', 'Length', Math.max(0, to - from)],
  ] as const;
  return (
    <dl className="grid shrink-0 grid-rows-3 border-r border-line" style={{ width: side }}>
      {rows.map(([icon, name, time]) => (
        <div key={name} className="flex items-center gap-6 border-b border-line pl-8 text-ink">
          <dt title={name} aria-label={name}><Icon name={icon} size={14} /></dt>
          <dd className="tabular-nums">{timecode(time, fps)}</dd>
        </div>
      ))}
    </dl>
  );
}

const LETTERS: Record<TrackKind, string> = { video: 'V', audio: 'A', text: 'T' };

/** V1 is the lowest video track, and A1 the highest audio track. */
function trackId(tracks: readonly Track[], track: Track) {
  const same = tracks.filter((t) => t.kind === track.kind);
  const at = same.indexOf(track);
  return `${LETTERS[track.kind]}${track.kind === 'audio' ? at + 1 : same.length - at}`;
}

function TrackHeader({ track, id, rows }: { track: Track; id: string; rows: Rows }) {
  const { commit } = editor();
  const toggle = (key: 'muted' | 'solo' | 'hidden') => () =>
    commit((p) => updateTrack(p, track.id, { [key]: !track[key] }));
  const count = track.clips.length;
  const height = rowHeight(track, rows);
  const cut = rows === 'cut';
  const letter = 'grid size-4.5 place-items-center rounded-[2px] text-[10.5px] font-semibold';
  const off = cut ? 'text-dim hover:text-bright' : 'bg-raised text-dim hover:text-bright';
  const film = track.kind !== 'audio' && rows !== 'sound';
  const buttons = (
    <span className={`flex shrink-0 items-center ${cut ? 'gap-3' : 'gap-2'}`}>
      {film && (
        <button
          className={`${letter} ${track.hidden ? 'text-mark' : 'text-ink hover:text-bright'}`}
          onClick={toggle('hidden')}
          aria-pressed={track.hidden}
          title={track.hidden ? 'Show' : 'Hide'}
          aria-label={`Hide ${track.name}`}
        >
          <Icon name={track.hidden ? 'eyeOff' : 'film'} size={16} />
        </button>
      )}
      {track.kind !== 'text' && (
        <>
          <button
            className={`${letter} ${track.solo ? 'bg-[#d9a93a] text-black' : off}`}
            onClick={toggle('solo')}
            aria-pressed={!!track.solo}
            title={track.solo ? 'Turn solo off' : 'Solo'}
            aria-label={`Solo ${track.name}`}
          >
            S
          </button>
          <button
            className={`${letter} ${track.muted ? 'bg-mark text-white' : off}`}
            onClick={toggle('muted')}
            aria-pressed={track.muted}
            title={track.muted ? 'Unmute' : 'Mute'}
            aria-label={`Mute ${track.name}`}
          >
            M
          </button>
        </>
      )}
      {!count && (
        <button
          className="mini opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
          onClick={() => commit((p) => removeTrack(p, track.id))}
          title="Remove empty track"
          aria-label={`Remove ${track.name}`}
        >
          <Icon name="close" size={14} />
        </button>
      )}
    </span>
  );
  if (cut) {
    return (
      <div className="group flex border-r border-b border-line bg-base" style={{ height }} title={track.name}>
        <span className="flex min-w-0 flex-1 items-center justify-between px-3">
          <span className="truncate text-dim">{track.name}</span>
          {buttons}
        </span>
        <span className="grid w-7.5 shrink-0 place-items-center border-l border-line text-[11px]">{id}</span>
      </div>
    );
  }
  if (rows === 'sound') {
    return (
      <div className="group flex border-r border-b border-l-2 border-line bg-base" style={{ height, borderLeftColor: TRACK_COLORS.audio.edge }}>
        <div className="grid min-w-0 flex-1 grid-rows-2 pl-4.5">
          <span className="flex min-w-0 items-center border-b border-l border-line text-bright">
            <span className="w-10 shrink-0 text-center">{id}</span>
            <span className="flex h-full min-w-0 items-center border-l border-line pl-2.5"><span className="truncate" title={track.name}>{track.name}</span></span>
          </span>
          <span className="flex min-w-0 items-center justify-between border-l border-line px-2">
            <LevelBox name={track.name} value={track.volume ?? 1} onEdit={(volume) => (p) => updateTrack(p, track.id, { volume })} />
            {buttons}
          </span>
        </div>
        <div className="grid w-9 place-items-center border-l border-line py-1.5"><LevelMeter trackId={track.id} className="h-full w-2.5 outline-1 outline-[#3a3b40]" /></div>
      </div>
    );
  }
  const one = height < 70;
  return (
    <div
      className="group relative overflow-hidden border-r border-b border-l-2 border-line bg-base pl-3.5"
      style={{ height, borderLeftColor: TRACK_COLORS[track.kind].edge }}
    >
      <div className={`flex items-center gap-3.5 ${one ? 'h-full pr-2' : 'h-8 pl-9'}`}>
        <span className="grid h-5 w-8 shrink-0 place-items-center rounded-[3px] border border-[#4b4c52] text-[11px] font-semibold text-bright">{id}</span>
        {one && <span className="min-w-0 flex-1 truncate text-[12px] font-semibold text-bright">{track.name}</span>}
        {buttons}
      </div>
      {!one && (
        <div className="leading-[1.3]">
          <span className="block truncate text-[12px] font-semibold text-bright" title={track.name}>{track.name}</span>
          <span className="block truncate text-[11px] text-dim">{count === 1 ? '1 Clip' : `${count} Clips`}</span>
        </div>
      )}
    </div>
  );
}

type Hit = { clip: Clip; track: Track; edge: 'start' | 'end' | null };

interface TimelineProps {
  /**
   * fixed: the playhead stays in the middle and the timeline moves beneath it,
   * with an overview above. free: the playhead moves across the timeline.
   */
  mode: 'fixed' | 'free';
  /** Shows only tracks that can carry sound, as waveforms. */
  audioOnly?: boolean;
  /** Low rows, for a small timeline. */
  small?: boolean;
}

export function Timeline({ mode, audioOnly = false, small = false }: TimelineProps) {
  const allTracks = useEditor((s) => s.project.tracks);
  const visible = (list: readonly Track[]) =>
    audioOnly ? list.filter((t) => t.kind !== 'text') : list;
  const halves = splitTracks(visible(allTracks));
  const fixed = mode === 'fixed';
  const rows: Rows = audioOnly ? 'sound' : fixed ? 'cut' : small ? 'small' : 'edit';
  const SIDE = SIDES[rows];
  const splitKey = `split.tracks.${rows}`;
  /** Percent of the height that the video tracks have. Null until the bar is moved. */
  const [share, setShare] = useState(() => Number(localStorage.getItem(splitKey)) || null);
  const resizeHalves = (next: number | null) => {
    setShare(next);
    if (next) localStorage.setItem(splitKey, String(next));
    else localStorage.removeItem(splitKey);
  };
  /** How far the video tracks are scrolled up from the bar. */
  const lift = useRef(0);
  const bar = useRef<HTMLDivElement>(null);
  const spacer = useRef<HTMLDivElement>(null);
  const ruler = useRef<HTMLCanvasElement>(null);
  /** The two halves, each with its own scrolling. */
  const panes = useRef<(HTMLDivElement | null)[]>([]);
  const bodies = useRef<(HTMLCanvasElement | null)[]>([]);
  const overview = useRef<HTMLCanvasElement>(null);
  const overviewView = useRef<View>({ width: 0, scroll: 0, zoom: 1 });
  const view = useRef<View>({ width: 0, scroll: -MARGIN, zoom: editor().zoom, rows });
  const overlay = useRef<Pick<TracksScene, 'guide' | 'drop'>>({ guide: null, drop: null });
  const redraw = useRef(() => {});

  useEffect(() => {
    const v = view.current;
    let frame = 0;
    let lastPlayhead = -1;
    const draw = () => {
      frame = 0;
      if (!v.width) return;
      const shown = visible(editor().project.tracks);
      const { project, playhead, selection, missing } = editor();
      const { zoom } = editor();
      const x = timeToX(playhead, v);
      const onScreen = x >= 0 && x <= v.width;
      if (fixed) v.scroll = (playhead / 1e6) * zoom - v.width / 2;
      else {
        // Zoom around the playhead, and follow it when it leaves the view.
        if (zoom !== v.zoom) v.scroll = (playhead / 1e6) * zoom - (onScreen ? x : v.width / 2);
        else if (playhead !== lastPlayhead && !onScreen) v.scroll += x - v.width * 0.1;
        v.scroll = Math.max(-MARGIN, v.scroll);
      }
      v.zoom = zoom;
      lastPlayhead = playhead;
      if (!fixed) {
        const content = (projectDuration(project) / 1e6) * zoom + v.width * 0.5;
        spacer.current!.style.width = `${Math.max(content, v.scroll + MARGIN + v.width)}px`;
        const left = v.scroll + MARGIN;
        if (Math.abs(bar.current!.scrollLeft - left) >= 1) bar.current!.scrollLeft = left;
      }
      // The tracks have a scrollbar beside them and the ruler does not.
      ruler.current!.style.width = `${v.width}px`;
      drawRuler(prepare(ruler.current!, v.width, RULER_HEIGHT), v, project, playhead);
      splitTracks(shown).forEach((tracks, i) => {
        const canvas = bodies.current[i]!;
        const content = tracksHeight(tracks, v.rows);
        const height = Math.max(panes.current[i]!.clientHeight, content);
        canvas.style.height = `${height}px`;
        // Picture tracks stand on the line in the middle.
        drawTracks(
          prepare(canvas, v.width, height),
          v,
          { project, tracks, playhead, selection, missing, ...overlay.current },
          i ? 0 : height - content,
          height,
        );
      });

      if (!fixed) return;
      const o = overviewView.current;
      const seconds = Math.max(10, (projectDuration(project) / 1e6) * 1.05);
      o.width = overview.current!.parentElement!.clientWidth;
      o.zoom = (o.width - 18) / seconds;
      o.scroll = -14;
      drawOverview(
        prepare(overview.current!, o.width, OVERVIEW_HEIGHT),
        o,
        OVERVIEW_HEIGHT,
        { project, playhead, selection },
        { from: xToTime(0, v), to: xToTime(v.width, v) },
      );
    };
    redraw.current = () => {
      frame ||= requestAnimationFrame(draw);
    };

    const resize = new ResizeObserver(() => {
      v.width = bodies.current[0]!.parentElement!.clientWidth;
      // At once, so that the tracks keep up with the bar while it is dragged.
      cancelAnimationFrame(frame);
      const up = lift.current;
      draw();
      const pane = panes.current[0]!;
      pane.scrollTop = pane.scrollHeight - pane.clientHeight - up;
    });
    for (const pane of panes.current) resize.observe(pane!);
    // Begin with V1 in view, beside the middle line.
    panes.current[0]!.scrollTop = panes.current[0]!.scrollHeight;

    const unsubscribe = useEditor.subscribe(redraw.current);
    const offVisuals = onVisuals(redraw.current);

    // Registered by hand because React's wheel listeners cannot prevent scrolling.
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        zoomBy(Math.exp(-e.deltaY * 0.002));
      } else if (e.shiftKey || e.deltaX) {
        e.preventDefault();
        const by = e.deltaX || e.deltaY;
        if (fixed) player.seek(editor().playhead + (by / v.zoom) * 1e6);
        else {
          v.scroll += by;
          redraw.current();
        }
      }
    };
    const canvases = [ruler.current!, ...bodies.current.map((c) => c!)];
    for (const c of canvases) c.addEventListener('wheel', wheel, { passive: false });
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      unsubscribe();
      offVisuals();
      for (const c of canvases) c.removeEventListener('wheel', wheel);
    };
  }, [fixed, audioOnly]);

  const xOf = (e: { clientX: number }) => e.clientX - bodies.current[0]!.getBoundingClientRect().left;

  /** The track under the pointer, in whichever half it is over. */
  const trackUnder = (e: { clientY: number }, all: readonly Track[]): Track | null => {
    for (const [i, tracks] of splitTracks(visible(all)).entries()) {
      const pane = panes.current[i]!.getBoundingClientRect();
      if (e.clientY < pane.top || e.clientY >= pane.bottom) continue;
      const rect = bodies.current[i]!.getBoundingClientRect();
      const top = i ? 0 : rect.height - tracksHeight(tracks, rows);
      return trackAt(tracks, e.clientY - rect.top - top, rows);
    }
    return null;
  };

  const hit = (e: { clientX: number; clientY: number }): Hit | null => {
    const v = view.current;
    const x = xOf(e);
    const track = trackUnder(e, editor().project.tracks);
    const clip = track?.clips.find((c) => x >= timeToX(c.start, v) && x < timeToX(clipEnd(c), v));
    if (!track || !clip) return null;
    const zone = Math.min(EDGE, ((clipDuration(clip) / 1e6) * v.zoom) / 4);
    const edge =
      x - timeToX(clip.start, v) < zone ? 'start' : timeToX(clipEnd(clip), v) - x < zone ? 'end' : null;
    return { clip, track, edge };
  };

  const snapTo = (t: Us, points: Us[]) =>
    editor().snapping ? snap(t, points, (SNAP_PIXELS / view.current.zoom) * 1e6) : null;

  /** Follows the pointer until it is released. */
  const track = (e: PointerEvent<HTMLCanvasElement>, onMove: (m: { clientX: number }) => void) => {
    const canvas = e.currentTarget;
    canvas.setPointerCapture(e.pointerId);
    canvas.onpointermove = onMove;
    canvas.onlostpointercapture = () => {
      canvas.onpointermove = null;
      canvas.onlostpointercapture = null;
    };
  };

  /** Drags the timeline beneath a fixed playhead, or a free playhead along the timeline. */
  const pan = (e: PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    if (!fixed) {
      const seek = (m: { clientX: number }) => {
        const t = xToTime(xOf(m), view.current);
        player.seek(snapTo(t, snapPoints(editor().project, [], 0)) ?? t);
      };
      seek(e);
      track(e, seek);
      return;
    }
    const from = editor().playhead;
    track(e, (m) => {
      const t = from - ((m.clientX - e.clientX) / view.current.zoom) * 1e6;
      const { project } = editor();
      player.seek(snapTo(t, snapPoints(project, [], 0)) ?? t);
    });
  };

  const seekOverview = (e: PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const { left } = e.currentTarget.getBoundingClientRect();
    const seek = ({ clientX }: { clientX: number }) =>
      player.seek(xToTime(clientX - left, overviewView.current));
    seek(e);
    track(e, seek);
  };

  const press = (e: PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const canvas = e.currentTarget;
    const from = { x: e.clientX, y: e.clientY };
    const found = hit(e);
    const { selection, select, playhead } = editor();
    if (!found) {
      select([]);
      pan(e);
      return;
    }

    const { id } = found.clip;
    if (editor().tool === 'blade') {
      const { project, commit } = editor();
      const at = quantize(xToTime(xOf(e), view.current), project.settings.fps);
      commit((p) => splitClips(p, at, [id]));
      return;
    }
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      select(selection.includes(id) ? selection.filter((s) => s !== id) : [...selection, id]);
      return;
    }
    if (!selection.includes(id)) select([id]);
    player.pause();

    const before = editor().project;
    const { fps } = before.settings;
    const ids = editor().selection;
    const points = snapPoints(before, found.edge ? [id] : ids, playhead);
    const edges = ids.flatMap((i) => {
      const { clip } = findClip(before, i)!;
      return [clip.start, clipEnd(clip)];
    });
    let moved = false;

    const move = (m: { clientX: number; clientY: number }) => {
      const delta = Math.round(((m.clientX - from.x) / view.current.zoom) * 1e6);
      if (found.edge) {
        const at = (found.edge === 'start' ? found.clip.start : clipEnd(found.clip)) + delta;
        const snapped = snapTo(at, points);
        overlay.current.guide = snapped;
        editor().preview(trimClip(before, id, found.edge, snapped ?? quantize(at, fps)));
        return;
      }
      let best: { shift: Us; at: Us } | null = null;
      for (const edge of edges) {
        const at = snapTo(edge + delta, points);
        if (at === null) continue;
        const shift = at - edge;
        if (!best || Math.abs(shift - delta) < Math.abs(best.shift - delta)) best = { shift, at };
      }
      overlay.current.guide = best?.at ?? null;
      const target = trackUnder(m, before.tracks)?.id;
      editor().preview(moveClips(before, ids, best?.shift ?? quantize(delta, fps), target));
    };

    const cancel = (k: KeyboardEvent) => {
      if (k.key !== 'Escape') return;
      moved = false;
      editor().preview(before);
      canvas.releasePointerCapture(e.pointerId);
    };
    canvas.setPointerCapture(e.pointerId);
    window.addEventListener('keydown', cancel);
    canvas.onpointermove = (m) => {
      if (!moved && Math.hypot(m.clientX - from.x, m.clientY - from.y) < 4) return;
      moved = true;
      move(m);
    };
    canvas.onlostpointercapture = () => {
      window.removeEventListener('keydown', cancel);
      canvas.onpointermove = null;
      canvas.onlostpointercapture = null;
      overlay.current.guide = null;
      if (moved) editor().endGesture(before);
      else if (selection.length > 1 && editor().project === before) select([id]);
      redraw.current();
    };
  };

  const hover = (e: PointerEvent<HTMLCanvasElement>) => {
    if (e.buttons) return;
    const found = hit(e);
    const blade = found && editor().tool === 'blade';
    e.currentTarget.style.cursor = blade ? 'crosshair' : found ? (found.edge ? 'ew-resize' : 'default') : 'grab';
  };

  /** Shows the whole project, with a little room after it. */
  const fit = () => {
    const seconds = projectDuration(editor().project) / 1e6;
    const { width } = view.current;
    if (!seconds || !width) return;
    editor().set({ zoom: Math.min(600, Math.max(2, (width - MARGIN * 3) / seconds)) });
    // Zooming keeps the playhead in place, so scroll once that has been drawn.
    requestAnimationFrame(() => {
      view.current.scroll = -MARGIN;
      redraw.current();
    });
  };

  const dropPoint = (e: DragEvent) => {
    const { project, playhead } = editor();
    const t = Math.max(0, xToTime(xOf(e), view.current));
    return {
      trackId: trackUnder(e, project.tracks)?.id ?? null,
      time: snapTo(t, snapPoints(project, [], playhead)) ?? quantize(t, project.settings.fps),
    };
  };
  const setDrop = (drop: TracksScene['drop']) => {
    overlay.current.drop = drop;
    redraw.current();
  };

  const drop = async (e: DragEvent) => {
    e.preventDefault();
    const { time, trackId } = dropPoint(e);
    setDrop(null);
    const assetId = e.dataTransfer.getData(ASSET_MIME);
    const files = [...e.dataTransfer.files];
    if (assetId) {
      const asset = editor().project.assets.find((a) => a.id === assetId);
      if (asset) addAsset(asset, time, trackId ?? undefined);
      return;
    }
    let at = time;
    for (const asset of await importFiles(files)) {
      addAsset(asset, at, trackId ?? undefined);
      at = clipEnd(findClip(editor().project, editor().selection[0])!.clip);
    }
  };

  return (
    <section aria-label="Timeline" className="flex h-full min-h-0 flex-col bg-base">
      {fixed && (
      <div className="flex shrink-0 border-b border-line" style={{ height: OVERVIEW_HEIGHT }}>
        <div className={`flex shrink-0 flex-col justify-center gap-1 border-r border-line px-3 ${TOOLS}`} style={{ width: SIDE }}>
          <span className="flex">
            <AddTrack named />
          </span>
          <span className="flex items-center gap-1 [&_input]:flex-1">
            <Zoom />
          </span>
        </div>
        <div className="min-w-0 flex-1 overflow-hidden">
          <canvas
            ref={overview}
            aria-label="Timeline overview"
            className="block w-full touch-none"
            style={{ height: OVERVIEW_HEIGHT }}
            onPointerDown={seekOverview}
          />
        </div>
      </div>
      )}
      {!fixed && !audioOnly && <ToolRow onFit={fit} low={small} />}
      <div className="flex shrink-0 overflow-hidden">
        {audioOnly ? <Marks side={SIDE} /> : fixed ? <Toolbar side={SIDE} /> : <Position side={SIDE} />}
        <div className="min-w-0 flex-1">
          {audioOnly && <ToolRow onFit={fit} sound />}
          <canvas
            ref={ruler}
            className="block cursor-ew-resize touch-none bg-[#28292d]"
            style={{ height: RULER_HEIGHT }}
            onPointerDown={pan}
          />
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col">
        {halves.map((tracks, i) => (
          <Fragment key={i}>
          {i === 1 && (
            <Edge label="Resize video and audio" value={share ?? 50} min={10} thick={BAR} onChange={resizeHalves} onReset={() => resizeHalves(null)} />
          )}
          <div
            ref={(el) => void (panes.current[i] = el)}
            role="group"
            aria-label={i ? 'Text and audio tracks' : 'Video tracks'}
            // Until the bar is moved, Fairlight stacks its rows from the top and the halves are equal elsewhere.
            style={
              share
                ? { flexGrow: i ? 100 - share : share }
                : audioOnly && !i
                  ? { flex: '0 1 auto', height: tracksHeight(tracks, rows), maxHeight: '50%' }
                  : undefined
            }
            onScroll={
              i
                ? undefined
                : ({ currentTarget: pane }) => (lift.current = pane.scrollHeight - pane.clientHeight - pane.scrollTop)
            }
            className={`flex min-h-0 flex-1 basis-0 overflow-x-hidden overflow-y-auto bg-panel [scrollbar-gutter:stable] items-start ${i ? '' : '[&>*]:mt-auto'}`}
            onDragOver={(e) => {
              const { types } = e.dataTransfer;
              if (!types.includes(ASSET_MIME) && !types.includes('Files')) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'copy';
              setDrop(dropPoint(e));
            }}
            onDragLeave={() => setDrop(null)}
            onDrop={drop}
          >
            <div className="shrink-0" style={{ width: SIDE }}>
              {tracks.map((t) => (
                <TrackHeader key={t.id} track={t} id={trackId(allTracks, t)} rows={rows} />
              ))}
            </div>
            <div className="min-w-0 flex-1">
              <canvas
                ref={(el) => void (bodies.current[i] = el)}
                aria-label={i ? 'Text and audio clips' : 'Video clips'}
                className="block w-full touch-none"
                onPointerDown={press}
                onPointerMove={hover}
                onDoubleClick={() => editor().selection.length && editor().set({ side: 'inspector' })}
              />
            </div>
          </div>
          </Fragment>
        ))}
      </div>
      {!fixed && (
        <div className="flex h-3.5 shrink-0 items-center border-t border-line">
          <div className="shrink-0" style={{ width: SIDE }} />
          <div
            ref={bar}
            className="h-3 min-w-0 flex-1 overflow-x-auto overflow-y-hidden"
            onScroll={(e) => {
              const left = e.currentTarget.scrollLeft - MARGIN;
              if (Math.abs(left - view.current.scroll) < 1) return;
              view.current.scroll = left;
              redraw.current();
            }}
          >
            <div ref={spacer} className="h-px" />
          </div>
        </div>
      )}
    </section>
  );
}
