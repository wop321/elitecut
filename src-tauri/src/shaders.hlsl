// The shaders of src/engine/shaders.ts for Direct3D. Change both together.
Texture2D t0 : register(t0);
Texture2D t1 : register(t1);
Texture2D t2 : register(t2);
Texture2D t3 : register(t3);
SamplerState soft : register(s0);
// Values arrive in the order of LAYOUT in src/engine/export/recorder.ts, one per row.
// The first row is always: drawing into a texture, clockwise quarter turns.
cbuffer Values : register(b0) { float4 v[12]; };
struct V { float4 at : SV_Position; float2 uv : UV; float x : X; };
static const float3 LUMA = float3(0.2126, 0.7152, 0.0722);

float4 see(Texture2D t, float2 uv) { return t.SampleLevel(soft, uv, 0); }

V corners(uint id : SV_VertexID) {
  float2 q = float2(id & 1, id >> 1);
  int turns = (int)v[0].y;
  V o;
  if (turns == 0) o.uv = q;
  else if (turns == 1) o.uv = float2(q.y, 1 - q.x);
  else if (turns == 2) o.uv = 1 - q;
  else o.uv = float2(1 - q.y, q.x);
  float2 p = (q * 2 - 1) * float2(1, -1);
  if (v[0].x == 0) p = v[1].xy + p * v[2].xy;
  o.x = p.x * 0.5 + 0.5;
  o.at = float4(p, 0, 1);
  return o;
}

float4 draw(V i) : SV_Target {
  if (i.x > v[5].x) discard;
  float4 c = see(t0, i.uv);
  return float4(c.rgb * v[4].x, c.a) * v[3].x;
}

float4 grade(V i) : SV_Target {
  float3 lift = v[1].rgb, gamma = v[2].rgb, gain = v[3].rgb, offset = v[4].rgb;
  float2 contrast = v[5].xy, balance = v[8].xy;
  float saturation = v[6].x, hue = v[7].x;
  float4 t = see(t0, i.uv);
  float3 c = t.a > 0 ? t.rgb / t.a : 0;
  c *= float3(1 + 0.3 * balance.x + 0.12 * balance.y, 1 - 0.2 * balance.y, 1 - 0.3 * balance.x + 0.12 * balance.y);
  c += offset;
  c = pow(max(0, (c + lift * (1 - c)) * gain), 1 / gamma);
  c = (c - contrast.y) * contrast.x + contrast.y;
  c = lerp(dot(c, LUMA), c, saturation);
  if (hue != 0) {
    float3 k = 0.57735;
    float s = sin(hue), o = cos(hue);
    c = c * o + cross(k, c) * s + k * dot(k, c) * (1 - o);
  }
  c = saturate(c) * (255.0 / 256) + 0.5 / 256;
  c = float3(see(t1, float2(c.r, 0.5)).r, see(t1, float2(c.g, 0.5)).g, see(t1, float2(c.b, 0.5)).b);
  return float4(c * t.a, t.a);
}

float sure(float2 uv) {
  float4 boxA = v[1], boxB = v[2], box = v[3];
  float2 q = (uv - box.xy) / max(box.zw - box.xy, 1e-4);
  float a = see(t2, lerp(boxA.xy, boxA.zw, q)).r;
  float b = see(t3, lerp(boxB.xy, boxB.zw, q)).r;
  return (lerp(a, b, v[4].x) * 255 - 128) / 8 + v[7].x;
}

float4 mask(V i) : SV_Target {
  float2 feather = v[8].xy;
  float s = sure(i.uv);
  float edge = max(0.5, fwidth(s) * 0.7);
  float m = smoothstep(-edge, edge, s);
  if (feather.y > 0) {
    for (int n = 1; n < 24; n++) {
      float r = sqrt(n / 24.0), t = n * 2.39996;
      m += smoothstep(-edge, edge, sure(i.uv + float2(cos(t), sin(t)) * r * feather));
    }
    m /= 24;
  }
  if (v[6].x) m = 1 - m;
  float4 c = see(t0, i.uv);
  return v[5].x ? c * m : lerp(see(t1, i.uv), c, m);
}

float hash(float2 p) {
  float3 q = frac(p.xyx * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return frac((q.x + q.y) * q.z);
}

float2 chromaOf(float3 c) {
  return float2(dot(c, float3(-0.1146, -0.3854, 0.5)), dot(c, float3(0.5, -0.4542, -0.0458)));
}

float4 effect(V i) : SV_Target {
  int mode = (int)v[1].x;
  float4 A = v[2], B = v[3];
  float2 size = v[4].xy, uv = i.uv;
  float time = v[5].x;
  float4 c = see(t0, uv);
  if (mode == 1) { // crop
    float s = max(B.x, 0.0005);
    float4 e = smoothstep(0, s, float4(uv.x, 1 - uv.x, uv.y, 1 - uv.y) - A + s * step(A, 0));
    c *= e.x * e.y * e.z * e.w;
  } else if (mode == 2) { // blur
    float4 sum = 0;
    float total = 0;
    for (int n = -16; n <= 16; n++) {
      float x = n / 16.0, w = exp(-4.5 * x * x);
      sum += see(t0, uv + A.xy * x * A.z / size) * w;
      total += w;
    }
    c = sum / total;
  } else if (mode == 3) { // bright areas only
    c.rgb *= smoothstep(A.x, A.x + 0.2, dot(c.rgb, LUMA));
  } else if (mode == 4) { // add glow to the original
    float4 o = see(t1, uv);
    float3 g = c.rgb * A.x;
    c = float4(1 - (1 - min(o.rgb, 1)) * (1 - min(g, 1)), o.a);
    c.rgb = min(c.rgb, c.a);
  } else if (mode == 5) { // sharpen
    float2 px = 1 / size;
    float4 n = see(t0, uv + float2(px.x, 0)) + see(t0, uv - float2(px.x, 0)) + see(t0, uv + float2(0, px.y)) + see(t0, uv - float2(0, px.y));
    c.rgb = clamp(c.rgb + (c.rgb * 4 - n.rgb) * A.x, 0, c.a);
  } else if (mode == 6) { // pixelate
    float2 cell = A.x / size;
    c = see(t0, min((floor(uv / cell) + 0.5) * cell, 1));
  } else if (mode == 7) { // RGB split
    float2 d = A.xy / size;
    float4 r = see(t0, uv + d), b = see(t0, uv - d);
    c = float4(r.r, c.g, b.b, max(c.a, max(r.a, b.a)));
  } else if (mode == 8) { // grain
    float g = hash(floor(uv * size / A.y) + floor(time * 24) * 17) - 0.5;
    c.rgb = clamp(c.rgb + g * A.x * c.a, 0, c.a);
  } else if (mode == 9) { // vignette
    float d = length((uv - 0.5) * float2(1, 0.8)) * 1.45;
    c.rgb *= 1 - A.x * smoothstep(A.y, A.y + A.z, d);
  } else if (mode == 10) { // mirror
    c = see(t0, lerp(uv, 1 - uv, A.xy));
  } else if (mode == 11) { // key
    float3 rgb = c.a > 0 ? c.rgb / c.a : 0;
    float2 key = chromaOf(A.rgb);
    float keep = smoothstep(A.w, A.w + B.x, distance(chromaOf(rgb), key));
    float2 dir = normalize(key + 1e-5);
    float2 fix = -dir * max(0, dot(chromaOf(rgb), dir)) * B.y;
    rgb += float3(1.5748 * fix.y, -0.1873 * fix.x - 0.4681 * fix.y, 1.8556 * fix.x);
    c = float4(saturate(rgb), 1) * c.a * keep;
  }
  return c;
}

// Video colours to RGB: whether they use the full range.
float4 toRgb(V i) : SV_Target {
  bool full = v[1].x != 0;
  float y = full ? see(t0, i.uv).r : (see(t0, i.uv).r * 255 - 16) / 219;
  float2 c = (see(t1, i.uv).rg * 255 - 128) / (full ? 255 : 224);
  return float4(saturate(float3(y + 1.5748 * c.y, y - 0.1873 * c.x - 0.4681 * c.y, y + 1.8556 * c.x)), 1);
}

float luma(V i) : SV_Target { return (16 + 219 * dot(see(t0, i.uv).rgb, LUMA)) / 255; }
float2 chroma(V i) : SV_Target { return (128 + 224 * chromaOf(see(t0, i.uv).rgb)) / 255; }
