import type { ReactNode } from 'react';
import { updateTrack } from '../model/ops';
import type { Project, Track } from '../model/types';
import { editor, useEditor } from '../state/store';
import { Tool } from './controls';
import { TRACK_COLORS } from './drawTimeline';
import { Eq } from './MixerEq';
import { FADER_INSET, FADER_MARKS, Fader, LevelBox, Pan, faderTaper } from './MixerFader';
import { LevelMeter, PeakLevel, Scale } from './MixerMeter';

export const MAIN_COLOR = '#2d6f94';

/** Tracks that carry sound in mixer order, numbered outwards from the middle of the timeline. */
export function channelsOf(tracks: readonly Track[]): { id: string; track: Track }[] {
  const video = tracks.filter((t) => t.kind === 'video').reverse();
  const audio = tracks.filter((t) => t.kind === 'audio');
  return [
    ...video.map((track, i) => ({ id: `V${i + 1}`, track })),
    ...audio.map((track, i) => ({ id: `A${i + 1}`, track })),
  ];
}

interface ChannelProps {
  id: string;
  name: string;
  color: string;
  trackId?: string;
  volume: number;
  onVolume(value: number): (p: Project) => Project;
  /** Controls between the name and the buttons. */
  children?: ReactNode;
  buttons: ReactNode;
  className?: string;
}

function Channel({ id, name, color, trackId, volume, onVolume, children, buttons, className = '' }: ChannelProps) {
  return (
    <div role="group" aria-label={name} className={`flex w-17 shrink-0 flex-col border-r border-line bg-panel ${className}`}>
      <div className="h-0.75 shrink-0" style={{ background: color }} />
      <div className="grid h-6.5 shrink-0 place-items-center border-b border-line text-[11px] text-bright">{id}</div>
      {children}
      <div className="grid h-6.5 shrink-0 place-items-center border-b border-line bg-base text-[11px] text-bright">
        <span className="max-w-full truncate px-1" title={name}>{name}</span>
      </div>
      <div className="flex h-8 shrink-0 items-center justify-center gap-1">{buttons}</div>
      <div className="flex shrink-0 justify-center">
        <LevelBox name={name} value={volume} onEdit={onVolume} />
      </div>
      <div className="flex min-h-24 flex-1 justify-center py-1.5">
        <Fader name={name} value={volume} onEdit={onVolume} />
        <Scale marks={FADER_MARKS} taper={faderTaper} className={`w-5 ${FADER_INSET}`} />
        <LevelMeter trackId={trackId} taper={faderTaper} className={`ml-1.5 w-2.75 ${FADER_INSET}`} />
      </div>
    </div>
  );
}

const TOGGLES = [
  ['M', 'muted', 'Mute', 'bg-alert'],
  ['S', 'solo', 'Solo', 'bg-[#d9a93a]'],
] as const;

/** Heights match across strips, so every fader lines up. */
const EQ_BOX = 'h-[142px] shrink-0 border-b border-line px-1 pt-0.5';
const PAN_BOX = 'h-10 shrink-0 border-b border-line px-1.5 pt-1';

export function TrackStrip({ id, track, full, silenced }: { id: string; track: Track; full: boolean; silenced: boolean }) {
  const set = (patch: Partial<Track>) => (p: Project) => updateTrack(p, track.id, patch);
  return (
    <Channel
      id={id}
      name={track.name}
      color={TRACK_COLORS[full ? 'audio' : track.kind].edge}
      trackId={track.id}
      volume={track.volume ?? 1}
      onVolume={(volume) => set({ volume })}
      buttons={TOGGLES.map(([letter, key, name, color]) => (
        <button
          key={key}
          aria-pressed={!!track[key]}
          aria-label={`${name} ${track.name}`}
          title={key === 'muted' && silenced ? 'Mute (silenced by another track\'s solo)' : name}
          onClick={() => editor().commit(set({ [key]: !track[key] }))}
          className={`h-5 w-6.5 rounded-xs border border-line text-[11px] font-semibold ${
            track[key]
              ? `${color} text-[#17171a]`
              : `bg-raised hover:text-bright ${key === 'muted' && silenced ? 'text-alert' : ''}`
          }`}
        >
          {letter}
        </button>
      ))}
    >
      {full && (
        <div className={EQ_BOX}>
          <Eq name={track.name} value={track.eq} onEdit={(eq) => set({ eq })} />
        </div>
      )}
      <div className={PAN_BOX}>
        <Pan name={track.name} value={track.pan ?? 0} onEdit={(pan) => set({ pan })} />
      </div>
    </Channel>
  );
}

/** The whole mix. Stays in view while the other strips scroll. */
export function MainStrip({ full }: { full: boolean }) {
  const volume = useEditor((s) => s.project.masterVolume ?? 1);
  const muted = useEditor((s) => s.muted);
  return (
    <Channel
      id="Bus 1"
      name="Main"
      color={MAIN_COLOR}
      volume={volume}
      onVolume={(v) => (p) => ({ ...p, masterVolume: v })}
      className="sticky right-0 z-1 border-l"
      buttons={
        <Tool
          size={18}
          icon={muted ? 'speakerOff' : 'speaker'}
          label={muted ? 'Unmute preview' : 'Mute preview'}
          on={!muted}
          onClick={() => editor().set({ muted: !muted })}
        />
      }
    >
      {full && <div className={EQ_BOX} />}
      <div className={`${PAN_BOX} text-[11px]`}>
        <div className="flex justify-between whitespace-nowrap">{full && 'Peak '}L <PeakLevel channel={0} /></div>
        <div className="flex justify-between whitespace-nowrap">{full && 'Peak '}R <PeakLevel channel={1} /></div>
      </div>
    </Channel>
  );
}
