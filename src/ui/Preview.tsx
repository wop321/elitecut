import { useEffect, useRef, type PointerEvent } from 'react';
import { player } from '../engine/player';
import { layersAt } from '../engine/renderGraph';
import { clipTransform, findClip, projectDuration, setTransform, updateClips } from '../model/ops';
import { grabStill, markRange, toggleMarker } from '../app/actions';
import { editor, useEditor } from '../state/store';
import { timecode } from './format';
import { Group, Tool } from './controls';
import { Icon } from './Icon';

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

function Transport() {
  const playing = useEditor((s) => s.playing);
  const loop = useEditor((s) => s.loop);
  return (
    <div className="flex h-12 shrink-0 items-center justify-between gap-2 overflow-hidden border-t border-line bg-base px-3">
      <div className="flex flex-1">
        <Tool icon="stepBack" label="Back one frame" shortcut="←" onClick={() => player.step(-1)} />
        <Tool icon="stepForward" label="Forward one frame" shortcut="→" onClick={() => player.step(1)} />
        <Tool icon="markIn" label="Mark in" shortcut="I" onClick={() => markRange('in')} />
        <Tool icon="markOut" label="Mark out" shortcut="O" onClick={() => markRange('out')} />
        <Tool icon="marker" label="Add or remove marker" shortcut="M" size={18} onClick={toggleMarker} />
      </div>
      <div className="flex gap-2.5">
        <Tool size={24} icon="prevEdit" label="Previous edit" shortcut="↑" onClick={() => player.toEdit(-1)} />
        <Tool size={24} icon="stop" label="Stop" disabled={!playing} onClick={() => player.pause()} />
        <Tool
          size={24}
          icon={playing ? 'pause' : 'play'}
          label={playing ? 'Pause' : 'Play'}
          shortcut="Space"
          onClick={() => player.toggle()}
        />
        <Tool size={24} icon="nextEdit" label="Next edit" shortcut="↓" onClick={() => player.toEdit(1)} />
        <Tool size={24} icon="loop" label="Loop" shortcut="L" on={loop} onClick={() => editor().set({ loop: !loop })} />
      </div>
      <div className="flex flex-1 items-center justify-end">
        <Tool icon="toStart" label="Go to start" shortcut="Home" onClick={() => player.seek(0)} />
        <Tool icon="toEnd" label="Go to end" shortcut="End" onClick={() => player.toEnd()} />
        <span className="pl-3 text-[15px] font-semibold text-bright">
          <Timecode of="playhead" />
        </span>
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
      <div className="flex h-8.5 shrink-0 items-center border-b border-line">
        <Group>
          <Tool
            icon="safe"
            label="Safe areas"
            on={safeAreas}
            onClick={() => editor().set({ safeAreas: !safeAreas })}
          />
          <Tool icon="still" label="Grab still to media pool" onClick={() => void grabStill()} />
          <Tool
            icon="bypass"
            label="Bypass color and effects"
            on={bypass}
            onClick={() => editor().set({ bypass: !bypass })}
          />
        </Group>
        <span className="ml-auto flex items-center gap-1.5 pr-3" title="Timeline duration">
          <Icon name="timer" size={18} />
          <span className="border border-black bg-well px-1 text-bright">
            <Timecode of="duration" />
          </span>
        </span>
        <Group end>
          <select
            aria-label="Preview quality"
            title="Preview quality. Exports are always full quality."
            className="h-7 bg-transparent"
            value={previewScale}
            onChange={(e) => editor().set({ previewScale: +e.target.value })}
          >
            <option value={1}>Full</option>
            <option value={0.5}>Half</option>
            <option value={0.25}>Quarter</option>
          </select>
        </Group>
        <Group end>
          <ShapeSelect className="h-7 bg-transparent" />
        </Group>
      </div>
      <div id="viewer" className="grid min-h-0 flex-1 place-items-center bg-[#19191b] [container-type:size]">
        <div
          ref={hostRef}
          onPointerDown={drag}
          className="relative touch-none overflow-hidden bg-black"
          style={{ aspectRatio: ratio, width: `min(100cqw, ${100 * ratio}cqh)` }}
        >
          {safeAreas && (
            <div className="pointer-events-none absolute inset-[5%] border border-white/60">
              <div className="absolute inset-[5.6%] border border-white/40" />
            </div>
          )}
          <div ref={outlineRef} hidden className="pointer-events-none absolute border border-mark" />
        </div>
      </div>
      <Transport />
    </section>
  );
}
