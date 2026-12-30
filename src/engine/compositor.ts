import { isNeutral, sampleCurve } from '../model/look';
import type { Effect, Grade, Mask, Wheel } from '../model/types';
import type { Frame } from './frames';
import { MASK_SIZE, maskAt, maskCells, masks, type MaskTrack } from './masks';
import type { Layer } from './renderGraph';
import { DRAW, EFFECT, GRADE, MASK, VERTEX } from './shaders';
import { renderText } from './text';

interface CachedTexture {
  texture: WebGLTexture;
  key: string;
  width: number;
  height: number;
  lastUsed: number;
}

interface Program {
  program: WebGLProgram;
  at: Record<string, WebGLUniformLocation>;
}

interface Target {
  texture: WebGLTexture;
  buffer: WebGLFramebuffer;
  width: number;
  height: number;
}

export interface DrawItem {
  layer: Layer;
  /** Not needed for text layers. */
  frame?: Frame | null;
}

/** Size of a layer on the canvas, in canvas pixels. */
export function fittedSize(w: number, h: number, canvasW: number, canvasH: number, scale: number) {
  const fit = Math.min(canvasW / w, canvasH / h) * scale;
  return { width: w * fit, height: h * fit };
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

const MODE = { copy: 0, crop: 1, blur: 2, bright: 3, glow: 4, sharpen: 5, pixelate: 6, split: 7, grain: 8, vignette: 9, mirror: 10, key: 11 };

/**
 * Draws layers with WebGL2. Plain layers take one draw call. Layers with effects
 * or a grade are processed in textures at their on-canvas size first.
 */
export class Compositor {
  private gl!: WebGL2RenderingContext;
  private drawing!: Program;
  private grading!: Program;
  private effect!: Program;
  private masking!: Program;
  private targets: Target[] = [];
  private textures = new Map<string, CachedTexture>();
  private tick = 0;
  /** Shows clips without effects and grades. */
  bypass = false;
  /** On-canvas size of each clip in the last draw, for hit testing. */
  readonly bounds = new Map<string, { width: number; height: number }>();

  constructor(
    readonly canvas: HTMLCanvasElement | OffscreenCanvas,
    onRestored?: () => void,
  ) {
    this.init();
    canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
    canvas.addEventListener('webglcontextrestored', () => {
      this.textures.clear();
      this.targets = [];
      this.init();
      onRestored?.();
    });
  }

  private init() {
    const gl = this.canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      powerPreference: 'high-performance',
    }) as WebGL2RenderingContext | null;
    if (!gl) throw new Error('WebGL2 is not available in this browser');
    this.gl = gl;
    this.drawing = this.build(DRAW);
    this.grading = this.build(GRADE);
    this.effect = this.build(EFFECT);
    this.masking = this.build(MASK);
    gl.bindVertexArray(gl.createVertexArray());
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 1);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  }

  private build(fragment: string): Program {
    const { gl } = this;
    const program = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, VERTEX],
      [gl.FRAGMENT_SHADER, fragment],
    ] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
        throw new Error(`Shader failed to build: ${gl.getShaderInfoLog(shader)}`);
      }
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
      throw new Error(`Shader failed to link: ${gl.getProgramInfoLog(program)}`);
    }
    const at: Program['at'] = {};
    const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) ?? 0;
    for (let i = 0; i < count; i++) {
      const { name } = gl.getActiveUniform(program, i)!;
      at[name] = gl.getUniformLocation(program, name)!;
    }
    return { program, at };
  }

  private createTexture(): WebGLTexture {
    const { gl } = this;
    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    return texture;
  }

  /** Finds a cached texture, calling `upload` only when its content changed. */
  private cached(id: string, key: string, upload: () => { width: number; height: number }) {
    const { gl } = this;
    let entry = this.textures.get(id);
    if (!entry) {
      entry = { texture: this.createTexture(), key: '', width: 0, height: 0, lastUsed: 0 };
      this.textures.set(id, entry);
    }
    if (entry.key !== key) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, entry.texture);
      const { width, height } = upload();
      Object.assign(entry, { key, width, height });
    }
    entry.lastUsed = this.tick;
    return entry;
  }

  private upload(source: TexImageSource) {
    const { gl } = this;
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  }

  resize(width: number, height: number) {
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
  }

  // --- Effects and grading ---

  private target(index: number, width: number, height: number): Target {
    const { gl } = this;
    let t = this.targets[index];
    if (!t) {
      t = { texture: this.createTexture(), buffer: gl.createFramebuffer(), width: 0, height: 0 };
      this.targets[index] = t;
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.buffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.texture, 0);
    }
    if (t.width !== width || t.height !== height) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, t.texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      Object.assign(t, { width, height });
    }
    return t;
  }

  /** Prepares the mask for a moment in the clip. Its two outlines go to texture units 2 and 3. */
  private useMask(clipId: string, mask: Mask, track: MaskTrack, time: number, aspect: number) {
    const { gl } = this;
    const { program, at } = this.masking;
    const now = maskAt(track, time);
    const outline = (index: number) =>
      // Alternating slots let an outline stay on the GPU while it is in use.
      this.cached(`${clipId}|mask${index % 2}`, `${mask.id}|${index}`, () => {
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, MASK_SIZE, MASK_SIZE, 0, gl.RED, gl.UNSIGNED_BYTE, maskCells(track, index));
        return { width: MASK_SIZE, height: MASK_SIZE };
      }).texture;
    const [a, b] = [outline(now.a), outline(now.b)];
    gl.useProgram(program);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, a);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, b);
    gl.uniform1i(at.uOffscreen, 1);
    gl.uniform1i(at.uOriginal, 1);
    gl.uniform1i(at.uMaskA, 2);
    gl.uniform1i(at.uMaskB, 3);
    gl.uniform4fv(at.uBoxA, now.boxA);
    gl.uniform4fv(at.uBoxB, now.boxB);
    gl.uniform4fv(at.uBox, now.box);
    gl.uniform1f(at.uMix, now.mix);
    gl.uniform1i(at.uCutout, mask.use === 'cutout' ? 1 : 0);
    gl.uniform1i(at.uInvert, mask.invert ? 1 : 0);
    gl.uniform1f(at.uGrow, mask.grow / 12);
    const feather = (mask.soft / 100) ** 1.5 * 0.15;
    gl.uniform2f(at.uFeather, feather / aspect, feather);
  }

  /** Runs a clip's mask, effects and grade. The result is upright. */
  private process(
    input: WebGLTexture,
    turns: number,
    size: { width: number; height: number },
    effects: Effect[],
    grade: Grade | undefined,
    time: number,
    useMask?: { cutout: boolean; prepare(): void },
  ): WebGLTexture {
    const { gl } = this;
    const width = Math.max(1, Math.min(4096, Math.round(size.width)));
    const height = Math.max(1, Math.min(4096, Math.round(size.height)));
    gl.disable(gl.BLEND);
    gl.viewport(0, 0, width, height);

    let current = input;
    let currentTurns = turns;
    /** The clip before its effects, kept when a mask limits them. */
    let before: WebGLTexture | undefined;
    // A texture being read can never be the one written, nor the glow's original.
    const render = (keep?: WebGLTexture) => {
      const free = [0, 1, 2, 3].find((i) => {
        const used = this.targets[i]?.texture;
        return !used || (used !== current && used !== keep && used !== before);
      })!;
      const out = this.target(free, width, height);
      gl.bindFramebuffer(gl.FRAMEBUFFER, out.buffer);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, current);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      current = out.texture;
      currentTurns = 0;
    };

    const maskPass = () => {
      useMask!.prepare();
      gl.uniform1i(this.masking.at.uTurns, currentTurns);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, before ?? null);
      render();
      // Leaving it bound would clash when it is next written to.
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, null);
    };
    if (useMask?.cutout) maskPass();

    const { at, program } = this.effect;
    const pass = (mode: number, a: number[] = [], b: number[] = [], keep?: WebGLTexture) => {
      gl.uniform1i(at.uTurns, currentTurns);
      gl.uniform1i(at.uMode, mode);
      gl.uniform4f(at.uA, a[0] ?? 0, a[1] ?? 0, a[2] ?? 0, a[3] ?? 0);
      gl.uniform4f(at.uB, b[0] ?? 0, b[1] ?? 0, b[2] ?? 0, b[3] ?? 0);
      render(keep);
    };
    gl.useProgram(program);
    gl.uniform1i(at.uOffscreen, 1);
    gl.uniform1i(at.uOriginal, 1);
    gl.uniform2f(at.uSize, width, height);
    gl.uniform1f(at.uTime, time);
    // Effects sample around each pixel, so begin from an upright copy.
    if (effects.length || (useMask && !useMask.cutout)) pass(MODE.copy);
    if (useMask && !useMask.cutout) before = current;

    for (const { type, params: p, color } of effects) {
      const n = (key: string) => (p[key] ?? 0) / 100;
      const blur = (radius: number, keep?: WebGLTexture) => {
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
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, original);
          pass(MODE.glow, [n('amount') * 1.5], [], original);
          // Leaving it bound would clash when it is next written to.
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, null);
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

    if (grade) {
      this.useGrade(grade);
      gl.uniform1i(this.grading.at.uTurns, currentTurns);
      render();
    }
    if (before) maskPass();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return current;
  }

  private useGrade(g: Grade) {
    const { gl } = this;
    const { program, at } = this.grading;
    const curves = this.cached('curves', JSON.stringify(g.curves), () => {
      const y = sampleCurve(g.curves.y);
      const channels = [g.curves.r, g.curves.g, g.curves.b].map((c) => sampleCurve(c));
      const data = new Float32Array(256 * 4);
      for (let i = 0; i < 256; i++) {
        const v = Math.round(y[i] * 255);
        channels.forEach((c, k) => (data[i * 4 + k] = c[v]));
        data[i * 4 + 3] = 1;
      }
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 256, 1, 0, gl.RGBA, gl.FLOAT, data);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      return { width: 256, height: 1 };
    });
    gl.useProgram(program);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, curves.texture);
    const wheel = (at: WebGLUniformLocation, [r, g, b, m]: Wheel, base: number) => {
      const v = [r, g, b].map((c) => base + c + m);
      gl.uniform3f(at, v[0], v[1], v[2]);
    };
    gl.uniform1i(at.uOffscreen, 1);
    gl.uniform1i(at.uCurves, 1);
    wheel(at.uLift, g.lift, 0);
    const gamma = [0, 1, 2].map((i) => Math.max(0.1, 1 + g.gamma[i] + g.gamma[3]));
    gl.uniform3f(at.uGamma, gamma[0], gamma[1], gamma[2]);
    wheel(at.uGain, g.gain, 1);
    wheel(at.uOffset, g.offset, 0);
    gl.uniform2f(at.uContrast, g.contrast, g.pivot);
    gl.uniform1f(at.uSaturation, g.saturation);
    gl.uniform1f(at.uHue, (g.hue * Math.PI) / 180);
    gl.uniform2f(at.uBalance, g.temperature, g.tint);
  }

  // --- Drawing ---

  draw(items: DrawItem[]) {
    const { gl } = this;
    if (gl.isContextLost()) return;
    const { width: W, height: H } = this.canvas;
    const u = this.drawing.at;
    this.tick++;
    this.bounds.clear();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    gl.clear(gl.COLOR_BUFFER_BIT);

    for (const { layer, frame } of items) {
      const { clip } = layer;
      const { x, y, scale } = layer.transform;
      let size: { width: number; height: number };
      let texture: WebGLTexture;
      let turns = 0;
      if (clip.text) {
        const text = clip.text;
        if (!text.content.trim()) continue;
        const entry = this.cached(clip.id, `${JSON.stringify(text)}|${H}|${scale}`, () => {
          const canvas = renderText(text, H, scale);
          this.upload(canvas);
          return canvas;
        });
        size = entry;
        texture = entry.texture;
      } else if (frame) {
        texture = this.cached(clip.id, frame.key + (frame.bitmap ? 'b' : 'v'), () => {
          if (frame.bitmap) this.upload(frame.bitmap);
          else {
            const video = frame.sample!.toVideoFrame();
            this.upload(video);
            video.close();
          }
          return frame;
        }).texture;
        size = fittedSize(frame.width, frame.height, W, H, scale);
        turns = (frame.rotation / 90) % 4;
      } else continue;
      this.bounds.set(clip.id, { width: size.width / W, height: size.height / H });

      const effects = this.bypass ? [] : (clip.effects?.filter((e) => e.enabled) ?? []);
      const grade = this.bypass || isNeutral(clip.grade) ? undefined : clip.grade;
      const { mask } = clip;
      const track = mask && !this.bypass ? masks.get(mask.id) : undefined;
      const cutout = mask?.use === 'cutout';
      const useMask = mask && track?.times.length ? {
        cutout,
        prepare: () => this.useMask(clip.id, mask, track, frame?.time ?? layer.sourceTime, size.width / size.height),
      } : undefined;
      if (effects.length || grade || (useMask && cutout)) {
        texture = this.process(texture, turns, size, effects, grade, layer.sourceTime / 1e6, useMask);
        turns = 0;
        gl.viewport(0, 0, W, H);
      }

      gl.useProgram(this.drawing.program);
      gl.enable(gl.BLEND);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniform1i(u.uOffscreen, 0);
      gl.uniform2f(u.uCenter, x * 2, -y * 2);
      gl.uniform2f(u.uHalf, size.width / W, size.height / H);
      gl.uniform1i(u.uTurns, turns);
      gl.uniform1f(u.uOpacity, layer.opacity);
      gl.uniform1f(u.uBrightness, layer.brightness);
      gl.uniform1f(u.uWipe, layer.wipe);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    for (const [id, t] of this.textures) {
      if (this.tick - t.lastUsed > 120) {
        gl.deleteTexture(t.texture);
        this.textures.delete(id);
      }
    }
  }
}
