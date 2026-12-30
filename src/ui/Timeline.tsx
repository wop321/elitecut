import { useEffect, useRef, type DragEvent, type PointerEvent } from 'react';
import { addAsset, addText, removeSelection, split, zoomBy } from '../app/actions';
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
import { Icon } from './Icon';
import { ASSET_MIME } from './MediaBin';

const EDGE = 7;
const SNAP_PIXELS = 8;

function Toolbar() {
  const zoom = useEditor((s) => s.zoom);
  const snapping = useEditor((s) => s.snapping);
  const selected = useEditor((s) => s.selection.length > 0);
  const { commit, set } = editor();
  return (
    <div className="flex h-9 items-center gap-0.5 overflow-x-auto border-b border-line px-2">
      <button className="btn" onClick={split} title="Split at playhead (S)">Split</button>
      <button className="btn" onClick={() => removeSelection()} disabled={!selected} title="Delete (Del)">Delete</button>
      <button className="btn" onClick={() => removeSelection(true)} disabled={!selected} title="Delete and close the gap (Shift+Del)">
        Ripple delete
      </button>
      <span className="mx-1.5 h-4 w-px shrink-0 bg-line" />
      <button className="btn" onClick={addText}>Add text</button>
      <select
        className="field border-transparent bg-transparent"
        aria-label="Add track"
        value=""
        onChange={(e) => commit((p) => addTrack(p, e.target.value as TrackKind))}
      >
        <option value="" disabled hidden>Add track</option>
        <option value="video">Video track</option>
        <option value="audio">Audio track</option>
        <option value="text">Text track</option>
      </select>
      <label className="ml-auto flex shrink-0 items-center gap-1.5 px-2">
        <input type="checkbox" checked={snapping} onChange={(e) => set({ snapping: e.target.checked })} />
        Snap
      </label>
      <label className="flex shrink-0 items-center gap-2 text-dim">
        Zoom
        <input
          type="range"
          className="w-28"
          min={Math.log(2)}
          max={Math.log(600)}
          step={0.01}
          value={Math.log(zoom)}
          onChange={(e) => set({ zoom: Math.exp(e.target.valueAsNumber) })}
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
      className="group flex items-center gap-0.5 border-b border-base bg-panel pr-1 pl-2.5"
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
          <Icon name="sound" />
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
          <Icon name="eye" />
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
  const bar = useRef<HTMLDivElement>(null);
  const spacer = useRef<HTMLDivElement>(null);
  const view = useRef<View>({ width: 0, scroll: 0, zoom: editor().zoom });
  const overlay = useRef<Pick<TracksScene, 'guide' | 'drop'>>({ guide: null, drop: null });
  const redraw = useRef(() => {});

  useEffect(() => {
    const v = view.current;
    let frame = 0;
    const draw = () => {
      frame = 0;
      const { project, playhead, selection, missing } = editor();
      const content = (projectDuration(project) / 1e6) * v.zoom + v.width * 0.5;
      spacer.current!.style.width = `${Math.max(v.width, content, v.scroll + v.width)}px`;
      if (Math.abs(bar.current!.scrollLeft - v.scroll) >= 1) bar.current!.scrollLeft = v.scroll;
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
    };
    redraw.current = () => {
      frame ||= requestAnimationFrame(draw);
    };

    const resize = new ResizeObserver(() => {
      v.width = area.current!.clientWidth;
      redraw.current();
    });
    resize.observe(area.current!);

    const unsubscribe = useEditor.subscribe((s, prev) => {
      if (s.zoom !== prev.zoom) {
        // Zoom around the playhead when it is visible, else around the middle.
        const px = timeToX(s.playhead, v);
        const anchor = px >= 0 && px <= v.width ? px : v.width / 2;
        const time = xToTime(anchor, v);
        v.zoom = s.zoom;
        v.scroll = Math.max(0, (time / 1e6) * v.zoom - anchor);
      }
      if (s.playhead !== prev.playhead && s.playing) {
        const x = timeToX(s.playhead, v);
        if (x > v.width || x < 0) v.scroll = Math.max(0, x + v.scroll - v.width * 0.1);
      }
      redraw.current();
    });
    const offVisuals = onVisuals(redraw.current);

    // Registered by hand because React's wheel listeners cannot prevent scrolling.
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        zoomBy(Math.exp(-e.deltaY * 0.002));
      } else if (e.shiftKey || e.deltaX) {
        e.preventDefault();
        v.scroll = Math.max(0, v.scroll + (e.deltaX || e.deltaY));
        redraw.current();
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

  const scrub = (e: PointerEvent<HTMLCanvasElement>) => {
    const seek = (clientX: number) => {
      const { project } = editor();
      const t = xToTime(local({ clientX, clientY: 0 }).x, view.current);
      player.seek(snapTo(t, snapPoints(project, [], 0)) ?? t);
    };
    const canvas = e.currentTarget;
    canvas.setPointerCapture(e.pointerId);
    seek(e.clientX);
    canvas.onpointermove = (m) => seek(m.clientX);
    canvas.onlostpointercapture = () => {
      canvas.onpointermove = null;
      canvas.onlostpointercapture = null;
    };
  };

  const press = (e: PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const canvas = e.currentTarget;
    const from = local(e);
    const found = hit(from.x, from.y);
    const { selection, select, playhead } = editor();
    if (!found) {
      select([]);
      scrub(e);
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
    e.currentTarget.style.cursor = found ? (found.edge ? 'ew-resize' : 'grab') : 'default';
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
    <section aria-label="Timeline" className="flex min-h-0 flex-col border-t border-line bg-panel">
      <Toolbar />
      <div className="flex overflow-hidden border-b border-line">
        <div className="w-32 shrink-0" />
        <canvas
          ref={ruler}
          className="block touch-none"
          style={{ height: RULER_HEIGHT }}
          onPointerDown={(e) => e.button === 0 && scrub(e)}
        />
      </div>
      <div className="flex min-h-0 flex-1 items-start overflow-x-hidden overflow-y-auto [scrollbar-gutter:stable]">
        <div className="w-32 shrink-0">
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
      <div
        ref={bar}
        className="ml-32 h-3 shrink-0 overflow-x-auto overflow-y-hidden"
        onScroll={(e) => {
          const { scrollLeft } = e.currentTarget;
          if (Math.abs(scrollLeft - view.current.scroll) < 1) return;
          view.current.scroll = scrollLeft;
          redraw.current();
        }}
      >
        <div ref={spacer} className="h-px" />
      </div>
    </section>
  );
}
