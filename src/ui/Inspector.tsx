import { useState } from 'react';
import { setTransition, toggleKeyframe } from '../app/actions';
import { player } from '../engine/player';
import { clipDuration, clipEnd, clipTransform, findAsset, findClip, setTransform, updateClips } from '../model/ops';
import { EFFECTS } from '../model/look';
import { BLEND_MODES, type Asset, type BlendMode, type Clip, type Effect, type Project, type Transform, type TransitionType } from '../model/types';
import { useMaskSession } from '../state/maskSession';
import { editor, useEditor } from '../state/store';
import { NumberBox, Reset, Row, Section, Slider, useGesture } from './fields';
import { timecode } from './format';
import { Icon, type IconName } from './Icon';
import { TransitionArt } from './LibraryArt';
import { MaskControls } from './SmartMask';
import { TextPanel } from './TextPanel';

/** Settings of one effect on a clip. */
export function EffectControls({ clip, effect }: { clip: Clip; effect: Effect }) {
  const { begin, end, apply } = useGesture();
  const { name, params, color } = EFFECTS[effect.type];
  const edit = (patch: Partial<Effect>) => (p: Project) =>
    updateClips(p, [clip.id], (c) => ({
      ...c,
      effects: c.effects?.map((e) => (e.id === effect.id ? { ...e, ...patch } : e)),
    }));
  return (
    <Section
      title={name}
      enabled={effect.enabled}
      onToggle={() => editor().commit(edit({ enabled: !effect.enabled }))}
      actions={
        <span className="flex">
          <Reset
            label={name}
            disabled={params.every((q) => (effect.params[q.key] ?? q.value) === q.value) && effect.color === color}
            onClick={() =>
              editor().commit(edit({ params: Object.fromEntries(params.map((q) => [q.key, q.value])), ...(color && { color }) }))
            }
          />
          <button
            className="mini"
            title="Remove effect"
            aria-label={`Remove ${name}`}
            onClick={() =>
              editor().commit((p) =>
                updateClips(p, [clip.id], (c) => ({ ...c, effects: c.effects?.filter((e) => e.id !== effect.id) })),
              )
            }
          >
            <Icon name="trash" size={14} />
          </button>
        </span>
      }
    >
      {effect.color && (
        <Row label="Color">
          <input
            type="color"
            aria-label={`${name} color`}
            className="field w-full px-1"
            value={effect.color}
            onFocus={begin}
            onBlur={end}
            onChange={(e) => apply(edit({ color: e.target.value }))}
          />
        </Row>
      )}
      {params.map((q) => (
        <Slider
          key={q.key}
          label={q.name}
          value={effect.params[q.key] ?? q.value}
          min={q.min}
          max={q.max}
          reset={q.value}
          onEdit={(v) => edit({ params: { ...effect.params, [q.key]: v } })}
        />
      ))}
    </Section>
  );
}

type Edit = (p: Project) => Project;
type EditClip = (fn: (c: Clip) => Clip) => Edit;

const PAIR = 'grid grid-cols-[10px_minmax(0,56px)_minmax(16px,1fr)_10px_minmax(0,56px)] items-center gap-1.5';

function VideoTab({ clip, edit }: { clip: Clip; edit: EditClip }) {
  const { width, height } = useEditor((s) => s.project.settings);
  const playhead = useEditor((s) => s.playhead);
  const { x, y, scale, scaleY = scale, rotation = 0, opacity } = clipTransform(clip, playhead);
  const linked = clip.transform.scaleY === undefined && !clip.keyframes?.some((k) => k.transform.scaleY !== undefined);
  const now = clip.inPoint + playhead - clip.start;
  const inside = now >= clip.inPoint && now < clip.outPoint;
  const keys = clip.keyframes ?? [];
  const onKey = keys.some((k) => Math.abs(k.time - now) <= 1000);
  const transform = (patch: Partial<Transform>) => edit((c) => setTransform(c, editor().playhead, patch));
  const before = keys.findLast((k) => k.time < now - 1000);
  const after = keys.find((k) => k.time > now + 1000);
  const jump = (label: string, icon: IconName, to?: { time: number }) => (
    <button className="mini" title={label} aria-label={label} disabled={!to} onClick={() => player.seek(clip.start + to!.time - clip.inPoint)}>
      <Icon name={icon} size={14} />
    </button>
  );
  const keyLabel = onKey ? 'Remove keyframe' : 'Add keyframe';
  /** Linking makes the height follow the width at every keyframe. */
  const link = () =>
    editor().commit(
      edit((c) => {
        const change = (q: Transform): Transform => ({ ...q, scaleY: linked ? q.scale : undefined });
        return { ...c, transform: change(c.transform), keyframes: c.keyframes?.map((k) => ({ ...k, transform: change(k.transform) })) };
      }),
    );
  const unzoomed = { scale: 1, scaleY: linked ? undefined : 1 };
  const flipped = !!clip.flipX || !!clip.flipY;
  const flip = (key: 'flipX' | 'flipY', label: string, path: string) => (
    <button
      className={`field grid w-8 place-items-center ${clip[key] ? '!bg-raised !text-bright' : ''}`}
      aria-pressed={!!clip[key]}
      aria-label={label}
      title={label}
      onClick={() => editor().commit(edit((c) => ({ ...c, [key]: !c[key] })))}
    >
      <svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor" aria-hidden="true"><path d={path} /></svg>
    </button>
  );
  return (
    <>
      <Section
        title="Transform"
        actions={
          <span className="flex">
            {jump('Previous keyframe', 'stepBack', before)}
            <button
              className={`mini ${onKey ? '!text-mark' : keys.length ? '!text-bright' : ''}`}
              title={keyLabel}
              aria-label={keyLabel}
              aria-pressed={onKey}
              disabled={!inside}
              onClick={() => toggleKeyframe(clip)}
            >
              <Icon name={onKey ? 'keyframeOn' : 'keyframe'} size={14} />
            </button>
            {jump('Next keyframe', 'stepForward', after)}
            <Reset
              label="transform"
              disabled={x === 0 && y === 0 && scale === 1 && scaleY === 1 && !rotation && !flipped}
              onClick={() =>
                editor().commit((p) =>
                  edit((c) => ({ ...c, flipX: undefined, flipY: undefined }))(transform({ x: 0, y: 0, rotation: 0, ...unzoomed })(p)),
                )
              }
            />
          </span>
        }
      >
        <Row label="Zoom" end={<Reset label="zoom" disabled={scale === 1 && scaleY === 1} onClick={() => editor().commit(transform(unzoomed))} />}>
          <span className={PAIR}>
            X
            <NumberBox label="Zoom X" className="w-full" value={scale} min={0.05} max={4} step={0.01} digits={3} onEdit={(v) => transform({ scale: v })} />
            <button
              className={`mini justify-self-center ${linked ? '!text-bright' : 'opacity-60'}`}
              title={linked ? 'Width and height are linked' : 'Link height to width'}
              aria-label="Link width and height"
              aria-pressed={linked}
              onClick={link}
            >
              <Icon name="link" size={14} />
            </button>
            Y
            <NumberBox label="Zoom Y" className="w-full" value={scaleY} min={0.05} max={4} step={0.01} digits={3} onEdit={(v) => transform(linked ? { scale: v } : { scaleY: v })} />
          </span>
        </Row>
        <Row
          label="Position"
          end={<Reset label="position" disabled={x === 0 && y === 0} onClick={() => editor().commit(transform({ x: 0, y: 0 }))} />}
        >
          <span className={PAIR}>
            X
            <NumberBox label="Position X in pixels" className="w-full" value={x * width} min={-width} max={width} digits={1} onEdit={(v) => transform({ x: v / width })} />
            <span />
            Y
            <NumberBox label="Position Y in pixels" className="w-full" value={y * height} min={-height} max={height} digits={1} onEdit={(v) => transform({ y: v / height })} />
          </span>
        </Row>
        <Slider label="Rotation Angle" value={rotation} min={-360} max={360} step={0.1} digits={1} reset={0} onEdit={(v) => transform({ rotation: v })} />
        <Row label="Flip" end={<Reset label="flip" disabled={!flipped} onClick={() => editor().commit(edit((c) => ({ ...c, flipX: undefined, flipY: undefined })))} />}>
          <span className="flex gap-1.5">
            {flip('flipX', 'Flip across', 'M7 2v12L1 14zM9 2v12l6 0zM7.600 1h.8v14h-.8z')}
            {flip('flipY', 'Flip down', 'M2 7h12L14 1zM2 9h12l0 6zM1 7.600v.8h14v-.8z')}
          </span>
        </Row>
      </Section>
      <Section title="Composite">
        <Row
          label="Composite Mode"
          end={<Reset label="composite mode" disabled={(clip.blend ?? 'normal') === 'normal'} onClick={() => editor().commit(edit((c) => ({ ...c, blend: undefined })))} />}
        >
          <select
            className="field"
            aria-label="Composite Mode"
            value={clip.blend ?? 'normal'}
            onChange={(e) => {
              const mode = e.target.value as BlendMode;
              editor().commit(edit((c) => ({ ...c, blend: mode === 'normal' ? undefined : mode })));
            }}
          >
            {BLEND_MODES.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </Row>
        <Slider label="Opacity" value={opacity * 100} min={0} max={100} digits={1} reset={100} onEdit={(v) => transform({ opacity: v / 100 })} />
      </Section>
    </>
  );
}

/** The lowest level on the slider stands for silence. */
const SILENT_DB = -60;
const MAX_DB = 20 * Math.log10(2);
const toDb = (volume: number) => (volume > 0 ? Math.max(SILENT_DB, 20 * Math.log10(volume)) : SILENT_DB);
const fromDb = (db: number) => (db <= SILENT_DB ? 0 : 10 ** (db / 20));

function AudioTab({ clip, edit }: { clip: Clip; edit: EditClip }) {
  return (
    <Section title="Volume">
      <Slider
        label="Level (dB)"
        value={toDb(clip.volume)}
        min={SILENT_DB}
        max={MAX_DB}
        step={0.1}
        digits={1}
        reset={0}
        onEdit={(db) => edit((c) => ({ ...c, volume: fromDb(db) }))}
      />
    </Section>
  );
}

function EffectsTab({ clip }: { clip: Clip }) {
  return (
    <>
      <MaskControls clip={clip} />
      {clip.effects?.map((e) => <EffectControls key={e.id} clip={clip} effect={e} />)}
      <div className="flex items-center justify-between gap-2 px-2.5 py-2">
        <span className="text-dim">{clip.effects?.length ? '' : 'No effects on this clip'}</span>
        <button className="text-bright hover:underline" onClick={() => editor().set({ browser: 'effects' })}>
          Effects library
        </button>
      </div>
    </>
  );
}

const STYLES: [TransitionType | null, string][] = [
  [null, 'Cut'],
  ['crossfade', 'Crossfade'],
  ['dip', 'Dip'],
  ['wipe', 'Wipe'],
];

function TransitionTab({ clip, edit }: { clip: Clip; edit: EditClip }) {
  const longest = Math.min(3, clipDuration(clip) / 1e6);
  const current = clip.transitionIn;
  return (
    <Section title="Start of clip">
      <div className="grid grid-cols-4 gap-1.5 px-2.5 pb-1.5">
        {STYLES.map(([type, name]) => {
          const on = (current?.type ?? null) === type;
          return (
            <button key={name} aria-pressed={on} className={`group min-w-0 text-[11px] ${on ? 'text-bright' : 'hover:text-bright'}`} onClick={() => setTransition(type)}>
              <span className={`block outline-2 ${on ? 'outline-mark' : 'outline-transparent'}`}>
                <TransitionArt type={type} />
              </span>
              <span className="mt-1 block truncate">{name}</span>
            </button>
          );
        })}
      </div>
      {current && (
        <Slider
          label="Length (s)"
          value={Math.min(longest, current.duration / 1e6)}
          min={Math.min(0.1, longest)}
          max={longest}
          step={0.01}
          onEdit={(v) => edit((c) => ({ ...c, transitionIn: { ...c.transitionIn!, duration: Math.round(v * 1e6) } }))}
        />
      )}
    </Section>
  );
}

function Facts({ title, rows }: { title: string; rows: [string, string | false][] }) {
  return (
    <Section title={title}>
      <dl className="grid grid-cols-[minmax(64px,34%)_minmax(0,1fr)] gap-x-2 gap-y-1.5 px-2">
        {rows.map(([label, value]) =>
          value ? (
            <div key={label} className="contents">
              <dt className="text-right text-dim">{label}</dt>
              <dd className="break-words text-bright tabular-nums select-text">{value}</dd>
            </div>
          ) : null,
        )}
      </dl>
    </Section>
  );
}

function FileTab({ clip, asset }: { clip: Clip; asset: Asset }) {
  const fps = useEditor((s) => s.project.settings.fps);
  const timed = asset.duration > 0;
  return (
    <>
      <Facts
        title="File"
        rows={[
          ['Name', asset.name],
          ['Kind', { video: 'Video', audio: 'Audio', image: 'Still' }[asset.kind]],
          ['Frame', !!asset.width && `${asset.width} × ${asset.height}`],
          ['Length', timed && timecode(asset.duration, fps)],
          ['Sound', asset.kind === 'video' && (asset.hasAudio ? 'Yes' : 'No')],
          ['Size', `${(asset.size / 1e6).toFixed(1)} MB`],
        ]}
      />
      <Facts
        title="Clip"
        rows={[
          ['Start', timecode(clip.start, fps)],
          ['End', timecode(clipEnd(clip), fps)],
          ['Length', timecode(clipDuration(clip), fps)],
          ['Source in', timed && timecode(clip.inPoint, fps)],
          ['Source out', timed && timecode(clip.outPoint, fps)],
        ]}
      />
    </>
  );
}

type TabName = 'video' | 'audio' | 'effects' | 'transition' | 'file';
const TABS: [TabName, string, IconName][] = [
  ['video', 'Video', 'film'],
  ['audio', 'Audio', 'audio'],
  ['effects', 'Effects', 'effects'],
  ['transition', 'Transition', 'transitions'],
  ['file', 'File', 'metadata'],
];

function ClipInspector({ clip, visual, tab, onTab }: { clip: Clip; visual: boolean; tab: TabName; onTab(tab: TabName): void }) {
  const asset = useEditor((s) => findAsset(s.project, clip.assetId));
  const edit: EditClip = (fn) => (p) => updateClips(p, [clip.id], fn);
  const applies: Record<TabName, boolean> = {
    video: visual,
    audio: !!asset?.hasAudio,
    effects: visual,
    transition: visual,
    file: !!asset,
  };
  const masking = useMaskSession((s) => s.clipId === clip.id);
  const current = masking ? 'effects' : applies[tab] ? tab : visual ? 'video' : applies.audio ? 'audio' : 'file';
  const name = asset?.name ?? clip.text?.content.split('\n')[0];
  return (
    <>
      <h2 className="panel-title"><span className="truncate" title={name}>{name}</span></h2>
      <div role="tablist" aria-label="Clip settings" className="grid shrink-0 grid-cols-5 border-b border-line bg-panel px-2.5">
        {TABS.map(([id, label, icon]) => {
          const on = current === id;
          return (
            <button
              key={id}
              role="tab"
              aria-selected={on}
              disabled={!applies[id]}
              onClick={() => onTab(id)}
              className={`flex h-12.75 min-w-0 flex-col items-center justify-center gap-1.5 border-b-2 text-[11px] leading-none disabled:opacity-35 ${
                on ? 'border-mark text-bright' : 'border-transparent text-dim enabled:hover:text-bright'
              }`}
            >
              <Icon name={icon} size={20} />
              {id === 'video' && clip.text ? 'Title' : label}
            </button>
          );
        })}
      </div>
      <div role="tabpanel" className="min-h-0 flex-1 overflow-y-auto">
        {current === 'video' &&
          (clip.text ? <TextPanel clip={clip} settings={<VideoTab clip={clip} edit={edit} />} /> : <VideoTab clip={clip} edit={edit} />)}
        {current === 'audio' && <AudioTab clip={clip} edit={edit} />}
        {current === 'effects' && <EffectsTab clip={clip} />}
        {current === 'transition' && <TransitionTab clip={clip} edit={edit} />}
        {current === 'file' && asset && <FileTab clip={clip} asset={asset} />}
      </div>
    </>
  );
}

export function Inspector() {
  const selection = useEditor((s) => s.selection);
  const project = useEditor((s) => s.project);
  // Kept while moving between clips.
  const [tab, setTab] = useState<TabName>('video');
  const found = selection.length === 1 ? findClip(project, selection[0]) : null;
  return (
    <aside aria-label="Inspector" className="flex min-h-0 min-w-0 flex-col bg-panel">
      {found ? (
        <ClipInspector key={found.clip.id} clip={found.clip} visual={found.track.kind !== 'audio'} tab={tab} onTab={setTab} />
      ) : (
        <>
          <h2 className="panel-title">Inspector</h2>
          <p className="nothing">{selection.length ? `${selection.length} clips selected` : 'Nothing to inspect'}</p>
        </>
      )}
    </aside>
  );
}
