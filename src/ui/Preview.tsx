import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { player } from '../engine/player';
import { layersAt } from '../engine/renderGraph';
import { clipTransform, findClip, projectDuration, setTransform, updateClips } from '../model/ops';
import { grabStill, markRange, toggleMarker } from '../app/actions';
import { editor, useEditor } from '../state/store';
import { timecode } from './format';
import { Tool } from './controls';
import { MaskOverlay } from './SmartMask';

function Timecode({ of }: { of: 'playhead' | 'duration' }) {
  const text = useEditor((s) =>
    timecode(of === 'playhead' ? s.playhead : projectDuration(s.project), s.project.settings.fps),
  );
  return <span className="tabular-nums">{text}</span>;
}

const SHAPES = [
  ['1920x1080', 'Wide 16:9'],
  ['1080x1920', 'Vertical 9:16'],
  ['1080x1080', 'Square 1:1'],
  ['1080x1350', 'Portrait 4:5'],
];

export function ShapeSelect({ className }: { className: string }) {
  const { width, height } = useEditor((s) => s.project.settings);
  return (
    <select
      aria-label="Frame shape"
      title="Frame shape"
      className={className}
      value={`${width}x${height}`}
      onChange={(e) => {
        const [width, height] = e.target.value.split('x').map(Number);
        editor().commit((p) => ({ ...p, settings: { ...p.settings, width, height } }));
      }}
    >
      {SHAPES.map(([value, name]) => (
        <option key={value} value={value}>{name}</option>
      ))}
    </select>
  );
}

const SELECT = 'h-6 shrink-0 rounded-[2px] bg-transparent pl-1.5 hover:bg-raised hover:text-bright';

function Transport() {
  const playing = useEditor((s) => s.playing);
  const loop = useEditor((s) => s.loop);
  return (
    <div className="@container shrink-0 border-t border-line bg-base">
      <div className="flex h-9 items-center justify-between gap-1 overflow-hidden px-2 [&_.tool]:min-w-6.5 [&_.tool]:px-0">
        <div className="flex flex-1 @max-[430px]:hidden">
          <Tool size={18} icon="markIn" label="Mark in" shortcut="I" onClick={() => markRange('in')} />
          <Tool size={18} icon="markOut" label="Mark out" shortcut="O" onClick={() => markRange('out')} />
          <Tool size={16} icon="marker" label="Add or remove marker" shortcut="M" onClick={toggleMarker} />
        </div>
        <div className="flex">
          <Tool size={17} icon="toStart" label="Go to start" shortcut="Home" onClick={() => player.seek(0)} />
          <Tool size={18} icon="prevEdit" label="Previous edit" shortcut="↑" onClick={() => player.toEdit(-1)} />
          <Tool size={18} icon="stepBack" label="Back one frame" shortcut="←" onClick={() => player.step(-1)} />
          <Tool size={16} icon="stop" label="Stop" disabled={!playing} onClick={() => player.pause()} />
          <Tool
            size={20}
            icon={playing ? 'pause' : 'play'}
            label={playing ? 'Pause' : 'Play'}
            shortcut="Space"
            onClick={() => player.toggle()}
          />
          <Tool size={18} icon="stepForward" label="Forward one frame" shortcut="→" onClick={() => player.step(1)} />
          <Tool size={18} icon="nextEdit" label="Next edit" shortcut="↓" onClick={() => player.toEdit(1)} />
          <Tool size={17} icon="toEnd" label="Go to end" shortcut="End" onClick={() => player.toEnd()} />
          <span className="[&_.tool[aria-pressed=true]]:text-mark">
            <Tool size={18} icon="loop" label="Loop" shortcut="L" on={loop} onClick={() => editor().set({ loop: !loop })} />
          </span>
        </div>
        <div className="flex-1 pr-1 text-right text-[14px] text-bright">
          <Timecode of="playhead" />
        </div>
      </div>
    </div>
  );
}

export function Preview() {
  const hostRef = useRef<HTMLDivElement>(null);
  const outlineRef = useRef<HTMLDivElement>(null);
  const settings = useEditor((s) => s.project.settings);
  const playing = useEditor((s) => s.playing);
  const selection = useEditor((s) => s.selection);
  const safeAreas = useEditor((s) => s.safeAreas);
  const bypass = useEditor((s) => s.bypass);
  const previewScale = useEditor((s) => s.previewScale);
  /** Screen pixels per frame pixel; 0 fits the frame in the panel. */
  const [zoom, setZoom] = useState(0);

  useEffect(() => {
    try {
      player.attach(hostRef.current!);
    } catch (e) {
      editor().set({ notice: `The preview cannot start: ${(e as Error).message}.` });
    }
  }, []);

  useEffect(() => {
    const place = () => {
      const outline = outlineRef.current!;
      const { selection, project, playing, playhead } = editor();
      const found = selection.length === 1 ? findClip(project, selection[0]) : null;
      const size = found && !playing ? player.boundsOf(found.clip.id) : undefined;
      outline.hidden = !size;
      if (!found || !size) return;
      const { x, y } = clipTransform(found.clip, playhead);
      outline.style.left = `${(0.5 + x - size.width / 2) * 100}%`;
      outline.style.top = `${(0.5 + y - size.height / 2) * 100}%`;
      outline.style.width = `${size.width * 100}%`;
      outline.style.height = `${size.height * 100}%`;
    };
    place();
    return player.onDraw(place);
  }, [selection, playing]);

  const drag = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    player.pause();
    const canvas = e.currentTarget;
    const rect = canvas.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width - 0.5;
    const py = (e.clientY - rect.top) / rect.height - 0.5;
    const before = editor().project;
    const hit = layersAt(before, editor().playhead).findLast(({ clip, transform }) => {
      const b = player.boundsOf(clip.id);
      const { x, y } = transform;
      return b && Math.abs(px - x) <= b.width / 2 && Math.abs(py - y) <= b.height / 2;
    });
    editor().select(hit ? [hit.clip.id] : []);
    if (!hit) return;
    const id = hit.clip.id;
    const { x, y } = hit.transform;
    const { playhead } = editor();
    const near0 = (n: number) => (Math.abs(n) < 0.012 ? 0 : n);
    let moved = false;
    canvas.setPointerCapture(e.pointerId);
    canvas.onpointermove = (m) => {
      const dx = m.clientX - e.clientX;
      const dy = m.clientY - e.clientY;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      moved = true;
      editor().preview(
        updateClips(before, [id], (c) =>
          setTransform(c, playhead, {
            x: near0(x + dx / rect.width),
            y: near0(y + dy / rect.height),
          }),
        ),
      );
    };
    canvas.onlostpointercapture = () => {
      canvas.onpointermove = null;
      canvas.onlostpointercapture = null;
      if (moved) editor().endGesture(before);
    };
  };

  const ratio = settings.width / settings.height;
  return (
    <section aria-label="Viewer" className="flex min-h-0 min-w-0 flex-col bg-base">
      <div className="@container shrink-0 border-b border-line">
        <div className="flex h-7.5 items-center gap-1 overflow-hidden pr-1.5 pl-2 [&_.tool]:h-6 [&_.tool]:min-w-6 [&_.tool[aria-pressed=true]]:text-mark">
          <select
            aria-label="Viewer zoom"
            title="Viewer zoom"
            className={SELECT}
            value={zoom}
            onChange={(e) => setZoom(+e.target.value)}
          >
            <option value={0}>Fit</option>
            <option value={0.25}>25%</option>
            <option value={0.5}>50%</option>
            <option value={1}>100%</option>
            <option value={2}>200%</option>
          </select>
          <select
            aria-label="Preview quality"
            title="Preview quality. Exports are always full quality."
            className={SELECT}
            value={previewScale}
            onChange={(e) => editor().set({ previewScale: +e.target.value })}
          >
            <option value={1}>Full</option>
            <option value={0.5}>Half</option>
            <option value={0.25}>Quarter</option>
          </select>
          <ShapeSelect className={SELECT} />
          <span className="flex-1 truncate text-center text-dim" title="Timeline duration">
            <span className="@max-[420px]:hidden">
              <Timecode of="duration" />
            </span>
          </span>
          <Tool size={18} icon="safe" label="Safe areas" on={safeAreas} onClick={() => editor().set({ safeAreas: !safeAreas })} />
          <Tool size={18} icon="still" label="Grab still to media pool" onClick={() => void grabStill()} />
          <Tool size={18} icon="bypass" label="Bypass color and effects" on={bypass} onClick={() => editor().set({ bypass: !bypass })} />
        </div>
      </div>
      <div id="viewer" className="grid min-h-0 flex-1 place-items-center overflow-auto bg-well [container-type:size]">
        <div
          ref={hostRef}
          onPointerDown={drag}
          className="relative touch-none overflow-hidden bg-black"
          style={{ aspectRatio: ratio, width: zoom ? settings.width * zoom : `min(100cqw, ${100 * ratio}cqh)` }}
        >
          {safeAreas && (
            <div className="pointer-events-none absolute inset-[5%] border border-white/60">
              <div className="absolute inset-[5.6%] border border-white/40" />
            </div>
          )}
          <MaskOverlay />
          <div ref={outlineRef} hidden className="pointer-events-none absolute border border-mark" />
        </div>
      </div>
      <Transport />
    </section>
  );
}
