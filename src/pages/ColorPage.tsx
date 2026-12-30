import { useState } from 'react';
import { neutralGrade } from '../model/look';
import { updateClips } from '../model/ops';
import type { Grade, Project } from '../model/types';
import { useEditor } from '../state/store';
import { ClipStrip } from '../ui/ClipStrip';
import { Gallery, GradeActions } from '../ui/ColorGallery';
import { ColorNodes } from '../ui/ColorNodes';
import { useClipPicture } from '../ui/ColorThumbs';
import { Curves, Primaries, Scopes } from '../ui/ColorTools';
import { Icon, type IconName } from '../ui/Icon';
import { Preview } from '../ui/Preview';
import { MaskControls } from '../ui/SmartMask';
import { useTarget } from '../ui/useTarget';

const PALETTES = [
  ['wheels', 'Primaries', 'wheels'],
  ['curves', 'Curves', 'curves'],
  ['mask', 'Smart Mask', 'lut'],
] as const satisfies readonly (readonly [string, string, IconName])[];
type Palette = (typeof PALETTES)[number][0];

export function ColorPage() {
  const clip = useTarget();
  const picture = useClipPicture(clip);
  const hidden = useEditor((s) => s.hidden);
  const [palette, setPalette] = useState<Palette>('wheels');
  const [scopes, setScopes] = useState(true);
  const [neutral] = useState(neutralGrade);
  const grade = clip?.grade ?? neutral;
  const edit = (patch: Partial<Grade>) => (p: Project) =>
    clip ? updateClips(p, [clip.id], (c) => ({ ...c, grade: { ...(c.grade ?? neutralGrade()), ...patch } })) : p;
  const tools = { grade, edit };
  const shown = { ...tools, picture, effects: clip?.effects };
  const gallery = !hidden.includes('color.gallery');
  const nodes = !hidden.includes('color.nodes');
  const cell = 'grid h-full w-15 place-items-center border-r border-line hover:text-bright';

  return (
    <div className="flex h-full min-h-0 flex-col gap-px bg-line">
      <div
        className="grid min-h-0 flex-[263] grid-rows-[minmax(0,1fr)] gap-px"
        style={{ gridTemplateColumns: [gallery && 'minmax(0,32fr)', 'minmax(0,36fr)', nodes && 'minmax(0,32fr)'].filter(Boolean).join(' ') }}
      >
        {gallery && <Gallery {...shown} disabled={!clip} />}
        <Preview kind="color" />
        {nodes && <ColorNodes clip={clip} picture={picture} />}
      </div>
      {!hidden.includes('color.clips') && <ClipStrip current={clip} />}
      <div role="toolbar" aria-label="Color tools" className="flex h-9 shrink-0 items-center bg-base">
        {PALETTES.map(([id, name, icon]) => (
          <button key={id} title={name} aria-label={name} aria-pressed={palette === id} onClick={() => setPalette(id)} className={`${cell} ${palette === id ? 'text-bright' : 'text-dim'}`}>
            <Icon name={icon} size={20} />
          </button>
        ))}
        <button title="Scopes" aria-label="Scopes" aria-pressed={scopes} onClick={() => setScopes(!scopes)} className={`${cell} ml-auto border-r-0 border-l ${scopes ? 'text-bright' : 'text-dim'}`}>
          <Icon name="scopes" size={20} />
        </button>
      </div>
      {clip ? (
        <div key={clip.id} className={`grid min-h-0 flex-[301] grid-rows-[minmax(0,1fr)] gap-px ${scopes ? 'grid-cols-2' : 'grid-cols-[minmax(0,1fr)]'}`}>
          {palette === 'wheels' && (
            <section aria-label="Primaries" className="flex min-h-0 min-w-0 flex-col bg-panel">
              <div className="panel-title pr-1.5">
                <h2>Primaries - Color Wheels</h2>
                <GradeActions {...tools} />
              </div>
              <Primaries {...tools} />
            </section>
          )}
          {palette === 'curves' && <section aria-label="Curves" className="min-h-0 min-w-0"><Curves {...shown} title={<h2>Curves</h2>} /></section>}
          {palette === 'mask' && (
            <section aria-label="Smart Mask" className="min-h-0 min-w-0 overflow-y-auto bg-panel"><MaskControls clip={clip} /></section>
          )}
          {scopes && <section aria-label="Scopes" className="min-h-0 min-w-0"><Scopes title={<h2>Scopes</h2>} /></section>}
        </div>
      ) : (
        <p className="nothing flex-[301] bg-panel">No clip at the playhead</p>
      )}
    </div>
  );
}
