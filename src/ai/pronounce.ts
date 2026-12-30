/**
 * Turns English text into the sound symbols Kitten TTS reads. Ported from misaki's American English rules
 * (hexgrad, Apache-2.0). Where misaki runs a grammar model to choose between "a record" and "to record",
 * this looks at the neighbouring words.
 */
import { spokenText } from './spokenText';

type Entry = string | Record<string, string | null>;
export interface Dictionaries {
  /** misaki's checked and unchecked words. */
  gold: Record<string, Entry>;
  silver: Record<string, Entry>;
  /** CMUdict, mostly for names. */
  names: Record<string, string>;
  /** Guesses a word that none of them has. */
  guess(word: string): string;
}

interface Context {
  /** Whether the next sound is a vowel; null at a pause. */
  vowel: boolean | null;
  to: boolean;
}

const PRIMARY = 'ˈ';
const SECONDARY = 'ˌ';
const VOWELS = new Set('AIOQWYaiuæɑɒɔəɛɜɪʊʌᵻ');
const CONSONANTS = new Set('bdfhjklmnpstvwzðŋɡɹɾʃʒʤʧθ');
const HEAVY = new Set('AIOQWYʤʧ');
const FLAPS = new Set('AIOWYiuæɑəɛɪɹʊʌ');
const PAUSES = new Set(';:,.!?—…');
const JUNK = /^['’,\-._/]*$/;
const PIECES =
  /^'+|\p{Lu}(?=\p{Lu}\p{Ll})|(?:^-)?(?:\d?[,.]?\d)+|[-_]+|'{2,}|\p{L}*?(?:'\p{L})*?\p{Ll}(?=\p{Lu})|\p{L}+(?:'\p{L})*|[^-_\p{L}'\d]|'+$/gu;
/** Longest text the model was trained on, in symbols. */
const MAX_SOUNDS = 350;

const set = (words: string) => new Set(words.split(' '));
const DETERMINERS = set('the a an my your his her its our their this that these those some any no each every another');
const OBJECTS = set('the a an my your his her its our their this that these those it them me us him everything something');
const HELPERS = set('to will can could would should must might may shall cannot do does did let lets let\'s please i\'ll you\'ll we\'ll they\'ll he\'ll she\'ll it\'ll i\'d you\'d we\'d they\'d');
const SUBJECTS = set('i you we they who');
const PERFECTS = set('have has had i\'ve you\'ve we\'ve they\'ve');
const STATES = set('is are was were be been being by very so too more');
const PLACES = set('in on at near with here there');
const BEFORE_NOUNS = set('of with for in on from without one two three four five');
const ADVERBS = set('not never always also just really only then often usually still even');
const AFTER_THAT = set('is was will would can could means makes made looks sounds works one way time day');
/** Written in capitals, these are initials and not the small word. */
const INITIALS = set('US ID OS IT AI AM PM AD');

/** Moves stress marks to just before the vowel they belong to. */
const restress = (sounds: string) => {
  const mark = sounds[0];
  const at = [...sounds].findIndex((c) => VOWELS.has(c));
  return sounds.slice(1, at) + mark + sounds.slice(at);
};

export function applyStress(sounds: string, stress: number | null): string {
  const primary = sounds.includes(PRIMARY);
  const secondary = sounds.includes(SECONDARY);
  if (stress === null) return sounds;
  if (stress < -1) return sounds.replace(/[ˈˌ]/g, '');
  if (stress === -1 || (stress <= 0 && primary)) return sounds.replaceAll(SECONDARY, '').replaceAll(PRIMARY, SECONDARY);
  if (!primary && !secondary) {
    if (stress < 0 || ![...sounds].some((c) => VOWELS.has(c))) return sounds;
    return restress((stress > 1 ? PRIMARY : SECONDARY) + sounds);
  }
  return stress >= 1 && !primary ? sounds.replaceAll(SECONDARY, PRIMARY) : sounds;
}

const family = (tag: string) =>
  tag.startsWith('VB') ? 'VERB' : tag.startsWith('NN') ? 'NOUN' : tag.startsWith('JJ') ? 'ADJ' : tag;

/** A plain guess at a word's part of speech. Empty means unsure. */
function tagOf(word: string, before: string[], after: string | undefined, starts: boolean): string {
  const lower = word.toLowerCase();
  const next = after?.toLowerCase();
  if (lower === 'a') return word === 'a' || (starts && next) ? 'DT' : 'NN';
  if (lower === 'the') return 'DT';
  if (lower === 'to') return 'TO';
  if (lower === 'i') return 'PRP';
  if (INITIALS.has(word)) return 'NNP';
  if (lower === 'in' || lower === 'by') return 'IN';
  if (lower === 'used') return 'VBD';
  if (lower === 'that') return !next || AFTER_THAT.has(next) ? 'DT' : 'IN';
  const previous = before.findLast((w) => !ADVERBS.has(w)) ?? '';
  if (HELPERS.has(previous) || previous.endsWith("n't")) return 'VB';
  if (SUBJECTS.has(previous)) return 'VBP';
  if (PERFECTS.has(previous)) return 'VBN';
  if (STATES.has(previous)) return lower === 'read' ? 'VBN' : 'JJ';
  if (/^(he|she|it)$/.test(previous)) return lower.endsWith('s') ? 'VBZ' : 'VBD';
  if (DETERMINERS.has(previous)) return 'NN';
  // "Record your screen", "then use the blade".
  if (next && OBJECTS.has(next)) return 'VB';
  if (previous && next && /^lives?$/.test(lower) && PLACES.has(next)) return 'VB';
  return BEFORE_NOUNS.has(previous) ? 'NN' : '';
}

export function createPronouncer(d: Dictionaries) {
  /** Adds "Hello" for "hello" and the other way round. */
  const grow = (words: Record<string, Entry>) => {
    const all = new Map<string, Entry>();
    for (const [word, sounds] of Object.entries(words)) {
      if (word.length < 2) continue;
      const lower = word.toLowerCase();
      const title = lower[0].toUpperCase() + lower.slice(1);
      if (word === lower) all.set(title, sounds);
      else if (word === title) all.set(lower, sounds);
    }
    for (const [word, sounds] of Object.entries(words)) all.set(word, sounds);
    return all;
  };
  const gold = grow(d.gold);
  const silver = grow(d.silver);
  const plain = (word: string) => gold.get(word) as string;

  const initials = (word: string) => {
    const letters = [...word].filter((c) => /[a-z]/i.test(c)).map((c) => gold.get(c.toUpperCase()));
    if (!letters.length || letters.some((l) => typeof l !== 'string')) return null;
    const sounds = applyStress(letters.join(''), 0);
    const at = sounds.lastIndexOf(SECONDARY);
    return at < 0 ? sounds : sounds.slice(0, at) + PRIMARY + sounds.slice(at + 1);
  };

  const isKnown = (word: string) =>
    gold.has(word) || silver.has(word) ||
    (/^[a-z]+$/i.test(word) &&
      (word.length === 1 ||
        (word === word.toUpperCase() && gold.has(word.toLowerCase())) ||
        word.slice(1) === word.slice(1).toUpperCase()));

  const lookup = (word: string, tag: string, stress: number | null, ctx: Context): string | null => {
    let spelled = false;
    if (word === word.toUpperCase() && !gold.has(word)) {
      word = word.toLowerCase();
      spelled = tag === 'NNP';
    }
    let found = gold.get(word) ?? (spelled ? undefined : silver.get(word));
    if (typeof found === 'object') {
      const key = ctx.vowel === null && 'None' in found ? 'None' : tag in found ? tag : family(tag);
      found = (key in found ? found[key] : found.DEFAULT) ?? undefined;
    }
    if (found === undefined || (spelled && !found.includes(PRIMARY))) {
      const letters = initials(word);
      if (letters) return letters;
    }
    return found === undefined ? null : applyStress(found, stress);
  };

  type Ending = (word: string, tag: string, stress: number | null, ctx: Context) => string | null;
  const addS = (stem: string) =>
    stem + (/[ptkfθ]$/.test(stem) ? 's' : /[szʃʒʧʤ]$/.test(stem) ? 'ᵻz' : 'z');
  const endsS: Ending = (word, tag, stress, ctx) => {
    if (word.length < 3 || !word.endsWith('s')) return null;
    const stem =
      !word.endsWith('ss') && isKnown(word.slice(0, -1)) ? word.slice(0, -1)
      : (word.endsWith("'s") || (word.length > 4 && /[^i]es$/.test(word))) && isKnown(word.slice(0, -2)) ? word.slice(0, -2)
      : word.length > 4 && word.endsWith('ies') && isKnown(`${word.slice(0, -3)}y`) ? `${word.slice(0, -3)}y`
      : null;
    const sounds = stem && lookup(stem, tag, stress, ctx);
    return sounds ? addS(sounds) : null;
  };
  const endsEd: Ending = (word, tag, stress, ctx) => {
    if (word.length < 4 || !word.endsWith('d')) return null;
    const stem =
      !word.endsWith('dd') && isKnown(word.slice(0, -1)) ? word.slice(0, -1)
      : word.length > 4 && /[^e]ed$/.test(word) && isKnown(word.slice(0, -2)) ? word.slice(0, -2)
      : null;
    const s = stem && lookup(stem, tag, stress, ctx);
    if (!s) return null;
    if (/[pkfθʃsʧ]$/.test(s)) return `${s}t`;
    if (s.endsWith('d')) return `${s}ᵻd`;
    if (!s.endsWith('t')) return `${s}d`;
    return FLAPS.has(s.at(-2)!) ? `${s.slice(0, -1)}ɾᵻd` : `${s}ᵻd`;
  };
  const endsIng: Ending = (word, tag, stress, ctx) => {
    if (word.length < 5 || !word.endsWith('ing')) return null;
    const stem =
      word.length > 5 && isKnown(word.slice(0, -3)) ? word.slice(0, -3)
      : isKnown(`${word.slice(0, -3)}e`) ? `${word.slice(0, -3)}e`
      : word.length > 5 && /([bcdgklmnprstvxz])\1ing$|cking$/.test(word) && isKnown(word.slice(0, -4)) ? word.slice(0, -4)
      : null;
    const s = stem && lookup(stem, tag, stress, ctx);
    if (!s) return null;
    return s.endsWith('t') && FLAPS.has(s.at(-2)!) ? `${s.slice(0, -1)}ɾɪŋ` : `${s}ɪŋ`;
  };

  /** Small words whose sound depends on what follows them. */
  const special = (word: string, tag: string, ctx: Context): string | null => {
    const lower = word.toLowerCase();
    const small = word !== word.toUpperCase();
    if (/^(?:[a-z]{1,2}\.)+[a-z]{0,2}$/i.test(word)) return initials(word);
    if (lower === 'a') return tag === 'DT' ? 'ɐ' : 'ˈA';
    if (word === 'am' && ctx.vowel !== null) return 'ɐm';
    if (lower === 'am') return tag === 'NNP' ? initials(word) : (lookup('am', '', null, ctx) ?? null);
    if (lower === 'an' && small) return 'ɐn';
    if (word === 'I') return 'ˌI';
    if (lower === 'to') return ctx.vowel === null ? plain('to') : ctx.vowel ? 'tʊ' : 'tə';
    if (lower === 'in') return `${ctx.vowel === null ? PRIMARY : ''}ɪn`;
    if (lower === 'the') return ctx.vowel ? 'ði' : 'ðə';
    if (lower === 'used') {
      const used = gold.get('used') as Record<string, string>;
      return ctx.to ? used.VBD : used.DEFAULT;
    }
    return null;
  };

  const say = (written: string, tag: string, ctx: Context): string | null => {
    let word = written;
    const lower = word.toLowerCase();
    const upper = word === word.toUpperCase();
    const stress = word === lower ? null : upper ? 2 : 0.5;
    const own = special(word, tag, ctx);
    if (own) return applyStress(own, null);
    const endings = [endsS, endsEd, endsIng];
    if (
      word.length > 1 && word !== lower && /^[a-z']+$/i.test(word) && (tag !== 'NNP' || word.length > 7) &&
      !gold.has(word) && !silver.has(word) && (upper || word.slice(1) === lower.slice(1)) &&
      (gold.has(lower) || silver.has(lower) || endings.some((e) => e(lower, tag, stress, ctx)))
    ) word = lower;
    if (isKnown(word)) return lookup(word, tag, stress, ctx);
    if (word.endsWith("s'") && isKnown(`${word.slice(0, -2)}'s`)) return lookup(`${word.slice(0, -2)}'s`, tag, stress, ctx);
    if (word.endsWith("'") && isKnown(word.slice(0, -1))) return lookup(word.slice(0, -1), tag, stress, ctx);
    return endsS(word, tag, stress, ctx) ?? endsEd(word, tag, stress, ctx) ?? endsIng(word, tag, stress ?? 0.5, ctx);
  };

  /** For words misaki lacks: CMUdict, then a guess from the spelling. */
  const sayUnknown = (text: string): string => {
    const one = (word: string): string => {
      const lower = word.toLowerCase();
      const named = d.names[lower] ?? (lower.endsWith("'s") && d.names[lower.slice(0, -2)] ? addS(d.names[lower.slice(0, -2)]) : null);
      if (named) return named;
      return word.includes('-') ? word.split('-').filter(Boolean).map(one).join(' ') : d.guess(word);
    };
    const letters = text
      .replace(/[øØ]/g, 'o').replace(/ß/g, 'ss').replace(/[æÆ]/g, 'ae').replace(/[œŒ]/g, 'oe')
      .replace(/[łŁ]/g, 'l').replace(/[đĐ]/g, 'd').normalize('NFKD').replace(/\p{M}/gu, '');
    return (letters.match(/[a-z'.-]+/gi) ?? [])
      .map((w) => w.replace(/^['.-]+|['.-]+$/g, '')).filter(Boolean).map(one).join(' ');
  };

  const contextAfter = (sounds: string, text: string, ctx: Context): Context => {
    const first = [...sounds].find((c) => VOWELS.has(c) || CONSONANTS.has(c) || PAUSES.has(c));
    return { vowel: !first ? ctx.vowel : PAUSES.has(first) ? null : VOWELS.has(first), to: /^to$/i.test(text) };
  };

  /** One written word, which may hold several: "easy-going", "EliteCut". */
  const sayWord = (text: string, tag: string, start: Context): [string, Context] => {
    const pieces = text.match(PIECES) ?? [];
    const sounds: (string | null)[] = pieces.map(() => null);
    let ctx = start;
    let left = 0;
    let right = pieces.length;
    while (left < right) {
      const part = pieces.slice(left, right).join('');
      const said = JUNK.test(part) ? null : say(part, tag, ctx);
      if (said !== null) {
        sounds[left] = said;
        sounds.fill('', left + 1, right);
        ctx = contextAfter(said, part, ctx);
        right = left;
        left = 0;
      } else if (left + 1 < right) left++;
      else {
        right--;
        if (!JUNK.test(pieces[right])) {
          const whole = sayUnknown(text);
          return [whole, contextAfter(whole, text, start)];
        }
        sounds[right] = '';
        left = 0;
      }
    }
    if (text.includes('/')) return [sounds.filter(Boolean).join(' '), ctx];
    // Only some parts of a compound keep their full stress.
    const spoken = sounds.flatMap((s, i) => (s ? [{ s, i }] : []));
    const strong = (s: string) => s.includes(PRIMARY);
    const weight = (s: string) => [...s].reduce((sum, c) => sum + (HEAVY.has(c) ? 2 : 1), 0);
    if (spoken.length === 2 && pieces[spoken[0].i].length === 1) {
      sounds[spoken[1].i] = applyStress(spoken[1].s, -0.5);
    } else if (spoken.length > 1 && spoken.filter((x) => strong(x.s)).length > (spoken.length + 1) >> 1) {
      spoken
        .sort((a, b) => +strong(a.s) - +strong(b.s) || weight(a.s) - weight(b.s) || a.i - b.i)
        .slice(0, spoken.length >> 1)
        .forEach((x) => (sounds[x.i] = applyStress(x.s, -0.5)));
    }
    return [sounds.join(''), ctx];
  };

  /** Sound symbols for text that is already written as spoken. */
  const pronounce = (text: string): string => {
    type Token = { text: string; tag?: string; mark?: string; space: string };
    const tokens: Token[] = [];
    for (const chunk of text.split(/\s+/).filter(Boolean)) {
      const parts: Token[] = [];
      const mark = (c: string, opens: boolean) => {
        const as = c === '"' ? (opens ? '“' : '”') : '()'.includes(c) || PAUSES.has(c) ? c : '';
        parts.push({ text: c, mark: as, space: '' });
      };
      if (/^-+$/.test(chunk)) parts.push({ text: chunk, mark: '—', space: '' });
      else if (/^(?:\p{L}\.){2,}$/u.test(chunk)) parts.push({ text: chunk, space: '' });
      else {
        for (const piece of chunk.match(/[;:,!?—…"“”()]|\.+(?=$|[;:,!?"”)])|(?:(?!\.+(?:$|[;:,!?"”)]))[^;:,!?—…"“”()])+/g) ?? []) {
          if (/^[;:,!?—…"“”()]$/.test(piece)) mark(piece, !parts.some((p) => p.mark === undefined));
          else if (/^\.+$/.test(piece)) for (const c of piece) mark(c, false);
          else parts.push({ text: piece, space: '' });
        }
      }
      if (parts.length) parts.at(-1)!.space = ' ';
      tokens.push(...parts);
    }
    if (tokens.length && /^(?:\p{L}\.){2,}$/u.test(tokens.at(-1)!.text)) {
      tokens.at(-1)!.space = '';
      tokens.push({ text: '.', mark: '.', space: '' });
    }
    let before: string[] = [];
    tokens.forEach((token, i) => {
      if (token.mark !== undefined) {
        if (PAUSES.has(token.mark)) before = [];
        return;
      }
      const next = tokens[i + 1];
      token.tag = tagOf(token.text, before, next?.mark === undefined ? next?.text : undefined, !before.length);
      before.push(token.text.toLowerCase());
    });
    let ctx: Context = { vowel: null, to: false };
    let out = '';
    for (const token of tokens.reverse()) {
      let sounds = token.mark;
      if (sounds === undefined) [sounds, ctx] = sayWord(token.text, token.tag!, ctx);
      else ctx = contextAfter(sounds, token.text, ctx);
      out = sounds + token.space + out;
    }
    return out.replace(/ɾ/g, 'T').replace(/ʔ/g, 't').replace(/ {2,}/g, ' ').trim();
  };

  /** Text as pieces the model can say in one go, cut at sentence ends. */
  return (text: string): string[] => {
    const spoken = spokenText(text);
    const whole = pronounce(spoken);
    if (whole.length <= MAX_SOUNDS) return whole ? [whole] : [];
    const pieces: string[] = [];
    const push = (sounds: string) => {
      const last = pieces.at(-1);
      if (last !== undefined && last.length + 1 + sounds.length <= MAX_SOUNDS) pieces[pieces.length - 1] = `${last} ${sounds}`;
      else pieces.push(sounds);
    };
    for (const sentence of spoken.split(/(?<=[.!?])\s+/)) {
      let sounds = pronounce(sentence);
      while (sounds.length > MAX_SOUNDS) {
        const space = sounds.lastIndexOf(' ', MAX_SOUNDS);
        const cut = space > 0 ? space : MAX_SOUNDS;
        push(sounds.slice(0, cut));
        sounds = sounds.slice(cut).trim();
      }
      if (sounds) push(sounds);
    }
    return pieces;
  };
}
