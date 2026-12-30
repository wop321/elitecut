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
  drawOverview,
  drawRuler,
  drawTracks,
  prepare,
  rowHeight,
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
/** Space before the start of a free timeline. */
const MARGIN = 16;
const OVERVIEW_HEIGHT = 92;
const EDGE = 7;
const SNAP_PIXELS = 8;

function Toolbar() {
  const tool = useEditor((s) => s.tool);
  const snapping = useEditor((s) => s.snapping);
  const selected = useEditor((s) => s.selection.length > 0);
  return (
    <div className="flex shrink-0 items-center justify-between border-r border-b border-line px-1" style={{ width: SIDE, height: RULER_HEIGHT }}>
      <Tool size={18} icon="pointer" label="Selection tool" shortcut="A" on={tool === 'select'} onClick={() => editor().set({ tool: 'select' })} />
      <Tool size={18} icon="blade" label="Blade tool" shortcut="B" on={tool === 'blade'} onClick={() => editor().set({ tool: 'blade' })} />
      <Tool size={18} icon="snap" label="Snapping" shortcut="N" on={snapping} onClick={() => editor().set({ snapping: !snapping })} />
      <Tool size={18} icon="scissors" label="Split at playhead" shortcut="S" onClick={split} />
      <Tool size={18} icon="trash" label="Delete" shortcut="Del" disabled={!selected} onClick={() => removeSelection()} />
      <Tool size={18} icon="ripple" label="Delete and close the gap" shortcut="Shift+Del" disabled={!selected} onClick={() => removeSelection(true)} />
    </div>
  );
}

function ZoomSlider() {
  const zoom = useEditor((s) => s.zoom);
  return (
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
  );
}

function TimelineOptions() {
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
        <ZoomSlider />
      </label>
    </div>
  );
}

function TrackHeader({ track, tall }: { track: Track; tall: boolean }) {
  const { commit } = editor();
  const toggle = (key: 'muted' | 'hidden') => commit((p) => updateTrack(p, track.id, { [key]: !track[key] }));
  return (
    <div
      className="group flex items-center gap-0.5 border-r border-b border-line bg-base pr-1 pl-3"
      style={{ height: rowHeight(track, tall) }}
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
  const tracks = visible(allTracks);
  const fixed = mode === 'fixed';
  const bar = useRef<HTMLDivElement>(null);
  const spacer = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const ruler = useRef<HTMLCanvasElement>(null);
  const body = useRef<HTMLCanvasElement>(null);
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
      drawTracks(prepare(body.current!, v.width, tracksHeight(shown, v.tall)), v, {
        project,
        tracks: shown,
        playhead,
        selection,
        missing,
        ...overlay.current,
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
        const by = e.deltaX || e.deltaY;
        if (fixed) player.seek(editor().playhead + (by / v.zoom) * 1e6);
        else {
          v.scroll += by;
          redraw.current();
        }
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
  }, [fixed, audioOnly]);

  const local = (e: { clientX: number; clientY: number }) => {
    const rect = body.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const hit = (x: number, y: number): Hit | null => {
    const v = view.current;
    const track = trackAt(visible(editor().project.tracks), y, audioOnly);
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
        const t = xToTime(local({ clientX: m.clientX, clientY: 0 }).x, view.current);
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
    const from = local(e);
    const found = hit(from.x, from.y);
    const { selection, select, playhead } = editor();
    if (!found) {
      select([]);
      pan(e);
      return;
    }

    const { id } = found.clip;
    if (editor().tool === 'blade') {
      const { project, commit } = editor();
      const at = quantize(xToTime(from.x, view.current), project.settings.fps);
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
      const target = trackAt(visible(before.tracks), y, audioOnly)?.id;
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
    const blade = found && editor().tool === 'blade';
    e.currentTarget.style.cursor = blade ? 'crosshair' : found ? (found.edge ? 'ew-resize' : 'default') : 'grab';
  };

  const dropPoint = (e: DragEvent) => {
    const { x, y } = local(e);
    const { project, playhead } = editor();
    const t = Math.max(0, xToTime(x, view.current));
    return {
      trackId: trackAt(visible(project.tracks), y, audioOnly)?.id ?? null,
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
      )}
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
            <TrackHeader key={t.id} track={t} tall={audioOnly} />
          ))}
        </div>
        <div ref={area} className="min-w-0 flex-1">
          <canvas
            ref={body}
            aria-label="Timeline tracks"
            className="block w-full touch-none"
            style={{ height: tracksHeight(tracks, audioOnly) }}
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
      {!fixed && (
        <div className="flex h-7 shrink-0 items-center border-t border-line">
          <div className="flex items-center gap-2 px-3" style={{ width: SIDE }}>
            <Icon name="search" size={16} />
            <ZoomSlider />
          </div>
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
