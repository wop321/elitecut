import { useEffect, useRef, type PointerEvent } from 'react';
import { player } from '../engine/player';
import { layersAt } from '../engine/renderGraph';
import { findClip, projectDuration, updateClips } from '../model/ops';
import { editor, useEditor } from '../state/store';
import { timecode } from './format';
import { Icon } from './Icon';

function Timecode() {
  const playhead = useEditor((s) => s.playhead);
  const project = useEditor((s) => s.project);
  const { fps } = project.settings;
  return (
    <span className="tabular-nums">
      {timecode(playhead, fps)}
      <span className="text-dim"> / {timecode(projectDuration(project), fps)}</span>
    </span>
  );
}

export function Preview() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const outlineRef = useRef<HTMLDivElement>(null);
  const settings = useEditor((s) => s.project.settings);
  const playing = useEditor((s) => s.playing);
  const selection = useEditor((s) => s.selection);

  useEffect(() => {
    try {
      player.attach(canvasRef.current!);
    } catch (e) {
      editor().set({ notice: `The preview cannot start: ${(e as Error).message}.` });
    }
  }, []);

  useEffect(() => {
    const place = () => {
      const outline = outlineRef.current!;
      const { selection, project, playing } = editor();
      const found = selection.length === 1 ? findClip(project, selection[0]) : null;
      const size = found && !playing ? player.boundsOf(found.clip.id) : undefined;
      outline.hidden = !size;
      if (!found || !size) return;
      const { x, y } = found.clip.transform;
      outline.style.left = `${(0.5 + x - size.width / 2) * 100}%`;
      outline.style.top = `${(0.5 + y - size.height / 2) * 100}%`;
      outline.style.width = `${size.width * 100}%`;
      outline.style.height = `${size.height * 100}%`;
    };
    place();
    player.onDraw = place;
    return () => {
      player.onDraw = null;
    };
  }, [selection, playing]);

  const drag = (e: PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    player.pause();
    const canvas = e.currentTarget;
    const rect = canvas.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width - 0.5;
    const py = (e.clientY - rect.top) / rect.height - 0.5;
    const before = editor().project;
    const hit = layersAt(before, editor().playhead).findLast(({ clip }) => {
      const b = player.boundsOf(clip.id);
      const { x, y } = clip.transform;
      return b && Math.abs(px - x) <= b.width / 2 && Math.abs(py - y) <= b.height / 2;
    });
    editor().select(hit ? [hit.clip.id] : []);
    if (!hit) return;
    const id = hit.clip.id;
    const { x, y } = hit.clip.transform;
    const near0 = (n: number) => (Math.abs(n) < 0.012 ? 0 : n);
    let moved = false;
    canvas.setPointerCapture(e.pointerId);
    canvas.onpointermove = (m) => {
      const dx = m.clientX - e.clientX;
      const dy = m.clientY - e.clientY;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      moved = true;
      editor().preview(
        updateClips(before, [id], (c) => ({
          ...c,
          transform: { ...c.transform, x: near0(x + dx / rect.width), y: near0(y + dy / rect.height) },
        })),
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
    <section aria-label="Preview" className="flex min-h-0 min-w-0 flex-col">
      <div className="grid min-h-0 flex-1 place-items-center p-3 [container-type:size]">
        <div
          className="relative overflow-hidden bg-black"
          style={{ aspectRatio: ratio, width: `min(100cqw, ${100 * ratio}cqh)` }}
        >
          <canvas ref={canvasRef} onPointerDown={drag} className="block h-full w-full touch-none" />
          <div ref={outlineRef} hidden className="pointer-events-none absolute border border-mark" />
        </div>
      </div>
      <div className="grid h-10 grid-cols-[1fr_auto_1fr] items-center border-t border-line px-3">
        <Timecode />
        <div className="flex">
          <button className="btn px-2" onClick={() => player.seek(0)} title="Go to start (Home)" aria-label="Go to start">
            <Icon name="start" />
          </button>
          <button
            className="btn px-3"
            onClick={() => player.toggle()}
            title={playing ? 'Pause (Space)' : 'Play (Space)'}
            aria-label={playing ? 'Pause' : 'Play'}
          >
            <Icon name={playing ? 'pause' : 'play'} />
          </button>
          <button className="btn px-2" onClick={() => player.toEnd()} title="Go to end (End)" aria-label="Go to end">
            <Icon name="end" />
          </button>
        </div>
      </div>
    </section>
  );
}
