import { useMemo } from 'react';
import type { Equalizer, Project } from '../model/types';
import { NumberBox, Reset, useGesture } from './fields';

const FLAT: Equalizer = { low: 0, mid: 0, high: 0 };
/** The same filters as MixGraph in engine/audio.ts. */
const FILTERS = [
  { band: 'low', type: 'lowshelf', frequency: 180 },
  { band: 'mid', type: 'peaking', frequency: 1200 },
  { band: 'high', type: 'highshelf', frequency: 5000 },
] as const;
const Q = 0.8;
const BANDS = [
  ['high', 'High'],
  ['mid', 'Mid'],
  ['low', 'Low'],
] as const;

const WIDTH = 72;
const HEIGHT = 44;
/** Shown range in dB, above and below the middle. */
const RANGE = 21;
const LOWEST = 20;
const DECADES = 3;
const frequencies = Float32Array.from({ length: WIDTH + 1 }, (_, i) => LOWEST * 10 ** ((i / WIDTH) * DECADES));
const xOf = (hz: number) => (Math.log10(hz / LOWEST) / DECADES) * WIDTH;
const yOf = (db: number) => HEIGHT * (0.5 - db / (2 * RANGE));

let filters: BiquadFilterNode[] | undefined;

/** Combined response in dB, measured from real filter nodes. */
function response(eq: Equalizer): number[] {
  if (!filters) {
    const ctx = new OfflineAudioContext(1, 1, 48000);
    filters = FILTERS.map(({ type, frequency }) => new BiquadFilterNode(ctx, { type, frequency, Q }));
  }
  const total = Array<number>(frequencies.length).fill(0);
  const gain = new Float32Array(frequencies.length);
  const phase = new Float32Array(frequencies.length);
  filters.forEach((filter, i) => {
    filter.gain.value = eq[FILTERS[i].band];
    filter.getFrequencyResponse(frequencies, gain, phase);
    gain.forEach((g, k) => (total[k] += 20 * Math.log10(g)));
  });
  return total;
}

interface EqProps {
  name: string;
  value: Equalizer | undefined;
  onEdit(value: Equalizer): (p: Project) => Project;
}

export function Eq({ name, value = FLAT, onEdit }: EqProps) {
  const { apply } = useGesture();
  const { low, mid, high } = value;
  const flat = !low && !mid && !high;
  const curve = useMemo(
    () => response({ low, mid, high }).map((db, x) => `${x} ${yOf(db).toFixed(2)}`).join('L'),
    [low, mid, high],
  );
  return (
    <div>
      <div className="flex h-5 items-center justify-between text-[11px]">
        EQ
        <Reset label={`${name} EQ`} disabled={flat} onClick={() => apply(onEdit(FLAT))} />
      </div>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="none"
        height={HEIGHT}
        className="mb-1 block w-full border border-line bg-[#0f0f11] [&_path]:[vector-effect:non-scaling-stroke]"
        role="img"
        aria-label={`${name} EQ curve, 20 Hz to 20 kHz`}
      >
        <path d={[100, 1000, 10000].map((hz) => `M${xOf(hz)} 0V${HEIGHT}`).join('')} stroke="#26262b" />
        <path d={[12, -12].map((db) => `M0 ${yOf(db)}H${WIDTH}`).join('')} stroke="#26262b" />
        <path d={`M0 ${yOf(0)}H${WIDTH}`} stroke="#3f3f47" />
        <path d={`M0 ${yOf(0)}L${curve}L${WIDTH} ${yOf(0)}`} fill="#c4c4ca" fillOpacity="0.16" />
        <path d={`M${curve}`} fill="none" stroke={flat ? '#74747c' : '#e4e4e8'} strokeWidth="1.500" />
      </svg>
      {BANDS.map(([band, label]) => (
        <div key={band} className="flex h-5.5 items-center justify-between text-[11px]">
          {label}
          <NumberBox
            label={`${name} ${label} in dB`}
            value={value[band]}
            min={-18}
            max={18}
            step={0.5}
            digits={1}
            className="w-9 px-0! text-[11px]"
            onEdit={(v) => onEdit({ ...value, [band]: v })}
          />
        </div>
      ))}
    </div>
  );
}
