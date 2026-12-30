import type { Frame } from './frames';
import type { Layer } from './renderGraph';
import { renderText } from './text';

const VERTEX = `#version 300 es
uniform vec2 uCenter;   // clip space
uniform vec2 uHalf;     // clip space
uniform int uTurns;     // clockwise quarter turns
out vec2 vUv;
out float vCanvasX;
void main() {
  vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1); // 0..1, y down
  if (uTurns == 0) vUv = q;
  else if (uTurns == 1) vUv = vec2(q.y, 1.0 - q.x);
  else if (uTurns == 2) vUv = 1.0 - q;
  else vUv = vec2(1.0 - q.y, q.x);
  vec2 p = uCenter + (q * 2.0 - 1.0) * vec2(uHalf.x, -uHalf.y);
  vCanvasX = p.x * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uTexture;
uniform float uOpacity;
uniform float uBrightness;
uniform float uWipe;
in vec2 vUv;
in float vCanvasX;
out vec4 color;
void main() {
  if (vCanvasX > uWipe) discard;
  vec4 c = texture(uTexture, vUv); // premultiplied
  color = vec4(c.rgb * uBrightness, c.a) * uOpacity;
}`;

const UNIFORMS = ['uCenter', 'uHalf', 'uTurns', 'uOpacity', 'uBrightness', 'uWipe'] as const;

interface CachedTexture {
  texture: WebGLTexture;
  key: string;
  width: number;
  height: number;
  lastUsed: number;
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

/** Draws layers with WebGL2. One draw call per layer, no intermediate buffers. */
export class Compositor {
  private gl!: WebGL2RenderingContext;
  private uniforms!: Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;
  private textures = new Map<string, CachedTexture>();
  private tick = 0;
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

    const program = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, VERTEX],
      [gl.FRAGMENT_SHADER, FRAGMENT],
    ] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
      throw new Error(`Shader failed to build: ${gl.getProgramInfoLog(program)}`);
    }
    gl.useProgram(program);
    gl.bindVertexArray(gl.createVertexArray());
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 1);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    this.uniforms = Object.fromEntries(
      UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)]),
    ) as typeof this.uniforms;
  }

  /** Binds the clip's texture, uploading only when its pixels changed. */
  private texture(id: string, key: string, make: () => TexImageSource, w = 0, h = 0) {
    const { gl } = this;
    let cached = this.textures.get(id);
    if (!cached) {
      cached = { texture: gl.createTexture(), key: '', width: 0, height: 0, lastUsed: 0 };
      this.textures.set(id, cached);
      gl.bindTexture(gl.TEXTURE_2D, cached.texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    } else {
      gl.bindTexture(gl.TEXTURE_2D, cached.texture);
    }
    if (cached.key !== key) {
      const source = make();
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      cached.key = key;
      cached.width = w || (source as OffscreenCanvas).width;
      cached.height = h || (source as OffscreenCanvas).height;
      if (source instanceof VideoFrame) source.close();
    }
    cached.lastUsed = this.tick;
    return cached;
  }

  resize(width: number, height: number) {
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
  }

  draw(items: DrawItem[]) {
    const { gl, uniforms: u } = this;
    if (gl.isContextLost()) return;
    const { width: W, height: H } = this.canvas;
    this.tick++;
    this.bounds.clear();
    gl.viewport(0, 0, W, H);
    gl.clear(gl.COLOR_BUFFER_BIT);

    for (const { layer, frame } of items) {
      const { clip } = layer;
      const { x, y, scale } = clip.transform;
      let size: { width: number; height: number };
      if (clip.text) {
        const text = clip.text;
        if (!text.content.trim()) continue;
        size = this.texture(clip.id, `${JSON.stringify(text)}|${H}|${scale}`, () =>
          renderText(text, H, scale),
        );
      } else if (frame) {
        this.texture(
          clip.id,
          frame.key + (frame.bitmap ? 'b' : 'v'),
          () => frame.bitmap ?? frame.sample!.toVideoFrame(),
          frame.width,
          frame.height,
        );
        size = fittedSize(frame.width, frame.height, W, H, scale);
      } else continue;

      this.bounds.set(clip.id, { width: size.width / W, height: size.height / H });
      gl.uniform2f(u.uCenter, x * 2, -y * 2);
      gl.uniform2f(u.uHalf, size.width / W, size.height / H);
      gl.uniform1i(u.uTurns, clip.text ? 0 : (frame!.rotation / 90) % 4);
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
