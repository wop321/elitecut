import type { Frame } from './frames';
import { BLEND, DRAW, EFFECT, GRADE, MASK, VERTEX } from './shaders';

export interface Texture {
  width: number;
  height: number;
}

export type Shader = 'draw' | 'effect' | 'grade' | 'mask' | 'blend';
export type Values = Record<string, number | number[]>;

/** Something to put in a texture: a picture, a mask, or a colour curve. */
export type Source =
  | OffscreenCanvas
  | Frame
  | { cells: Uint8Array<ArrayBuffer>; width: number; height: number }
  | { curve: Float32Array<ArrayBuffer>; width: number; height: number };

/** Textures each shader reads, in order. */
export const SAMPLERS: Record<Shader, string[]> = {
  draw: ['uTexture'],
  effect: ['uTexture', 'uOriginal'],
  grade: ['uTexture', 'uCurves'],
  mask: ['uTexture', 'uOriginal', 'uMaskA', 'uMaskB'],
  blend: ['uTexture', 'uBackdrop'],
};

/** What the compositor draws with: WebGL here, or the desktop app's exporter. */
export interface Gpu {
  /** Canvas size. */
  readonly width: number;
  readonly height: number;
  /** Clears the canvas. False when nothing can be drawn now. */
  begin(): boolean;
  /** Uploads a source, reusing `old` if possible. */
  texture(source: Source, old?: Texture): Texture;
  /** An empty texture to draw into, in place of `old`. */
  target(width: number, height: number, old?: Texture): Texture;
  /** Draws over the canvas, or replaces what is in `out`. */
  pass(shader: Shader, values: Values, textures: (Texture | null)[], out: Texture | null): void;
  free(texture: Texture): void;
}

interface GlTexture extends Texture {
  texture: WebGLTexture;
  buffer?: WebGLFramebuffer;
}

interface Program {
  program: WebGLProgram;
  at: Record<string, { place: WebGLUniformLocation; type: number }>;
}

export class WebGl implements Gpu {
  private gl!: WebGL2RenderingContext;
  private programs!: Record<Shader, Program>;

  constructor(
    readonly canvas: HTMLCanvasElement | OffscreenCanvas,
    onRestored?: () => void,
  ) {
    this.init();
    canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
    canvas.addEventListener('webglcontextrestored', () => {
      this.init();
      onRestored?.();
    });
  }

  get width() {
    return this.canvas.width;
  }
  get height() {
    return this.canvas.height;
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
    this.programs = { draw: this.build('draw', DRAW), effect: this.build('effect', EFFECT), grade: this.build('grade', GRADE), mask: this.build('mask', MASK), blend: this.build('blend', BLEND) };
    gl.bindVertexArray(gl.createVertexArray());
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 1);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  }

  private build(name: Shader, fragment: string): Program {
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
      const { name, type } = gl.getActiveUniform(program, i)!;
      at[name] = { place: gl.getUniformLocation(program, name)!, type };
    }
    gl.useProgram(program);
    SAMPLERS[name].forEach((sampler, unit) => at[sampler] && gl.uniform1i(at[sampler].place, unit));
    return { program, at };
  }

  resize(width: number, height: number) {
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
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

  texture(source: Source, old?: Texture): Texture {
    const { gl } = this;
    const texture = (old as GlTexture)?.texture ?? this.createTexture();
    const { width, height } = source;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    if ('cells' in source) {
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, width, height, 0, gl.RED, gl.UNSIGNED_BYTE, source.cells);
    } else if ('curve' in source) {
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.FLOAT, source.curve);
    } else {
      const video = 'key' in source && !source.bitmap ? source.sample!.toVideoFrame() : null;
      const picture = video ?? ('key' in source ? source.bitmap! : source);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture);
      video?.close();
    }
    return { texture, width, height } as GlTexture;
  }

  target(width: number, height: number, old?: Texture): Texture {
    const { gl } = this;
    const texture = (old as GlTexture)?.texture ?? this.createTexture();
    let buffer = (old as GlTexture)?.buffer;
    if (!buffer) {
      buffer = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    return { texture, buffer, width, height } as GlTexture;
  }

  begin() {
    const { gl } = this;
    if (gl.isContextLost()) return false;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.width, this.height);
    gl.clear(gl.COLOR_BUFFER_BIT);
    return true;
  }

  pass(shader: Shader, values: Values, textures: (Texture | null)[], out: Texture | null) {
    const { gl } = this;
    const { program, at } = this.programs[shader];
    gl.useProgram(program);
    // A texture left bound from an earlier pass would clash if it is now written to.
    for (let unit = 0; unit < 4; unit++) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, (textures[unit] as GlTexture | null | undefined)?.texture ?? null);
    }
    for (const [name, value] of Object.entries({ ...values, uOffscreen: out ? 1 : 0 })) {
      const uniform = at[name];
      if (!uniform) continue;
      const v = typeof value === 'number' ? [value] : value;
      switch (uniform.type) {
        case gl.INT:
        case gl.BOOL:
          gl.uniform1iv(uniform.place, v);
          break;
        case gl.FLOAT:
          gl.uniform1fv(uniform.place, v);
          break;
        case gl.FLOAT_VEC2:
          gl.uniform2fv(uniform.place, v);
          break;
        case gl.FLOAT_VEC3:
          gl.uniform3fv(uniform.place, v);
          break;
        default:
          gl.uniform4fv(uniform.place, v);
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, (out as GlTexture | null)?.buffer ?? null);
    gl.viewport(0, 0, out?.width ?? this.width, out?.height ?? this.height);
    if (out) gl.disable(gl.BLEND);
    else gl.enable(gl.BLEND);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  free(texture: Texture) {
    this.gl.deleteTexture((texture as GlTexture).texture);
  }
}
