/** Draws a layer onto the canvas, or a processing pass onto a texture. */
export const VERTEX = `#version 300 es
uniform vec2 uCenter;   // clip space
uniform vec2 uHalf;     // clip space
uniform int uTurns;     // clockwise quarter turns
uniform bool uOffscreen;
out vec2 vUv;
out float vCanvasX;
void main() {
  vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1); // 0..1, y down
  if (uTurns == 0) vUv = q;
  else if (uTurns == 1) vUv = vec2(q.y, 1.0 - q.x);
  else if (uTurns == 2) vUv = 1.0 - q;
  else vUv = vec2(1.0 - q.y, q.x);
  // Textures keep their top row first, so offscreen passes are not flipped.
  vec2 p = uOffscreen ? q * 2.0 - 1.0 : uCenter + (q * 2.0 - 1.0) * vec2(uHalf.x, -uHalf.y);
  vCanvasX = p.x * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}`;

export const DRAW = `#version 300 es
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

export const GRADE = `#version 300 es
precision highp float;
uniform sampler2D uTexture;
uniform sampler2D uCurves;
uniform vec3 uLift, uGamma, uGain, uOffset;
uniform vec2 uContrast;     // amount, pivot
uniform float uSaturation;
uniform float uHue;         // radians
uniform vec2 uBalance;      // temperature, tint
in vec2 vUv;
out vec4 color;
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
void main() {
  vec4 t = texture(uTexture, vUv);
  vec3 c = t.a > 0.0 ? t.rgb / t.a : vec3(0.0);
  c *= vec3(1.0 + 0.3 * uBalance.x + 0.12 * uBalance.y,
            1.0 - 0.2 * uBalance.y,
            1.0 - 0.3 * uBalance.x + 0.12 * uBalance.y);
  c += uOffset;
  c = pow(max(vec3(0.0), (c + uLift * (1.0 - c)) * uGain), 1.0 / uGamma);
  c = (c - uContrast.y) * uContrast.x + uContrast.y;
  c = mix(vec3(dot(c, LUMA)), c, uSaturation);
  if (uHue != 0.0) { // turn around the grey axis
    vec3 k = vec3(0.57735);
    float s = sin(uHue), o = cos(uHue);
    c = c * o + cross(k, c) * s + k * dot(k, c) * (1.0 - o);
  }
  c = clamp(c, 0.0, 1.0) * (255.0 / 256.0) + 0.5 / 256.0;
  c = vec3(texture(uCurves, vec2(c.r, 0.5)).r,
           texture(uCurves, vec2(c.g, 0.5)).g,
           texture(uCurves, vec2(c.b, 0.5)).b);
  color = vec4(c * t.a, t.a);
}`;

/** Cuts a layer out with its mask, or shows its effects only inside it. */
export const MASK = `#version 300 es
precision highp float;
uniform sampler2D uTexture;
uniform sampler2D uOriginal;
uniform sampler2D uMaskA, uMaskB;
uniform vec4 uBoxA, uBoxB, uBox; // left, top, right, bottom
uniform float uMix;
uniform bool uCutout;
uniform bool uInvert;
uniform float uGrow;
uniform vec2 uFeather;           // fraction of the picture
in vec2 vUv;
out vec4 color;

// How sure the tracker is: over 0 is inside.
float sure(vec2 uv) {
  vec2 q = (uv - uBox.xy) / max(uBox.zw - uBox.xy, 1e-4);
  float a = texture(uMaskA, mix(uBoxA.xy, uBoxA.zw, q)).r;
  float b = texture(uMaskB, mix(uBoxB.xy, uBoxB.zw, q)).r;
  return (mix(a, b, uMix) * 255.0 - 128.0) / 8.0 + uGrow;
}

void main() {
  float s = sure(vUv);
  float edge = max(0.5, fwidth(s) * 0.7);
  float m = smoothstep(-edge, edge, s);
  if (uFeather.y > 0.0) {
    // Points on a spiral cover the circle evenly.
    for (int i = 1; i < 24; i++) {
      float r = sqrt(float(i) / 24.0), t = float(i) * 2.39996;
      m += smoothstep(-edge, edge, sure(vUv + vec2(cos(t), sin(t)) * r * uFeather));
    }
    m /= 24.0;
  }
  if (uInvert) m = 1.0 - m;
  vec4 c = texture(uTexture, vUv);
  color = uCutout ? c * m : mix(texture(uOriginal, vUv), c, m);
}`;

/** Order matches the uMode numbers used by the compositor. */
export const EFFECT = `#version 300 es
precision highp float;
uniform sampler2D uTexture;
uniform sampler2D uOriginal;
uniform int uMode;
uniform vec4 uA;
uniform vec4 uB;
uniform vec2 uSize;   // pixels
uniform float uTime;  // seconds
in vec2 vUv;
out vec4 color;
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
vec4 blur(vec2 direction, float radius) {
  vec4 sum = vec4(0.0);
  float total = 0.0;
  for (int i = -16; i <= 16; i++) {
    float x = float(i) / 16.0;
    float w = exp(-4.5 * x * x);
    sum += texture(uTexture, vUv + direction * x * radius / uSize) * w;
    total += w;
  }
  return sum / total;
}
vec2 chroma(vec3 c) {
  return vec2(dot(c, vec3(-0.1146, -0.3854, 0.5)), dot(c, vec3(0.5, -0.4542, -0.0458)));
}

void main() {
  vec4 c = texture(uTexture, vUv);
  if (uMode == 0) { // copy
  } else if (uMode == 1) { // crop: left, right, top, bottom; softness
    float s = max(uB.x, 0.0005);
    vec4 edge = smoothstep(vec4(0.0), vec4(s), vec4(vUv.x, 1.0 - vUv.x, vUv.y, 1.0 - vUv.y) - uA + s * step(uA, vec4(0.0)));
    c *= edge.x * edge.y * edge.z * edge.w;
  } else if (uMode == 2) { // blur: direction, radius
    c = blur(uA.xy, uA.z);
  } else if (uMode == 3) { // bright areas only
    c.rgb *= smoothstep(uA.x, uA.x + 0.2, dot(c.rgb, LUMA));
  } else if (uMode == 4) { // add glow to the original
    vec4 o = texture(uOriginal, vUv);
    vec3 g = c.rgb * uA.x;
    c = vec4(1.0 - (1.0 - min(o.rgb, 1.0)) * (1.0 - min(g, 1.0)), o.a);
    c.rgb = min(c.rgb, vec3(c.a));
  } else if (uMode == 5) { // sharpen
    vec2 px = 1.0 / uSize;
    vec4 n = texture(uTexture, vUv + vec2(px.x, 0.0)) + texture(uTexture, vUv - vec2(px.x, 0.0))
           + texture(uTexture, vUv + vec2(0.0, px.y)) + texture(uTexture, vUv - vec2(0.0, px.y));
    c.rgb = clamp(c.rgb + (c.rgb * 4.0 - n.rgb) * uA.x, 0.0, c.a);
  } else if (uMode == 6) { // pixelate
    vec2 cell = vec2(uA.x) / uSize;
    c = texture(uTexture, min((floor(vUv / cell) + 0.5) * cell, 1.0));
  } else if (uMode == 7) { // RGB split
    vec2 d = uA.xy / uSize;
    vec4 r = texture(uTexture, vUv + d), b = texture(uTexture, vUv - d);
    c = vec4(r.r, c.g, b.b, max(c.a, max(r.a, b.a)));
  } else if (uMode == 8) { // grain
    float g = hash(floor(vUv * uSize / uA.y) + floor(uTime * 24.0) * 17.0) - 0.5;
    c.rgb = clamp(c.rgb + g * uA.x * c.a, 0.0, c.a);
  } else if (uMode == 9) { // vignette: amount, size, softness
    float d = length((vUv - 0.5) * vec2(1.0, 0.8)) * 1.45;
    c.rgb *= 1.0 - uA.x * smoothstep(uA.y, uA.y + uA.z, d);
  } else if (uMode == 10) { // mirror
    c = texture(uTexture, mix(vUv, 1.0 - vUv, uA.xy));
  } else if (uMode == 11) { // key: colour, range; softness, spill
    vec3 rgb = c.a > 0.0 ? c.rgb / c.a : vec3(0.0);
    vec2 key = chroma(uA.rgb);
    float keep = smoothstep(uA.w, uA.w + uB.x, distance(chroma(rgb), key));
    vec2 dir = normalize(key + 1e-5);
    float spill = max(0.0, dot(chroma(rgb), dir)) * uB.y;
    vec2 fix = -dir * spill; // back to RGB
    rgb += vec3(1.5748 * fix.y, -0.1873 * fix.x - 0.4681 * fix.y, 1.8556 * fix.x);
    c = vec4(clamp(rgb, 0.0, 1.0), 1.0) * c.a * keep;
  }
  color = c;
}`;
