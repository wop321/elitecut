import { useEffect, useRef, useState } from 'react';
import { addTitle } from '../app/actions';
import { pictureText, type TextMoment } from '../engine/text';
import { defaultText, updateClips } from '../model/ops';
import { TEXT_PRESETS, restyle, type TextPreset } from '../model/textPresets';
import type { TextStyle } from '../model/types';
import { ownFonts } from '../state/fonts';
import { deletePreset, ownPresets } from '../state/textPresets';
import { editor, useEditor } from '../state/store';
import { SHOT, paint } from './ColorThumbs';
import { Icon } from './Icon';
import { Choices } from './TextPanel';

/** Length of the preview in seconds. */
const LENGTH = 3.2;

function Tile({ preset, apply, onDelete }: { preset: TextPreset; apply: boolean; onDelete?(): void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [playing, setPlaying] = useState(false);
  const fonts = ownFonts((s) => s.fonts);
  useEffect(() => {
    const ctx = canvas.current!.getContext('2d')!;
    const text: TextStyle = { ...defaultText(), ...preset.style };
    // As large as fits, so that it can be read.
    const { width, height } = pictureText(text, SHOT.height, 1);
    const scale = Math.min(3, (SHOT.width * 0.84) / width, (SHOT.height * 0.62) / height);
    const draw = (time: number) => {
      const moment: TextMoment = { time, length: LENGTH, fps: 30 };
      paint(ctx, { id: `title/${preset.name}`, time: time * 1e6, text, moment, scale });
    };
    if (!playing) {
      draw(LENGTH * 0.62);
      return;
    }
    const start = performance.now();
    let id = requestAnimationFrame(function step(now) {
      draw(Math.max(0, (now - start) / 1000) % (LENGTH + 0.3));
      id = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(id);
  }, [preset, playing, fonts]);

  const use = () => {
    if (!apply) return addTitle(preset.style, preset.at);
    const { selection, commit } = editor();
    commit((p) => updateClips(p, selection, (c) => (c.text ? { ...c, text: restyle(c.text, preset.style) } : c)));
  };
  return (
    <div className="group relative min-w-0 text-[11px]">
      <button
        className="block w-full text-left hover:text-bright"
        title={apply ? `Give the selected titles the ${preset.name} style` : `Add ${preset.name} at the playhead`}
        onClick={use}
        onPointerEnter={() => setPlaying(true)}
        onPointerLeave={() => setPlaying(false)}
        onFocus={() => setPlaying(true)}
        onBlur={() => setPlaying(false)}
      >
        <canvas ref={canvas} width={SHOT.width} height={SHOT.height} className="block aspect-video w-full bg-black outline-1 outline-line group-hover:outline-mark" />
        <span className="mt-1 block truncate">{preset.name}</span>
      </button>
      {onDelete && (
        <button className="mini absolute top-0.5 right-0.5 bg-black/70 opacity-0 group-hover:opacity-100 focus-visible:opacity-100" title={`Delete ${preset.name}`} aria-label={`Delete ${preset.name}`} onClick={onDelete}>
          <Icon name="trash" size={13} />
        </button>
      )}
    </div>
  );
}

/** Title presets. They play while the pointer is over them. */
export function TitleShelf() {
  const own = ownPresets((s) => s.presets);
  const [query, setQuery] = useState('');
  const content = useEditor((s) => s.project.tracks.some((t) => t.clips.length > 0));
  const titles = useEditor((s) => s.project.tracks.reduce((n, t) => n + t.clips.filter((c) => c.text && s.selection.includes(c.id)).length, 0));
  const [restyling, setRestyling] = useState(false);
  const apply = restyling && titles > 0;
  const groups: [string, TextPreset[]][] = [...(own.length ? [['Mine', own] as [string, TextPreset[]]] : []), ...TEXT_PRESETS];
  const shown = groups
    .map(([name, list]) => [name, list.filter((p) => `${p.name} ${name}`.toLowerCase().includes(query.trim().toLowerCase()))] as const)
    .filter(([, list]) => list.length);
  return (
    <>
      <h2 className="panel-title gap-2">
        Titles
        <input type="search" aria-label="Search titles" placeholder="Search" className="field ml-auto w-28 font-normal" value={query} onChange={(e) => setQuery(e.target.value)} />
      </h2>
      <div className="flex shrink-0 items-center gap-2 border-b border-line bg-base px-2.5 py-1.5">
        <span className="min-w-44 flex-1">
          <Choices
            label="What a click does"
            options={[['add', 'Add a new title'], ['style', titles > 1 ? `Restyle ${titles} titles` : 'Restyle selected']]}
            value={apply ? 'style' : 'add'}
            onChange={(v) => {
              if (v === 'style' && !titles) editor().set({ notice: 'Select one or more titles on the timeline first.' });
              setRestyling(v === 'style' && titles > 0);
            }}
          />
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto bg-panel px-2.5 pb-3">
        {shown.map(([name, list]) => (
          <section key={name} aria-label={name}>
            <h3 className="pt-3 pb-1.5 text-dim">{name}</h3>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-x-2 gap-y-2.5">
              {list.map((p) => (
                <Tile key={p.name} preset={p} apply={apply} onDelete={name === 'Mine' ? () => deletePreset(p.name) : undefined} />
              ))}
            </div>
          </section>
        ))}
        {!shown.length && <p className="py-3 text-dim">No title matches the search</p>}
        <div className="mt-4 grid gap-2">
          <button className="btn rounded-[3px]" disabled={!content} onClick={() => editor().set({ dialog: 'transcribe' })}>Captions from speech…</button>
          <button className="btn rounded-[3px]" onClick={() => editor().set({ dialog: 'speak' })}>Text to speech…</button>
        </div>
      </div>
    </>
  );
}
