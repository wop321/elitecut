import { useEffect, useRef, type DragEvent, type PointerEvent } from 'react';
import { ASSET_MIME, addAsset, removeSelection, split, zoomBy } from '../app/actions';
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
  ROW_HEIGHT,
  RULER_HEIGHT,
  drawOverview,
  drawRuler,
  drawTracks,
  prepare,
  timeToX,
  trackAt,
  tracksHeight,
  xToTime,
  type TracksScene,
  type View,
} from './drawTimeline';
import { Tool } from './controls';
import { Icon } from './Icon';

const SIDE = 200;
const OVERVIEW_HEIGHT = 92;
const EDGE = 7;
const SNAP_PIXELS = 8;

function Toolbar() {
  const snapping = useEditor((s) => s.snapping);
  const selected = useEditor((s) => s.selection.length > 0);
  return (
    <div className="flex shrink-0 items-center justify-between border-r border-b border-line px-2" style={{ width: SIDE, height: RULER_HEIGHT }}>
      <Tool size={18} icon="snap" label="Snapping" shortcut="N" on={snapping} onClick={() => editor().set({ snapping: !snapping })} />
      <Tool size={18} icon="scissors" label="Split at playhead" shortcut="S" onClick={split} />
      <Tool size={18} icon="trash" label="Delete" shortcut="Del" disabled={!selected} onClick={() => removeSelection()} />
      <Tool size={18} icon="ripple" label="Delete and close the gap" shortcut="Shift+Del" disabled={!selected} onClick={() => removeSelection(true)} />
    </div>
  );
}

function TimelineOptions() {
  const zoom = useEditor((s) => s.zoom);
  return (
    <div className="flex shrink-0 flex-col justify-center gap-2 border-r border-line px-3" style={{ width: SIDE }}>
      <label className="relative flex items-center gap-2 hover:text-bright">
        <Icon name="addTrack" />
        Add track
        <select
          className="absolute inset-0 opacity-0"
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
      <label className="flex items-center gap-2">
        <Icon name="search" />
        <input
          type="range"
          aria-label="Timeline zoom"
          className="min-w-0 flex-1"
          min={Math.log(2)}
          max={Math.log(600)}
          step={0.01}
          value={Math.log(zoom)}
          onChange={(e) => editor().set({ zoom: Math.exp(e.target.valueAsNumber) })}
        />
      </label>
    </div>
  );
}

function TrackHeader({ track }: { track: Track }) {
  const { commit } = editor();
  const toggle = (key: 'muted' | 'hidden') => commit((p) => updateTrack(p, track.id, { [key]: !track[key] }));
  return (
    <div
      className="group flex items-center gap-0.5 border-r border-b border-line bg-base pr-1 pl-3"
      style={{ height: ROW_HEIGHT[track.kind] }}
    >
      <span className="min-w-0 flex-1 truncate">{track.name}</span>
      {!track.clips.length && (
        <button
          className="btn h-6 px-0.5 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
          onClick={() => commit((p) => removeTrack(p, track.id))}
          title="Remove empty track"
          aria-label={`Remove ${track.name}`}
        >
          <Icon name="close" />
        </button>
      )}
      {track.kind !== 'text' && (
        <button
          className={`btn h-6 px-0.5 ${track.muted ? 'text-dim opacity-40' : ''}`}
          onClick={() => toggle('muted')}
          aria-pressed={track.muted}
          title={track.muted ? 'Unmute' : 'Mute'}
          aria-label={`Mute ${track.name}`}
        >
          <Icon name={track.muted ? 'speakerOff' : 'speaker'} size={18} />
        </button>
      )}
      {track.kind !== 'audio' && (
        <button
          className={`btn h-6 px-0.5 ${track.hidden ? 'text-dim opacity-40' : ''}`}
          onClick={() => toggle('hidden')}
          aria-pressed={track.hidden}
          title={track.hidden ? 'Show' : 'Hide'}
          aria-label={`Hide ${track.name}`}
        >
          <Icon name="eye" size={18} />
        </button>
      )}
    </div>
  );
}

type Hit = { clip: Clip; track: Track; edge: 'start' | 'end' | null };

export function Timeline() {
  const tracks = useEditor((s) => s.project.tracks);
  const area = useRef<HTMLDivElement>(null);
  const ruler = useRef<HTMLCanvasElement>(null);
  const body = useRef<HTMLCanvasElement>(null);
  const overview = useRef<HTMLCanvasElement>(null);
  const overviewView = useRef<View>({ width: 0, scroll: 0, zoom: 1 });
  const view = useRef<View>({ width: 0, scroll: 0, zoom: editor().zoom });
  const overlay = useRef<Pick<TracksScene, 'guide' | 'drop'>>({ guide: null, drop: null });
  const redraw = useRef(() => {});

  // The playhead stays in the middle and the timeline moves beneath it.
  useEffect(() => {
    const v = view.current;
    let frame = 0;
    const draw = () => {
      frame = 0;
      const { project, playhead, selection, missing } = editor();
      v.zoom = editor().zoom;
      v.scroll = (playhead / 1e6) * v.zoom - v.width / 2;
      // The tracks have a scrollbar beside them and the ruler does not.
      ruler.current!.style.width = `${v.width}px`;
      drawRuler(prepare(ruler.current!, v.width, RULER_HEIGHT), v, playhead, project.settings.fps);
      drawTracks(prepare(body.current!, v.width, tracksHeight(project.tracks)), v, {
        project,
        playhead,
        selection,
        missing,
        ...overlay.current,
      });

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
      v.width = area.current!.clientWidth;
      redraw.current();
    });
    resize.observe(area.current!);

    const unsubscribe = useEditor.subscribe(redraw.current);
    const offVisuals = onVisuals(redraw.current);

    // Registered by hand because React's wheel listeners cannot prevent scrolling.
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        zoomBy(Math.exp(-e.deltaY * 0.002));
      } else if (e.shiftKey || e.deltaX) {
        e.preventDefault();
        player.seek(editor().playhead + ((e.deltaX || e.deltaY) / v.zoom) * 1e6);
      }
    };
    const canvases = [ruler.current!, body.current!];
    for (const c of canvases) c.addEventListener('wheel', wheel, { passive: false });
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      unsubscribe();
      offVisuals();
      for (const c of canvases) c.removeEventListener('wheel', wheel);
    };
  }, []);

  const local = (e: { clientX: number; clientY: number }) => {
    const rect = body.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const hit = (x: number, y: number): Hit | null => {
    const v = view.current;
    const track = trackAt(editor().project.tracks, y);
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

  /** Drags the timeline beneath the fixed playhead. */
  const pan = (e: PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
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
    const from = local(e);
    const found = hit(from.x, from.y);
    const { selection, select, playhead } = editor();
    if (!found) {
      select([]);
      pan(e);
      return;
    }

    const { id } = found.clip;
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

    const move = (x: number, y: number) => {
      const delta = Math.round(((x - from.x) / view.current.zoom) * 1e6);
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
      const target = trackAt(before.tracks, y)?.id;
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
      const p = local(m);
      if (!moved && Math.hypot(p.x - from.x, p.y - from.y) < 4) return;
      moved = true;
      move(p.x, p.y);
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
    const { x, y } = local(e);
    const found = hit(x, y);
    e.currentTarget.style.cursor = found ? (found.edge ? 'ew-resize' : 'default') : 'grab';
  };

  const dropPoint = (e: DragEvent) => {
    const { x, y } = local(e);
    const { project, playhead } = editor();
    const t = Math.max(0, xToTime(x, view.current));
    return {
      trackId: trackAt(project.tracks, y)?.id ?? null,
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
      <div className="flex shrink-0 border-b border-line" style={{ height: OVERVIEW_HEIGHT }}>
        <TimelineOptions />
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
      <div className="flex shrink-0 overflow-hidden">
        <Toolbar />
        <canvas
          ref={ruler}
          className="block cursor-ew-resize touch-none"
          style={{ height: RULER_HEIGHT }}
          onPointerDown={pan}
        />
      </div>
      <div className="flex min-h-0 flex-1 items-start overflow-x-hidden overflow-y-auto [scrollbar-gutter:stable]">
        <div className="shrink-0" style={{ width: SIDE }}>
          {tracks.map((t) => (
            <TrackHeader key={t.id} track={t} />
          ))}
        </div>
        <div ref={area} className="min-w-0 flex-1">
          <canvas
            ref={body}
            aria-label="Timeline tracks"
            className="block w-full touch-none"
            style={{ height: tracksHeight(tracks) }}
            onPointerDown={press}
            onPointerMove={hover}
            onDoubleClick={() => editor().selection.length && editor().set({ side: 'inspector' })}
            onDragOver={(e) => {
              const { types } = e.dataTransfer;
              if (!types.includes(ASSET_MIME) && !types.includes('Files')) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'copy';
              setDrop(dropPoint(e));
            }}
            onDragLeave={() => setDrop(null)}
            onDrop={drop}
          />
        </div>
      </div>
    </section>
  );
}
