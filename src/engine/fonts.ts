/** One font file that the user added. Files of the same family belong together. */
export interface OwnFont {
  /** The same family, weight and slant have the same id, so adding a font again replaces it. */
  id: string;
  family: string;
  /** As in CSS: '700', or '100 900' for a variable font. */
  weight: string;
  italic: boolean;
  data: Blob;
}

export type FontDetails = Pick<OwnFont, 'family' | 'weight' | 'italic'>;

export const isFontFile = (file: File) => /\.(ttf|otf|woff2?)$/i.test(file.name);

/** Fonts are written into CSS and shown up to the first comma. */
const clean = (name: string) => name.replace(/["\\,;\p{Cc}]/gu, ' ').replace(/\s+/g, ' ').trim();

const WORDS: [RegExp, number][] = [
  [/extra ?light|ultra ?light/i, 200],
  [/semi ?bold|demi ?bold/i, 600],
  [/extra ?bold|ultra ?bold/i, 800],
  [/thin|hairline/i, 100],
  [/light/i, 300],
  [/medium/i, 500],
  [/bold/i, 700],
  [/black|heavy/i, 900],
];

/** Guesses from a name such as "Inter-BoldItalic.woff2". */
function fromName(file: string): FontDetails {
  const base = file.replace(/\.[^.]*$/, '');
  const match = base.match(/^(.+?)[-_ ]((?:thin|hairline|extra|ultra|light|regular|medium|semi|demi|bold|black|heavy|italic|oblique).*)$/i);
  const [name, style] = match ? [match[1], match[2]] : [base, ''];
  return {
    family: clean(name.replaceAll('_', ' ')) || 'My font',
    weight: String(WORDS.find(([word]) => word.test(style))?.[1] ?? 400),
    italic: /italic|oblique/i.test(style),
  };
}

/** Finds a table of a TrueType, OpenType or WOFF font. */
async function table(file: DataView<ArrayBuffer>, tag: string): Promise<DataView | null> {
  const woff = file.getUint32(0) === 0x774f4646;
  const count = file.getUint16(woff ? 12 : 4);
  for (let i = 0; i < count; i++) {
    const at = woff ? 44 + i * 20 : 12 + i * 16;
    if (String.fromCharCode(...new Uint8Array(file.buffer, at, 4)) !== tag) continue;
    if (!woff) return new DataView(file.buffer, file.getUint32(at + 8), file.getUint32(at + 12));
    const [offset, packed, size] = [4, 8, 12].map((n) => file.getUint32(at + n));
    const bytes = file.buffer.slice(offset, offset + packed);
    if (packed === size) return new DataView(bytes);
    return new DataView(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
  }
  return null;
}

/** The family name, without the weight where the font says so. */
function familyName(name: DataView): string {
  let best = '';
  let score = 0;
  const start = name.getUint16(4);
  for (let i = 0; i < name.getUint16(2); i++) {
    const [platform, , language, id, length, offset] = [0, 2, 4, 6, 8, 10].map((n) => name.getUint16(6 + i * 12 + n));
    if ((id !== 1 && id !== 16) || platform === 2) continue;
    const rank = (id === 16 ? 10 : 0) + (platform === 3 ? 2 : 1) + (language === 0x409 ? 2 : 0);
    if (rank <= score) continue;
    const bytes = new Uint8Array(name.buffer, name.byteOffset + start + offset, length);
    const text = clean(new TextDecoder(platform === 1 ? 'macintosh' : 'utf-16be').decode(bytes));
    if (text) [best, score] = [text, rank];
  }
  return best;
}

/** What a font file says about itself. WOFF2 files are packed, so their name has to do. */
export async function readFont(data: ArrayBuffer, fileName: string): Promise<FontDetails> {
  const guess = fromName(fileName);
  try {
    const file = new DataView(data);
    if (file.getUint32(0) === 0x774f4632) return guess;
    const [name, os2, variations] = await Promise.all(['name', 'OS/2', 'fvar'].map((t) => table(file, t)));
    let { weight, italic } = guess;
    if (os2) {
      const value = os2.getUint16(4);
      // Some old fonts count from 1 to 9.
      weight = String(Math.max(1, Math.min(1000, value < 10 ? value * 100 : value)));
      italic = (os2.getUint16(62) & 1) === 1;
    }
    if (variations) {
      const first = variations.getUint16(4);
      for (let i = 0; i < variations.getUint16(8); i++) {
        const at = first + i * variations.getUint16(10);
        if (variations.getUint32(at) !== 0x77676874) continue; // wght
        weight = `${Math.round(variations.getInt32(at + 4) / 65536)} ${Math.round(variations.getInt32(at + 12) / 65536)}`;
      }
    }
    return { family: (name && familyName(name)) || guess.family, weight, italic };
  } catch {
    return guess;
  }
}

const faces = new Map<string, FontFace>();
/** Pages and workers keep their fonts in different places. */
const fontSet = () => (typeof document === 'undefined' ? (self as unknown as { fonts: FontFaceSet }).fonts : document.fonts);

export function dropFont(id: string) {
  const face = faces.get(id);
  if (face) fontSet().delete(face);
  faces.delete(id);
}

/** Makes a font available to titles. Rejects if the browser cannot read it. */
export async function useFont(font: OwnFont) {
  const face = new FontFace(font.family, await font.data.arrayBuffer(), {
    weight: font.weight,
    style: font.italic ? 'italic' : 'normal',
  });
  await face.load();
  dropFont(font.id);
  fontSet().add(face);
  faces.set(font.id, face);
}

export const fontCss = (family: string) => `"${family}"`;

/** The choice of weights in the Inspector. */
const WEIGHTS = [300, 400, 600, 700, 900];

/** The weight closest to `wanted` that a family has, so that it is not thickened artificially. */
export function closestWeight(fonts: readonly FontDetails[], family: string, wanted: number): number {
  const ranges = fonts.filter((f) => f.family === family).map((f) => f.weight.split(' ').map(Number));
  if (!ranges.length) return wanted;
  const near = ranges.map(([low, high = low]) => Math.max(low, Math.min(high, wanted)));
  const best = near.reduce((a, b) => (Math.abs(b - wanted) < Math.abs(a - wanted) ? b : a));
  return WEIGHTS.reduce((a, b) => (Math.abs(b - best) < Math.abs(a - best) ? b : a));
}
