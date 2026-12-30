import { useEffect, useRef, type DragEvent, type PointerEvent } from 'react';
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
  type TracksScene,
  type View,
} from './drawTimeline';
import { Group, Tool } from './controls';
import { timecode } from './format';
import { Icon } from './Icon';

const SIDE = 200;
/** Space before the start of a free timeline. */
const MARGIN = 16;
const OVERVIEW_HEIGHT = 76;
const EDGE = 7;
const SNAP_PIXELS = 8;

/** Shows the tools that are on in the accent colour. */
const TOOLS =
  '[&_.tool]:h-6 [&_.tool]:min-w-6 [&_.tool[aria-pressed=true]]:bg-raised [&_.tool[aria-pressed=true]]:text-mark';

function Pointers() {
  const tool = useEditor((s) => s.tool);
  return (
    <>
      <Tool size={17} icon="pointer" label="Selection tool" shortcut="A" on={tool === 'select'} onClick={() => editor().set({ tool: 'select' })} />
      <Tool size={17} icon="blade" label="Blade tool" shortcut="B" on={tool === 'blade'} onClick={() => editor().set({ tool: 'blade' })} />
    </>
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

/** Every timeline tool in one strip, above a free timeline. */
function ToolRow({ onFit }: { onFit(): void }) {
  const ready = useEditor((s) => s.activeAsset !== null);
  const marked = useEditor((s) => !!s.project.markers?.length);
  const content = useEditor((s) => projectDuration(s.project) > 0);
  return (
    <div role="toolbar" aria-label="Timeline tools" className={`flex h-7.5 shrink-0 items-center overflow-hidden border-b border-line ${TOOLS}`}>
      <Group>
        <Pointers />
      </Group>
      <Group>
        <Tool size={18} icon="insert" label="Insert selected media at playhead" disabled={!ready} onClick={() => editActive('insert')} />
        <Tool size={18} icon="append" label="Append selected media" disabled={!ready} onClick={() => editActive('append')} />
        <Tool size={18} icon="top" label="Place selected media on top" disabled={!ready} onClick={() => editActive('top')} />
      </Group>
      <Group>
        <Cuts />
      </Group>
      <Group>
        <Snapping />
      </Group>
      <Group>
        <Tool size={16} icon="stepBack" label="Previous marker" shortcut="Shift+↑" disabled={!marked} onClick={() => toMarker(-1)} />
        <Tool size={15} icon="marker" label="Add or remove marker" shortcut="M" onClick={toggleMarker} />
        <Tool size={16} icon="stepForward" label="Next marker" shortcut="Shift+↓" disabled={!marked} onClick={() => toMarker(1)} />
      </Group>
      <Group>
        <AddTrack />
      </Group>
      <div className="ml-auto flex h-full min-w-0 items-center gap-1 border-l border-black/70 px-2">
        <Zoom />
        <button className="h-6 px-1.5 hover:text-bright disabled:opacity-30" title="Zoom to fit the whole timeline" disabled={!content} onClick={onFit}>
          Fit
        </button>
      </div>
    </div>
  );
}

/** The same tools beside the ruler, where the overview takes the space above. */
function Toolbar() {
  return (
    <div className={`flex shrink-0 items-center justify-between border-r border-b border-line px-1.5 ${TOOLS}`} style={{ width: SIDE, height: RULER_HEIGHT }}>
      <Pointers />
      <Snapping />
      <Cuts />
    </div>
  );
}

function Position() {
  const text = useEditor((s) => timecode(s.playhead, s.project.settings.fps));
  return (
    <div
      aria-label="Playhead position"
      className="grid shrink-0 place-items-center border-r border-b border-line text-[19px] leading-none text-bright tabular-nums"
      style={{ width: SIDE, height: RULER_HEIGHT }}
    >
      {text}
    </div>
  );
}

const LETTERS: Record<TrackKind, string> = { video: 'V', audio: 'A', text: 'T' };

/** V1 is the lowest video track, and A1 the highest audio track. */
function trackId(tracks: readonly Track[], track: Track) {
  const same = tracks.filter((t) => t.kind === track.kind);
  const at = same.indexOf(track);
  return `${LETTERS[track.kind]}${track.kind === 'audio' ? at + 1 : same.length - at}`;
}

function TrackHeader({ track, id, tall }: { track: Track; id: string; tall: boolean }) {
  const { commit } = editor();
  const toggle = (key: 'muted' | 'solo' | 'hidden') => () =>
    commit((p) => updateTrack(p, track.id, { [key]: !track[key] }));
  const count = track.clips.length;
  const color = TRACK_COLORS[tall ? 'audio' : track.kind].edge;
  const letter = 'grid size-5 place-items-center rounded-[2px] text-[11px] font-semibold';
  return (
    <div
      className="group flex items-center gap-2 border-r border-b border-l-3 border-line bg-panel pr-1.5 pl-1.5"
      style={{ height: rowHeight(track, tall), borderLeftColor: color }}
    >
      <span className="w-6 shrink-0 text-center font-semibold" style={{ color }}>{id}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-bright" title={track.name}>{track.name}</span>
        {track.kind !== 'text' && (
          <span className="block truncate text-[11px] text-dim">{count === 1 ? '1 clip' : `${count} clips`}</span>
        )}
      </span>
      <span className="flex shrink-0 gap-0.5">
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
        {track.kind !== 'text' && (
          <>
            <button
              className={`${letter} ${track.muted ? 'bg-alert text-black' : 'bg-raised hover:text-bright'}`}
              onClick={toggle('muted')}
              aria-pressed={track.muted}
              title={track.muted ? 'Unmute' : 'Mute'}
              aria-label={`Mute ${track.name}`}
            >
              M
            </button>
            <button
              className={`${letter} ${track.solo ? 'bg-mark text-black' : 'bg-raised hover:text-bright'}`}
              onClick={toggle('solo')}
              aria-pressed={!!track.solo}
              title={track.solo ? 'Turn solo off' : 'Solo'}
              aria-label={`Solo ${track.name}`}
            >
              S
            </button>
          </>
        )}
        {track.kind !== 'audio' && (
          <button
            className={`${letter} ${track.hidden ? 'bg-alert text-black' : 'bg-raised hover:text-bright'}`}
            onClick={toggle('hidden')}
            aria-pressed={track.hidden}
            title={track.hidden ? 'Show' : 'Hide'}
            aria-label={`Hide ${track.name}`}
          >
            <Icon name={track.hidden ? 'eyeOff' : 'eye'} size={14} />
          </button>
        )}
      </span>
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
  /** Shows only tracks that can carry sound, with tall waveforms. */
  audioOnly?: boolean;
}

export function Timeline({ mode, audioOnly = false }: TimelineProps) {
  const allTracks = useEditor((s) => s.project.tracks);
  const visible = (list: readonly Track[]) =>
    audioOnly ? list.filter((t) => t.kind !== 'text') : list;
  const halves = splitTracks(visible(allTracks));
  const fixed = mode === 'fixed';
  const bar = useRef<HTMLDivElement>(null);
  const spacer = useRef<HTMLDivElement>(null);
  const ruler = useRef<HTMLCanvasElement>(null);
  /** The two halves, each with its own scrolling. */
  const panes = useRef<(HTMLDivElement | null)[]>([]);
  const bodies = useRef<(HTMLCanvasElement | null)[]>([]);
  const overview = useRef<HTMLCanvasElement>(null);
  const overviewView = useRef<View>({ width: 0, scroll: 0, zoom: 1 });
  const view = useRef<View>({ width: 0, scroll: -MARGIN, zoom: editor().zoom, tall: audioOnly });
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
        const rows = tracksHeight(tracks, v.tall);
        const height = Math.max(panes.current[i]!.clientHeight, rows);
        canvas.style.height = `${height}px`;
        // Picture tracks stand on the line in the middle.
        drawTracks(
          prepare(canvas, v.width, height),
          v,
          { project, tracks, playhead, selection, missing, ...overlay.current },
          i ? 0 : height - rows,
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
      redraw.current();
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
      const top = i ? 0 : rect.height - tracksHeight(tracks, audioOnly);
      return trackAt(tracks, e.clientY - rect.top - top, audioOnly);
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
    <section aria-label="Timeline" className="flex min-h-0 flex-col border-t border-line bg-base">
      {fixed && (
      <div className="flex shrink-0 border-b border-line" style={{ height: OVERVIEW_HEIGHT }}>
        <div className={`flex shrink-0 flex-col justify-center gap-1 border-r border-line px-1.5 ${TOOLS}`} style={{ width: SIDE }}>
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
      {!fixed && <ToolRow onFit={fit} />}
      <div className="flex shrink-0 overflow-hidden">
        {fixed ? <Toolbar /> : <Position />}
        <canvas
          ref={ruler}
          className="block cursor-ew-resize touch-none"
          style={{ height: RULER_HEIGHT }}
          onPointerDown={pan}
        />
      </div>
      <div className="flex min-h-0 flex-1 flex-col">
        {halves.map((tracks, i) => (
          <div
            key={i}
            ref={(el) => void (panes.current[i] = el)}
            role="group"
            aria-label={i ? 'Text and audio tracks' : 'Video tracks'}
            className={`flex min-h-0 flex-1 basis-0 overflow-x-hidden overflow-y-auto bg-well [scrollbar-gutter:stable] ${i ? 'items-start border-t-7 border-line' : 'items-start [&>*]:mt-auto'}`}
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
                <TrackHeader key={t.id} track={t} id={trackId(allTracks, t)} tall={audioOnly} />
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
