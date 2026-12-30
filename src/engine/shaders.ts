/** Draws a layer onto the canvas, or a processing pass onto a texture. */
export const VERTEX = `#version 300 es
uniform vec2 uCenter;   // clip space
uniform vec2 uHalf;     // clip space
uniform int uTurns;     // clockwise quarter turns
uniform vec4 uSpin;     // cos, sin, width / height, whether it is turned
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
  vec2 p = q * 2.0 - 1.0;
  if (!uOffscreen) {
    p *= vec2(uHalf.x * uSpin.z, -uHalf.y);
    p = uCenter + vec2((uSpin.x * p.x - uSpin.y * p.y) / uSpin.z, uSpin.y * p.x + uSpin.x * p.y);
  }
  vCanvasX = p.x * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}`;

export const DRAW = `#version 300 es
precision highp float;
uniform sampler2D uTexture;
uniform float uOpacity;
uniform float uBrightness;
uniform float uWipe;
uniform vec4 uSpin;
in vec2 vUv;
in float vCanvasX;
out vec4 color;
void main() {
  if (vCanvasX > uWipe) discard;
  vec4 c = texture(uTexture, vUv); // premultiplied
  float cover = 1.0;
  if (uSpin.w > 0.0) { // smooth the slanted edges
    vec2 edge = min(vUv, 1.0 - vUv) / fwidth(vUv);
    cover = clamp(min(edge.x, edge.y) + 0.5, 0.0, 1.0);
  }
  color = vec4(c.rgb * uBrightness, c.a) * uOpacity * cover;
}`;

/** Mixes a layer with what is below it, over the whole canvas. */
export const BLEND = `#version 300 es
precision highp float;
uniform sampler2D uTexture;
uniform sampler2D uBackdrop;
uniform vec2 uCenter, uHalf;
uniform vec4 uSpin;
uniform vec4 uShow;     // opacity, brightness, wipe, quarter turns
uniform int uMode;
in vec2 vUv;
out vec4 color;
float lum(vec3 c) { return dot(c, vec3(0.3, 0.59, 0.11)); }
vec3 setLum(vec3 c, float l) {
  c += l - lum(c);
  float low = min(c.r, min(c.g, c.b)), high = max(c.r, max(c.g, c.b));
  if (low < 0.0) c = l + (c - l) * l / max(l - low, 1e-5);
  if (high > 1.0) c = l + (c - l) * (1.0 - l) / max(high - l, 1e-5);
  return c;
}
float sat(vec3 c) { return max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b)); }
vec3 setSat(vec3 c, float s) { return (c - min(c.r, min(c.g, c.b))) * s / max(sat(c), 1e-5); }
vec3 dodge(vec3 b, vec3 s) { return min(vec3(1.0), b / max(1.0 - s, 1e-4)); }
vec3 burn(vec3 b, vec3 s) { return 1.0 - min(vec3(1.0), (1.0 - b) / max(s, 1e-4)); }
vec3 hard(vec3 b, vec3 s) { return mix(2.0 * b * s, 1.0 - 2.0 * (1.0 - b) * (1.0 - s), step(0.5, s)); }
vec3 blend(vec3 b, vec3 s) {
  if (uMode == 1) return b + s;
  if (uMode == 2) return b - s;
  if (uMode == 3) return abs(b - s);
  if (uMode == 4) return b * s;
  if (uMode == 5) return b + s - b * s;
  if (uMode == 6) return hard(s, b);
  if (uMode == 7) return hard(b, s);
  if (uMode == 8) return (1.0 - 2.0 * s) * b * b + 2.0 * b * s;
  if (uMode == 9) return min(b, s);
  if (uMode == 10) return max(b, s);
  if (uMode == 11) return dodge(b, s);
  if (uMode == 12) return burn(b, s);
  if (uMode == 13) return b + s - 2.0 * b * s;
  if (uMode == 14) return b + s - 1.0;
  if (uMode == 15) return b + 2.0 * s - 1.0;
  if (uMode == 16) return mix(burn(b, 2.0 * s), dodge(b, 2.0 * s - 1.0), step(0.5, s));
  if (uMode == 17) return mix(min(b, 2.0 * s), max(b, 2.0 * s - 1.0), step(0.5, s));
  if (uMode == 18) return setLum(setSat(s, sat(b)), lum(b));
  if (uMode == 19) return setLum(setSat(b, sat(s)), lum(b));
  if (uMode == 20) return setLum(s, lum(b));
  if (uMode == 21) return setLum(b, lum(s));
  return s;
}
void main() {
  vec2 d = (vUv * 2.0 - 1.0) * vec2(1.0, -1.0) - uCenter;
  d.x *= uSpin.z;
  d = vec2((uSpin.x * d.x + uSpin.y * d.y) / uSpin.z, uSpin.x * d.y - uSpin.y * d.x);
  vec2 q = (d / uHalf * vec2(1.0, -1.0) + 1.0) * 0.5;
  vec2 edge = min(q, 1.0 - q) / fwidth(q);
  float cover = clamp(min(edge.x, edge.y) + 0.5, 0.0, 1.0) * step(vUv.x, uShow.z);
  int turns = int(uShow.w);
  vec2 uv = turns == 0 ? q : turns == 1 ? vec2(q.y, 1.0 - q.x) : turns == 2 ? 1.0 - q : vec2(1.0 - q.y, q.x);
  vec4 c = textureLod(uTexture, uv, 0.0);
  vec3 b = textureLod(uBackdrop, vUv, 0.0).rgb;
  vec3 s = c.a > 0.0 ? min(c.rgb / c.a, 1.0) * uShow.y : vec3(0.0);
  color = vec4(mix(b, clamp(blend(b, s), 0.0, 1.0), c.a * uShow.x * cover), 1.0);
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
uniform vec4 uC;
uniform vec4 uB;
uniform vec2 uSize;   // pixels
uniform float uTime;  // seconds
in vec2 vUv;
out vec4 color;
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

// An exact level lets the graphics card skip the modes that are not used.
vec4 see(sampler2D t, vec2 uv) { return textureLod(t, uv, 0.0); }

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + 1.0), f.x), f.y);
}
vec4 blur(vec2 direction, float radius) {
  vec4 sum = vec4(0.0);
  float total = 0.0;
  for (int i = -16; i <= 16; i++) {
    float x = float(i) / 16.0;
    float w = exp(-4.5 * x * x);
    sum += see(uTexture, vUv + direction * x * radius / uSize) * w;
    total += w;
  }
  return sum / total;
}
vec2 chroma(vec3 c) {
  return vec2(dot(c, vec3(-0.1146, -0.3854, 0.5)), dot(c, vec3(0.5, -0.4542, -0.0458)));
}

void main() {
  vec4 c = see(uTexture, vUv);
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
    vec4 o = see(uOriginal, vUv);
    vec3 g = c.rgb * uA.x;
    c = vec4(1.0 - (1.0 - min(o.rgb, 1.0)) * (1.0 - min(g, 1.0)), o.a);
    c.rgb = min(c.rgb, vec3(c.a));
  } else if (uMode == 5) { // sharpen
    vec2 px = 1.0 / uSize;
    vec4 n = see(uTexture, vUv + vec2(px.x, 0.0)) + see(uTexture, vUv - vec2(px.x, 0.0))
           + see(uTexture, vUv + vec2(0.0, px.y)) + see(uTexture, vUv - vec2(0.0, px.y));
    c.rgb = clamp(c.rgb + (c.rgb * 4.0 - n.rgb) * uA.x, 0.0, c.a);
  } else if (uMode == 6) { // pixelate
    vec2 cell = vec2(uA.x) / uSize;
    c = see(uTexture, min((floor(vUv / cell) + 0.5) * cell, 1.0));
  } else if (uMode == 7) { // RGB split
    vec2 d = uA.xy / uSize;
    vec4 r = see(uTexture, vUv + d), b = see(uTexture, vUv - d);
    c = vec4(r.r, c.g, b.b, max(c.a, max(r.a, b.a)));
  } else if (uMode == 8) { // grain
    float g = hash(floor(vUv * uSize / uA.y) + floor(uTime * 24.0) * 17.0) - 0.5;
    c.rgb = clamp(c.rgb + g * uA.x * c.a, 0.0, c.a);
  } else if (uMode == 9) { // vignette: amount, size, softness
    float d = length((vUv - 0.5) * vec2(1.0, 0.8)) * 1.45;
    c.rgb *= 1.0 - uA.x * smoothstep(uA.y, uA.y + uA.z, d);
  } else if (uMode == 10) { // mirror
    c = see(uTexture, mix(vUv, 1.0 - vUv, uA.xy));
  } else if (uMode == 11) { // key: colour, range; softness, spill
    vec3 rgb = c.a > 0.0 ? c.rgb / c.a : vec3(0.0);
    vec2 key = chroma(uA.rgb);
    float keep = smoothstep(uA.w, uA.w + uB.x, distance(chroma(rgb), key));
    vec2 dir = normalize(key + 1e-5);
    float spill = max(0.0, dot(chroma(rgb), dir)) * uB.y;
    vec2 fix = -dir * spill; // back to RGB
    rgb += vec3(1.5748 * fix.y, -0.1873 * fix.x - 0.4681 * fix.y, 1.8556 * fix.x);
    c = vec4(clamp(rgb, 0.0, 1.0), 1.0) * c.a * keep;
  } else if (uMode == 12) { // scribble: wobble, grit, cell, seed
    vec2 at = (vUv - 0.5) * uSize, n = at / uA.z + uA.w * 17.3, g = at / (uA.z * 0.12) + uA.w * 31.1;
    vec2 d = (vec2(noise(n), noise(n + 91.7)) - 0.5) * 2.0 * uA.x + (vec2(noise(g), noise(g + 47.3)) - 0.5) * 2.0 * uA.y;
    c = see(uTexture, vUv + d / uSize);
  } else if (uMode == 13) { // distress: radius, grit, crunch, seed; soft, direction, bleed, letter; band width, softness, angle, position
    vec2 at = (vUv - 0.5) * uSize + uA.w * 53.7;
    float k = dot(vUv - 0.5, vec2(cos(uC.z), sin(uC.z))) + 0.5 - uC.w;
    float m = 1.0 - smoothstep(uC.x * 0.5, uC.x * 0.5 + uC.y * 0.5 + 0.001, abs(k));
    vec2 way = uB.y == 1.0 ? vec2(1.4, 0.15) : uB.y == 2.0 ? vec2(0.15, 1.4) : vec2(1.0);
    vec4 sum = c;
    for (int i = 0; i < 24; i++) {
      float r = sqrt((float(i) + 0.5) / 24.0), t = float(i) * 2.39996;
      sum += see(uTexture, vUv + vec2(cos(t), sin(t)) * r * uA.x * way / uSize);
    }
    sum /= 25.0;
    float fine = uB.w * 0.012, n = noise(at / fine) * 0.55 + noise(at / (fine * 3.0)) * 0.45;
    float edge = mix(0.04, 0.25, uB.x), limit = 0.5 - uB.z * 0.36 + (n - 0.5) * uA.y * 0.9;
    float a = smoothstep(limit - edge, limit + edge, sum.a);
    float hole = noise(at / (fine * 7.0)) * 0.55 + n * 0.45;
    a *= 1.0 - smoothstep(0.92 - uA.z * 0.5, 0.92 - uA.z * 0.5 + edge, hole);
    c = mix(c, vec4(sum.rgb / max(sum.a, 1e-4) * a, a), m);
  } else if (uMode == 14) { // dust: amount, size, seed
    float hit = 0.0;
    for (int i = 0; i < 2; i++) {
      float cell = uA.y * (i == 0 ? 5.0 : 11.0);
      vec2 at = (vUv - 0.5) * uSize / cell + uA.z * 7.7 + float(i) * 31.0, id = floor(at);
      float s = hash(id + 3.1), r = (0.08 + 0.2 * hash(id + 9.7)) * (0.7 + 0.6 * noise(at * 9.0));
      vec2 q = fract(at) - vec2(0.3 + 0.4 * hash(id + 5.3), 0.3 + 0.4 * hash(id + 7.9));
      if (s < uA.x * 0.7) hit = max(hit, 1.0 - smoothstep(r - 0.05, r, length(q)));
    }
    c *= 1.0 - hit;
  } else if (uMode == 15) { // bevel: depth, softness, direction of the light
    float v = 0.0;
    for (int i = 1; i <= 6; i++) {
      vec2 d = uA.zw * uA.y * float(i) / 6.0 / uSize;
      v += see(uTexture, vUv - d).a - see(uTexture, vUv + d).a;
    }
    v *= uA.x / 6.0;
    vec3 rgb = c.rgb / max(c.a, 1e-4);
    rgb = v > 0.0 ? mix(rgb, vec3(1.0), min(v, 1.0)) : rgb * (1.0 + max(v, -1.0) * 0.8);
    c.rgb = rgb * c.a;
  } else if (uMode == 16) { // light sweep: angle, width, softness, position; intensity, glint, count, spacing; text box, shape
    vec2 p = (vUv - 0.5) / uC.xy * vec2(1.0, 1.0 / uC.z);
    float k = p.x + p.y * tan(uA.x) + 0.5, m = 0.0, g = 0.0;
    for (int i = 0; i < int(uB.z); i++) {
      float d = abs(k - uA.w - (float(i) - (uB.z - 1.0) * 0.5) * uB.w), h = uA.y * 0.5;
      m = max(m, 1.0 - smoothstep(h * (1.0 - uA.z), h * (1.0 + uA.z * 0.5) + 0.002, d));
      g = max(g, 1.0 - smoothstep(0.0, h * 0.35 + 0.002, d));
    }
    c.rgb += (c.a - c.rgb) * clamp(m * uB.x + g * uB.y * 0.7, 0.0, 1.0);
  } else if (uMode == 17) { // glow around letters: colour, intensity; own colour, spread
    vec4 o = see(uOriginal, vUv);
    float a = clamp(c.a * uB.y, 0.0, 1.0) * uA.a;
    vec3 rgb = uB.x > 0.0 ? c.rgb / max(c.a, 1e-4) : uA.rgb;
    c = o + vec4(rgb, 1.0) * a * (1.0 - o.a);
  }
  color = c;
}`;
