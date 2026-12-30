import { STILL_DURATION, addTrack, defaultText, defaultTransform, newId } from './ops';
import { defaultMotion } from './text';
import { SECOND, type Clip, type Project, type Us } from './types';

export interface CaptionWord {
  text: string;
  start: Us;
  end: Us;
  /** Written without a space before it. */
  join?: boolean;
}

export interface Caption {
  text: string;
  start: Us;
  end: Us;
  /** When each word is said, in seconds from the start. */
  words?: number[];
}

const NAME = 'Captions';
const SIZE = 0.055;
const MAX_LENGTH: Us = 6_000_000;
const MIN_LENGTH: Us = 900_000;
/** A silence this long starts a new caption. */
const PAUSE: Us = 700_000;

/** Width in Latin letters; Chinese, Japanese and Korean characters are twice as wide. */
const widthOf = (s: string) =>
  [...s].reduce((n, c) => n + (/[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uff60]/.test(c) ? 2 : 1), 0);

const joined = (words: CaptionWord[]) =>
  words.reduce((s, w, i) => s + (i && !w.join ? ' ' : '') + w.text.trim(), '');

/** Splits text over two lines of similar width when it is too wide for one. */
function wrap(words: CaptionWord[], line: number): string {
  const whole = joined(words);
  if (widthOf(whole) <= line) return whole;
  let best = whole;
  let least = Infinity;
  for (let i = 1; i < words.length; i++) {
    const [a, b] = [joined(words.slice(0, i)), joined(words.slice(i))];
    const widest = Math.max(widthOf(a), widthOf(b));
    if (widest < least) [least, best] = [widest, `${a}\n${b}`];
  }
  return best;
}

/** Groups words into captions of at most two lines, ending at sentences and pauses. */
export function groupWords(words: CaptionWord[], line: number): Caption[] {
  const groups: CaptionWord[][] = [];
  for (const word of words) {
    if (!word.text.trim()) continue;
    const group = groups.at(-1);
    const last = group?.at(-1);
    const fits =
      group &&
      last &&
      !/[.?!…。？！]["'”’)]*$/.test(last.text) &&
      word.start - last.end < PAUSE &&
      word.end - group[0].start <= MAX_LENGTH &&
      // Two lines rarely split evenly, so they are not filled to the brim.
      widthOf(joined([...group, word])) <= line * 1.8;
    if (fits) group.push(word);
    else groups.push([word]);
  }
  return groups.map((group, i) => {
    const start = group[0].start;
    const next = groups[i + 1]?.[0].start ?? Infinity;
    const end = Math.max(group.at(-1)!.end, start + MIN_LENGTH);
    const text = wrap(group, line);
    const words = group.map((w) => (w.start - start) / SECOND);
    return {
      text,
      start,
      end: Math.max(start + 1, Math.min(end, next)),
      // Only when the written words are the spoken ones.
      ...(text.split(/\s+/).length === words.length && { words }),
    };
  });
}

/** Longest caption line that fits the frame. */
export const lineLength = ({ width, height }: Project['settings']) =>
  Math.max(10, Math.min(42, Math.floor((0.85 * width) / (height * SIZE * 0.52))));

/** Puts captions on their own track, in place of any made before. */
export function setCaptions(p: Project, captions: Caption[]): Project {
  const clips = captions.map((c): Clip => ({
    id: newId(),
    start: c.start,
    inPoint: 0,
    outPoint: c.end - c.start || STILL_DURATION,
    volume: 1,
    transform: { ...defaultTransform(), y: 0.38 },
    text: { ...defaultText(), content: c.text, size: SIZE, weight: 400, ...(c.words && { motion: { ...defaultMotion(), in: false, out: false, sync: c.words, synced: true } }) },
  }));
  const has = p.tracks.some((t) => t.kind === 'text' && t.name === NAME);
  const project = has ? p : addTrack(p, 'text');
  const id = has
    ? project.tracks.find((t) => t.kind === 'text' && t.name === NAME)!.id
    : project.tracks.find((t) => !p.tracks.includes(t))!.id;
  return { ...project, tracks: project.tracks.map((t) => (t.id === id ? { ...t, name: NAME, clips } : t)) };
}

export const hasCaptions = (p: Project) => p.tracks.some((t) => t.kind === 'text' && t.name === NAME && t.clips.length);
