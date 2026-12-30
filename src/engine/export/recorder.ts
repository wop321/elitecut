import type { Us } from '../../model/types';
import type { Gpu, Shader, Source, Texture, Values } from '../gpu';

/** Opens a clip's video in the desktop app's exporter. */
export interface OpenStream {
  id: number;
  media: string;
  mime: string;
  /** Source time to start at. */
  from: Us;
  /** Time of the first picture in the file. */
  first: Us;
  width: number;
  height: number;
  matrix: 'bt709' | 'bt601';
  fullRange: boolean;
}

/** One frame of the timeline as drawing steps. The other side is src-tauri/src/export.rs. */
export interface FrameSteps {
  close: number[];
  open: OpenStream[];
  /** Which picture each stream shows. */
  video: [stream: number, time: Us][];
  targets: [id: number, width: number, height: number][];
  /** `out` is 0 for the canvas. Textures are 0 where there is none. */
  passes: [shader: number, out: number, textures: number[], values: number[][]][];
  /** Textures that are not needed after this frame. */
  drop: number[];
}

/** Order of the shaders and their values in src-tauri/src/shaders.hlsl. */
const SHADERS: Shader[] = ['draw', 'effect', 'grade', 'mask', 'blend'];
const LAYOUT: Record<Shader, string[]> = {
  draw: ['uCenter', 'uHalf', 'uOpacity', 'uBrightness', 'uWipe', 'uSpin'],
  effect: ['uMode', 'uA', 'uB', 'uSize', 'uTime', 'uC'],
  grade: ['uLift', 'uGamma', 'uGain', 'uOffset', 'uContrast', 'uSaturation', 'uHue', 'uBalance'],
  mask: ['uBoxA', 'uBoxB', 'uBox', 'uMix', 'uCutout', 'uInvert', 'uGrow', 'uFeather'],
  blend: ['uCenter', 'uHalf', 'uSpin', 'uShow', 'uMode'],
};

export type TextureKind = 'picture' | 'runs' | 'cells' | 'curve';
export type Upload = (id: number, kind: TextureKind, width: number, height: number, data: Uint8Array<ArrayBuffer>) => void;

interface Recorded extends Texture {
  id: number;
  stream: boolean;
}

/** Marks a run of one color. Other runs list their pixels. */
const SAME = 0x80000000;

/**
 * Shortens a picture that is mostly even, such as text, to runs: a length, then
 * one pixel for all of it or each pixel. Null when that would hardly be shorter.
 */
export function toRuns(pixels: Uint32Array): Uint32Array<ArrayBuffer> | null {
  const { length } = pixels;
  const out = new Uint32Array(length >> 1);
  let n = 0;
  let at = 0;
  let loose = 0; // Start of the pixels that are not in a run of one color.
  const list = () => {
    if (at === loose) return true;
    if (n + 1 + at - loose > out.length) return false;
    out[n++] = at - loose;
    out.set(pixels.subarray(loose, at), n);
    n += at - loose;
    return true;
  };
  while (at < length) {
    const pixel = pixels[at];
    let end = at + 1;
    while (end < length && pixels[end] === pixel) end++;
    if (end - at < 4) {
      at = end;
      continue;
    }
    if (!list() || n + 2 > out.length) return null;
    out[n++] = (SAME | (end - at)) >>> 0;
    out[n++] = pixel;
    at = loose = end;
  }
  return list() ? out.slice(0, n) : null;
}

const emptyFrame = (): FrameSteps => ({ close: [], open: [], video: [], targets: [], passes: [], drop: [] });
const bytes = (d: ArrayBufferView<ArrayBuffer>) => new Uint8Array(d.buffer, d.byteOffset, d.byteLength);

/** Writes down what the compositor draws, instead of drawing it. */
export class Recorder implements Gpu {
  private frame = emptyFrame();
  private ids = 0;

  constructor(
    readonly width: number,
    readonly height: number,
    private upload: Upload,
  ) {}

  newId = () => ++this.ids;

  /** Steps since the last call. */
  take(): FrameSteps {
    const { frame } = this;
    this.frame = emptyFrame();
    return frame;
  }

  begin = () => true;

  texture(source: Source, old?: Texture): Texture {
    if (old) this.free(old);
    const { width, height } = source;
    if ('key' in source && source.stream !== undefined) {
      this.frame.video.push([source.stream, Math.round(source.time!)]);
      return { id: source.stream, stream: true, width, height } as Recorded;
    }
    const id = this.newId();
    if ('cells' in source) this.upload(id, 'cells', width, height, source.cells.slice());
    else if ('curve' in source) this.upload(id, 'curve', width, height, bytes(new Float16Array(source.curve)));
    else {
      let canvas = source as OffscreenCanvas;
      if ('key' in source) {
        canvas = new OffscreenCanvas(width, height);
        canvas.getContext('2d')!.drawImage(source.bitmap!, 0, 0);
      }
      const { data } = canvas.getContext('2d')!.getImageData(0, 0, width, height);
      const runs = 'key' in source ? null : toRuns(new Uint32Array(data.buffer));
      if (runs) this.upload(id, 'runs', width, height, bytes(runs));
      else this.upload(id, 'picture', width, height, bytes(data));
    }
    return { id, stream: false, width, height } as Recorded;
  }

  target(width: number, height: number, old?: Texture): Texture {
    if (old) this.free(old);
    const id = this.newId();
    this.frame.targets.push([id, width, height]);
    return { id, stream: false, width, height } as Recorded;
  }

  pass(shader: Shader, values: Values, textures: (Texture | null)[], out: Texture | null) {
    const list = LAYOUT[shader].map((name) => {
      const v = values[name] ?? 0;
      return typeof v === 'number' ? [v] : v;
    });
    list.unshift([out ? 1 : 0, (values.uTurns as number) ?? 0]);
    this.frame.passes.push([
      SHADERS.indexOf(shader),
      (out as Recorded | null)?.id ?? 0,
      textures.map((t) => (t as Recorded | null)?.id ?? 0),
      list,
    ]);
  }

  free(texture: Texture) {
    const { id, stream } = texture as Recorded;
    if (!stream) this.frame.drop.push(id);
  }
}
