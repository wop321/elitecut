import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { player } from '../engine/player';
import { layersAt } from '../engine/renderGraph';
import { clipTransform, findClip, projectDuration, setTransform, updateClips } from '../model/ops';
import { grabStill, markRange, playBackwards, toggleMarker } from '../app/actions';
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

const SELECT = 'h-5.5 shrink-0 rounded-[2px] bg-transparent pl-1.5 hover:text-bright';

/** Switches one viewer between the timeline and the media selected in the pool. */
export function ViewerModes() {
  const viewer = useEditor((s) => s.viewer);
  return (
    <>
      <Tool size={18} icon="picture" label="Show the selected media" on={viewer === 'source'} onClick={() => editor().set({ viewer: 'source' })} />
      <Tool size={18} icon="film" label="Show the timeline" on={viewer === 'timeline'} onClick={() => editor().set({ viewer: 'timeline' })} />
    </>
  );
}

/** Where the playhead is in the whole timeline, to drag. */
function Scrubber({ marks }: { marks: boolean }) {
  const playhead = useEditor((s) => s.playhead);
  const { markIn, markOut } = useEditor((s) => s.project);
  const length = useEditor((s) => projectDuration(s.project));
  const at = (t: number) => `${length ? Math.min(1, t / length) * 100 : 0}%`;
  return (
    <div className="relative mx-5 h-6.5 shrink-0 has-focus-visible:outline-1 has-focus-visible:outline-[#6ea8ff]">
      <div className={`absolute inset-x-0 top-[12px] ${marks ? 'h-1 border-y border-[#4a4b50]' : 'h-px bg-[#4a4b50]'}`} />
      {(marks || markIn !== undefined || markOut !== undefined) &&
        [markIn ?? 0, markOut ?? length].map((t, i) => (
          <svg key={i} viewBox="0 0 10 10" className="absolute top-[13px] size-2.5 -translate-x-1/2" style={{ left: at(t) }} aria-hidden="true">
            <path d="M5 0l4 4v5H1V4z" fill="#8f9095" />
          </svg>
        ))}
      {marks ? (
        <svg viewBox="0 0 12 16" className="absolute top-[4px] h-4 w-3 -translate-x-1/2" style={{ left: at(playhead) }} aria-hidden="true">
          <path d="M1 0h10v5L7 9v7H5V9L1 5z" fill="var(--color-mark)" />
        </svg>
      ) : (
        <div className="absolute top-[7px] h-2.75 w-1 -translate-x-1/2 bg-bright" style={{ left: at(playhead) }} />
      )}
      <input
        type="range"
        aria-label="Position in timeline"
        className="absolute inset-0 h-full w-full opacity-0 [&::-webkit-slider-thumb]:w-px"
        min={0}
        max={length || 1}
        step={1}
        value={playhead}
        onChange={(e) => player.seek(e.target.valueAsNumber)}
      />
    </div>
  );
}

/** Buttons that play and stop. */
export function PlayButtons({ size = 18 }: { size?: number }) {
  const playing = useEditor((s) => s.playing);
  const loop = useEditor((s) => s.loop);
  return (
    <div className="flex gap-1.5">
      <Tool size={size} icon="toStart" label="Go to start" shortcut="Home" onClick={() => player.seek(0)} />
      <Tool size={size - 2} icon="reverse" label="Play backwards" shortcut="J" onClick={playBackwards} />
      <Tool size={size - 2} icon="stop" label="Stop" onClick={() => player.pause()} />
      <Tool size={size - 2} icon="play" label={playing ? 'Pause' : 'Play'} shortcut="Space" on={playing} onClick={() => player.toggle()} />
      <Tool size={size} icon="toEnd" label="Go to end" shortcut="End" onClick={() => player.toEnd()} />
      <span className="[&_.tool[aria-pressed=true]]:text-mark">
        <Tool size={size} icon="loop" label="Loop" on={loop} onClick={() => editor().set({ loop: !loop })} />
      </span>
    </div>
  );
}

export function Speaker() {
  const muted = useEditor((s) => s.muted);
  return <Tool size={18} icon={muted ? 'speakerOff' : 'speaker'} label={muted ? 'Unmute preview' : 'Mute preview'} on={!muted} onClick={() => editor().set({ muted: !muted })} />;
}

function Transport({ kind }: { kind: ViewerKind }) {
  const marks = (
    <>
      <Tool size={18} icon="markIn" label="Mark in" shortcut="I" onClick={() => markRange('in')} />
      <Tool size={18} icon="markOut" label="Mark out" shortcut="O" onClick={() => markRange('out')} />
    </>
  );
  const position = (
    <span className={`text-bright ${kind === 'cut' ? 'text-[16px]' : 'text-[15px]'}`}>
      <Timecode of="playhead" />
    </span>
  );
  return (
    <div className={`@container shrink-0 bg-base ${kind === 'cut' ? 'border-t border-line' : ''}`}>
      {kind !== 'cut' && <Scrubber marks={kind === 'edit'} />}
      <div className={`flex items-center gap-2 overflow-hidden px-3 [&_.tool]:min-w-6.5 [&_.tool]:px-0 ${kind === 'cut' ? 'h-10.75' : 'h-8.5'}`}>
        <div className="flex flex-1 items-center gap-1 @max-[430px]:hidden">
          {kind === 'edit' || kind === 'cut' ? (
            <>
              <Tool size={18} icon="still" label="Grab still to media pool" onClick={() => void grabStill()} />
              <Tool size={16} icon="marker" label="Add or remove marker" shortcut="M" onClick={toggleMarker} />
            </>
          ) : kind === 'deliver' ? (
            <>
              {position}
              <Speaker />
            </>
          ) : (
            <>
              <Tool size={18} icon="still" label="Grab still to media pool" onClick={() => void grabStill()} />
              <Speaker />
            </>
          )}
        </div>
        <PlayButtons size={kind === 'cut' ? 20 : 18} />
        <div className="flex flex-1 items-center justify-end gap-1 whitespace-nowrap">
          {kind !== 'color' && <span className="flex @max-[430px]:hidden">{marks}</span>}
          {(kind === 'cut' || kind === 'color') && <span className="pl-3">{position}</span>}
        </div>
      </div>
    </div>
  );
}

/** The part of the timeline that is marked, above the picture. */
function Range() {
  const { markIn, markOut } = useEditor((s) => s.project);
  const { fps } = useEditor((s) => s.project.settings);
  const length = useEditor((s) => projectDuration(s.project));
  const [from, to] = [markIn ?? 0, markOut ?? length];
  return (
    <div className="flex h-6.5 items-center gap-2 border-b border-line px-2.5 whitespace-nowrap text-bright tabular-nums">
      <span className="text-dim">IN</span> {timecode(from, fps)}
      <span className="pl-4 text-dim">OUT</span> {timecode(to, fps)}
      <span className="ml-auto text-dim">DURATION</span> {timecode(Math.max(0, to - from), fps)}
    </div>
  );
}

/** The bars around the picture differ a little between pages. */
export type ViewerKind = 'cut' | 'edit' | 'color' | 'deliver' | 'fusion' | 'media';

export function Preview({ kind = 'edit', bare = false }: { kind?: ViewerKind; bare?: boolean }) {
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
      outline.style.rotate = `${-size.rotation}deg`;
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
      if (!b) return false;
      // Turned back, so that the clip's box is upright.
      const angle = (b.rotation * Math.PI) / 180;
      const [dx, dy] = [(px - transform.x) * rect.width, (py - transform.y) * rect.height];
      const across = dx * Math.cos(angle) - dy * Math.sin(angle);
      const down = dx * Math.sin(angle) + dy * Math.cos(angle);
      return Math.abs(across) <= (b.width * rect.width) / 2 && Math.abs(down) <= (b.height * rect.height) / 2;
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
  const name = (
    <span className="flex-1 truncate text-center text-bright">Timeline</span>
  );
  return (
    <section aria-label="Viewer" className="flex min-h-0 min-w-0 flex-col bg-base">
      {!bare && (
      <div className="@container shrink-0">
        <div className={`flex items-center gap-1 overflow-hidden border-b border-line px-2 [&_.tool]:h-5.5 [&_.tool]:min-w-6 ${kind === 'cut' ? 'h-7.5' : 'h-6'}`}>
          {(kind === 'edit' || kind === 'cut' || kind === 'media') && <ViewerModes />}
          <select
            aria-label="Viewer zoom"
            title="Viewer zoom"
            className={`${SELECT} text-bright`}
            value={zoom}
            onChange={(e) => setZoom(+e.target.value)}
          >
            <option value={0}>Fit</option>
            <option value={0.25}>25%</option>
            <option value={0.5}>50%</option>
            <option value={1}>100%</option>
            <option value={2}>200%</option>
          </select>
          {kind === 'edit' ? <span className="flex-1" /> : name}
          {kind !== 'edit' && <span className="pr-1 text-bright" title="Timeline duration"><Timecode of="duration" /></span>}
          <ShapeSelect className={`${SELECT} @max-[560px]:hidden`} />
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
          <Tool size={18} icon="safe" label="Safe areas" on={safeAreas} onClick={() => editor().set({ safeAreas: !safeAreas })} />
          <Tool size={18} icon="color" label="Bypass color and effects" on={!bypass} onClick={() => editor().set({ bypass: !bypass })} />
        </div>
        {kind === 'deliver' && <Range />}
        {kind === 'edit' && (
          <div className="flex h-7.5 items-center border-b border-line px-2 text-bright">
            <span title="Timeline duration"><Timecode of="duration" /></span>
            {name}
            <Timecode of="playhead" />
          </div>
        )}
      </div>
      )}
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
      {!bare && kind !== 'fusion' && <Transport kind={kind} />}
    </section>
  );
}
