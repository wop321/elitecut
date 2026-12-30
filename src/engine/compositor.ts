import { isNeutral, sampleCurve } from '../model/look';
import { BLEND_MODES, type Effect, type Grade, type Mask, type Us, type Wheel } from '../model/types';
import type { Frame } from './frames';
import { WebGl, type Gpu, type Source, type Texture, type Values } from './gpu';
import { MASK_SIZE, maskAt, maskCells, masks, type MaskTrack } from './masks';
import type { Layer } from './renderGraph';
import { finishPasses, pictureText, type FinishPass } from './text';

interface CachedTexture {
  texture: Texture;
  key: string;
  lastUsed: number;
}

export interface DrawItem {
  layer: Layer;
  /** Not needed for text layers. */
  frame?: Frame | null;
  /** Source time for the mask, when it is not the frame's. */
  maskTime?: Us;
}

export interface Bounds {
  /** Fractions of the canvas. */
  width: number;
  height: number;
  /** Degrees, counterclockwise. */
  rotation: number;
}

/** Size of a layer on the canvas, in canvas pixels. */
export function fittedSize(w: number, h: number, canvasW: number, canvasH: number, scale: number) {
  const fit = Math.min(canvasW / w, canvasH / h) * scale;
  return { width: w * fit, height: h * fit };
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

const MODE = { copy: 0, crop: 1, blur: 2, bright: 3, glow: 4, sharpen: 5, pixelate: 6, split: 7, grain: 8, vignette: 9, mirror: 10, key: 11, scribble: 12, distress: 13, dust: 14, bevel: 15, sweep: 16, halo: 17 };

function gradeValues(g: Grade): Values {
  const wheel = ([r, g, b, m]: Wheel, base: number) => [r, g, b].map((c) => base + c + m);
  return {
    uLift: wheel(g.lift, 0),
    uGamma: wheel(g.gamma, 1).map((v) => Math.max(0.1, v)),
    uGain: wheel(g.gain, 1),
    uOffset: wheel(g.offset, 0),
    uContrast: [g.contrast, g.pivot],
    uSaturation: g.saturation,
    uHue: (g.hue * Math.PI) / 180,
    uBalance: [g.temperature, g.tint],
  };
}

/**
 * Works out how to draw layers. Plain layers take one pass. Layers with effects
 * or a grade are processed in textures at their on-canvas size first.
 */
export class Compositor {
  private targets: Texture[] = [];
  /** Smaller ones, for wide blurs. */
  private lows: Texture[] = [];
  /** The whole canvas so far, while layers mix with what is below them. */
  private stages: Texture[] = [];
  private textures = new Map<string, CachedTexture>();
  private tick = 0;
  /** Shows clips without effects and grades. */
  bypass = false;
  /** On-canvas size and turn of each clip in the last draw, for hit testing. */
  readonly bounds = new Map<string, Bounds>();

  constructor(private gpu: Gpu) {}

  /** Forgets everything on the GPU, after it was lost. */
  reset() {
    this.textures.clear();
    this.targets = [];
    this.stages = [];
    this.lows = [];
  }

  /** Finds a cached texture, uploading only when its content changed. */
  private cached(id: string, key: string, source: () => Source): Texture {
    let entry = this.textures.get(id);
    if (!entry || entry.key !== key) {
      entry = { texture: this.gpu.texture(source(), entry?.texture), key, lastUsed: 0 };
      this.textures.set(id, entry);
    }
    entry.lastUsed = this.tick;
    return entry.texture;
  }

  // --- Effects and grading ---

  private target(index: number, width: number, height: number): Texture {
    const t = this.targets[index];
    if (t?.width === width && t.height === height) return t;
    return (this.targets[index] = this.gpu.target(width, height, t));
  }

  /** What the mask shader needs for a moment in the clip. */
  private maskValues(clipId: string, mask: Mask, track: MaskTrack, time: number, aspect: number) {
    const now = maskAt(track, time);
    const outline = (index: number) =>
      // Alternating slots let an outline stay on the GPU while it is in use.
      this.cached(`${clipId}|mask${index % 2}`, `${mask.id}|${index}`, () => ({
        cells: maskCells(track, index),
        width: MASK_SIZE,
        height: MASK_SIZE,
      }));
    const feather = (mask.soft / 100) ** 1.5 * 0.15;
    const values: Values = {
      uBoxA: now.boxA,
      uBoxB: now.boxB,
      uBox: now.box,
      uMix: now.mix,
      uCutout: mask.use === 'cutout' ? 1 : 0,
      uInvert: mask.invert ? 1 : 0,
      uGrow: mask.grow / 12,
      uFeather: [feather / aspect, feather],
    };
    return { values, textures: [outline(now.a), outline(now.b)] };
  }

  /** Runs a clip's mask, effects and grade. The result is upright. */
  private process(
    input: Texture,
    turns: number,
    size: { width: number; height: number },
    effects: Effect[],
    grade: Grade | undefined,
    time: number,
    mask?: { cutout: boolean; values: Values; textures: Texture[] },
    finish: FinishPass[] = [],
  ): Texture {
    const width = Math.max(1, Math.min(4096, Math.round(size.width)));
    const height = Math.max(1, Math.min(4096, Math.round(size.height)));

    let current = input;
    let currentTurns = turns;
    /** The clip before its effects, kept when a mask limits them. */
    let before: Texture | undefined;
    // A texture being read can never be the one written, nor the glow's original.
    const render = (shader: 'effect' | 'grade' | 'mask', values: Values, others: (Texture | null)[] = [], keep?: Texture) => {
      const free = [0, 1, 2, 3].find((i) => {
        const used = this.targets[i];
        return !used || (used !== current && used !== keep && used !== before);
      })!;
      const out = this.target(free, width, height);
      this.gpu.pass(shader, { uTurns: currentTurns, ...values }, [current, ...others], out);
      current = out;
      currentTurns = 0;
    };

    const maskPass = () => render('mask', mask!.values, [before ?? null, ...mask!.textures]);
    if (mask?.cutout) maskPass();

    const four = (v: number[]) => [0, 1, 2, 3].map((i) => v[i] ?? 0);
    /** `original` is kept, and can be read by the pass. */
    const pass = (mode: number, a: number[] = [], b: number[] = [], original?: Texture, c: number[] = []) =>
      render('effect', { uMode: mode, uA: four(a), uB: four(b), uC: four(c), uSize: [width, height], uTime: time }, [original ?? null], original);
    // Effects sample around each pixel, so begin from an upright copy.
    if (effects.length || (mask && !mask.cutout)) pass(MODE.copy);
    for (const { mode, a, b, c, blur: px } of finish) {
      const original = current;
      if (px) {
        // Too soft for its smaller size to be seen.
        const halvings = Math.max(0, Math.min(3, Math.floor(Math.log2(px / 10))));
        const less = 2 ** halvings;
        const steps = [
          // Halved step by step, so that no pixel is skipped.
          ...Array.from({ length: halvings }, (_, k) => ({ uMode: MODE.copy, uA: four([]), by: 2 ** (k + 1) })),
          { uMode: MODE.blur, uA: [1, 0, px / less, 0], by: less },
          { uMode: MODE.blur, uA: [0, 1, px / less, 0], by: less },
        ];
        for (const [i, { uMode, uA, by }] of steps.entries()) {
          const [w, h] = [Math.max(1, Math.ceil(width / by)), Math.max(1, Math.ceil(height / by))];
          const known = this.lows[i];
          const out = known?.width === w && known.height === h ? known : (this.lows[i] = this.gpu.target(w, h, known));
          const values = { uTurns: currentTurns, uMode, uA, uB: four([]), uC: four([]), uSize: [w, h], uTime: time };
          this.gpu.pass('effect', values, [current, null], out);
          current = out;
          currentTurns = 0;
        }
      }
      pass(MODE[mode], a, b, px ? original : undefined, c);
    }
    if (mask && !mask.cutout) before = current;

    for (const { type, params: p, color } of effects) {
      const n = (key: string) => (p[key] ?? 0) / 100;
      const blur = (radius: number, keep?: Texture) => {
        const px = radius ** 1.5 * height * 0.15;
        pass(MODE.blur, [1, 0, px], [], keep);
        pass(MODE.blur, [0, 1, px], [], keep);
      };
      switch (type) {
        case 'crop':
          pass(MODE.crop, [n('left'), n('right'), n('top'), n('bottom')], [n('soft') * 0.3]);
          break;
        case 'blur':
          blur(n('radius'));
          break;
        case 'glow': {
          const original = current;
          pass(MODE.bright, [n('threshold')], [], original);
          blur(n('radius'), original);
          pass(MODE.glow, [n('amount') * 1.5], [], original);
          break;
        }
        case 'sharpen':
          pass(MODE.sharpen, [n('amount') * 1.5]);
          break;
        case 'pixelate':
          pass(MODE.pixelate, [Math.max(1, n('size') * height * 0.1)]);
          break;
        case 'split': {
          const angle = ((p.angle ?? 0) * Math.PI) / 180;
          const d = n('amount') * height * 0.05;
          pass(MODE.split, [Math.cos(angle) * d, Math.sin(angle) * d]);
          break;
        }
        case 'grain':
          pass(MODE.grain, [n('amount') * 0.6, Math.max(1, n('size') * height * 0.01)]);
          break;
        case 'vignette':
          pass(MODE.vignette, [n('amount'), n('size') * 0.9, 0.05 + n('soft') * 0.8]);
          break;
        case 'mirror':
          pass(MODE.mirror, [p.flip ?? 0, p.flop ?? 0]);
          break;
        case 'key':
          pass(MODE.key, [...rgb(color ?? '#00c800'), n('range') * 0.6], [0.005 + n('soft') * 0.4, n('spill')]);
          break;
      }
    }

    if (grade) render('grade', gradeValues(grade), [this.curves(grade)]);
    if (before) maskPass();
    return current;
  }

  private curves({ curves }: Grade): Texture {
    return this.cached('curves', JSON.stringify(curves), () => {
      const y = sampleCurve(curves.y);
      const channels = [curves.r, curves.g, curves.b].map((c) => sampleCurve(c));
      const curve = new Float32Array(256 * 4);
      for (let i = 0; i < 256; i++) {
        const v = Math.round(y[i] * 255);
        channels.forEach((c, k) => (curve[i * 4 + k] = c[v]));
        curve[i * 4 + 3] = 1;
      }
      return { curve, width: 256, height: 1 };
    });
  }

  // --- Drawing ---

  draw(items: DrawItem[]) {
    const { gpu } = this;
    if (!gpu.begin()) return;
    const { width: W, height: H } = gpu;
    this.tick++;
    this.bounds.clear();
    const staged = items.some(({ layer }) => (layer.clip.blend ?? 'normal') !== 'normal');
    let below: Texture | null = null;

    for (const { layer, frame, maskTime } of items) {
      const { clip } = layer;
      const { x, y, scale, scaleY = scale, rotation = 0 } = layer.transform;
      let size: { width: number; height: number };
      let texture: Texture;
      let turns = 0;
      let box: { width: number; height: number } | undefined;
      let finish: FinishPass[] = [];
      if (clip.text) {
        const text = clip.text;
        if (!text.content.trim()) continue;
        // Letters are drawn at the larger zoom, then squeezed the other way.
        const sharp = Math.max(scale, scaleY);
        const far = [W * (0.5 + Math.abs(x)), H * (0.5 + Math.abs(y))];
        const reach: [number, number] = rotation % 180 ? [Math.hypot(...far), Math.hypot(...far)] : [far[0], far[1]];
        reach[0] *= sharp / scale;
        reach[1] *= sharp / scaleY;
        const picture = pictureText(text, H, sharp, layer.moment, reach);
        texture = this.cached(clip.id, picture.key, picture.draw);
        const [sx, sy] = [scale / sharp, scaleY / sharp];
        size = { width: texture.width * sx, height: texture.height * sy };
        box = { width: picture.width * sx, height: picture.height * sy };
        finish = finishPasses(text, picture, layer.moment?.time ?? 0, layer.moment?.fps);
      } else if (frame) {
        texture = this.cached(clip.id, frame.key + (frame.bitmap ? 'b' : 'v'), () => frame);
        size = fittedSize(frame.width, frame.height, W, H, scale);
        size.height *= scaleY / scale;
        turns = (frame.rotation / 90) % 4;
      } else continue;
      box ??= size;
      this.bounds.set(clip.id, { width: box.width / W, height: box.height / H, rotation });

      const effects = this.bypass ? [] : (clip.effects?.filter((e) => e.enabled) ?? []);
      const grade = this.bypass || isNeutral(clip.grade) ? undefined : clip.grade;
      const { mask } = clip;
      const track = mask && !this.bypass ? masks.get(mask.id) : undefined;
      const cutout = mask?.use === 'cutout';
      const useMask = mask && track?.times.length ? track : undefined;
      if (effects.length || grade || finish.length || (useMask && cutout)) {
        const prepared = useMask && {
          cutout,
          ...this.maskValues(clip.id, mask!, useMask, maskTime ?? frame?.time ?? layer.sourceTime, size.width / size.height),
        };
        texture = this.process(texture, turns, size, effects, grade, layer.sourceTime / 1e6, prepared, finish);
        turns = 0;
      }
      const angle = (rotation * Math.PI) / 180;
      const place = {
        uCenter: [x * 2, -y * 2],
        uHalf: [(size.width / W) * (clip.flipX ? -1 : 1), (size.height / H) * (clip.flipY ? -1 : 1)],
        uSpin: [Math.cos(angle), Math.sin(angle), W / H, rotation % 90 ? 1 : 0],
      };
      const { opacity, brightness, wipe } = layer;
      if (staged) {
        const index = below === this.stages[0] ? 1 : 0;
        const known: Texture | undefined = this.stages[index];
        const out: Texture = known?.width === W && known.height === H ? known : (this.stages[index] = gpu.target(W, H, known));
        const uMode = BLEND_MODES.findIndex(([mode]) => mode === (clip.blend ?? 'normal'));
        gpu.pass('blend', { ...place, uShow: [opacity, brightness, wipe, turns], uMode }, [texture, below], out);
        below = out;
      } else {
        gpu.pass('draw', { ...place, uTurns: turns, uOpacity: opacity, uBrightness: brightness, uWipe: wipe }, [texture], null);
      }
    }
    if (below) {
      const whole = { uTurns: 0, uCenter: [0, 0], uHalf: [1, 1], uSpin: [1, 0, 1, 0], uOpacity: 1, uBrightness: 1, uWipe: 1 };
      gpu.pass('draw', whole, [below], null);
    }

    for (const [id, t] of this.textures) {
      if (this.tick - t.lastUsed > 120) {
        gpu.free(t.texture);
        this.textures.delete(id);
      }
    }
  }
}

/** A compositor that shows its result on a canvas in the page. */
export class CanvasCompositor extends Compositor {
  private gl: WebGl;

  constructor(readonly canvas: HTMLCanvasElement | OffscreenCanvas, onRestored?: () => void) {
    const gl = new WebGl(canvas, () => {
      this.reset();
      onRestored?.();
    });
    super(gl);
    this.gl = gl;
  }

  resize(width: number, height: number) {
    this.gl.resize(width, height);
  }
}
