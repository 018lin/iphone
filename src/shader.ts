export const VERT = `#version 300 es
in vec2 aPos;
out vec2 vUv;

void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

/**
 * 按 Apple「照片」App 调整顺序实现 iPhone 原生调色盘的 15 项参数：
 * 光线（曝光 → 鲜明度 → 高光 → 阴影 → 对比度 → 亮度 → 黑点）
 * 颜色（色温/色调白平衡 → 饱和度 → 自然饱和度）
 * 细节（锐度 / 清晰度 / 噪点消除 → 晕影）
 * 每项参数为 -1..+1，对应原生刻度 -100..+100。
 */
export const FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 outColor;

uniform sampler2D uSource;
uniform vec2 uCrop;
uniform vec2 uTexel;
uniform vec2 uFrame;

uniform float uExposure;
uniform float uBrilliance;
uniform float uHighlights;
uniform float uShadows;
uniform float uContrast;
uniform float uBrightness;
uniform float uBlackPoint;
uniform float uSaturation;
uniform float uVibrance;
uniform float uTemperature;
uniform float uTint;
uniform float uSharpness;
uniform float uClarity;
uniform float uNoiseReduction;
uniform float uVignette;
uniform float uBypass;
uniform float uMirror;

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

float luma(vec3 c) {
  return dot(c, LUMA);
}

vec3 toLinear(vec3 c) {
  return pow(max(c, 0.0), vec3(2.2));
}

vec3 toSrgb(vec3 c) {
  return pow(max(c, 0.0), vec3(1.0 / 2.2));
}

/** 按比例把超出显示范围的色度收回，保留亮度与色相，避免高饱和区域硬裁成色块 */
vec3 fitGamut(vec3 c, float baseLuma) {
  vec3 offset = c - vec3(baseLuma);
  vec3 roomUp = (1.0 - baseLuma) / max(offset, 1e-5);
  vec3 roomDown = baseLuma / max(-offset, 1e-5);
  float fit = min(1.0, min(
    min(roomUp.r, roomUp.g),
    min(roomUp.b, min(roomDown.r, min(roomDown.g, roomDown.b)))
  ));
  return vec3(baseLuma) + offset * fit;
}

void main() {
  vec2 uv = (vUv - 0.5) * uCrop + 0.5;
  if (uMirror > 0.5) uv.x = 1.0 - uv.x;
  uv.y = 1.0 - uv.y;
  vec3 src = texture(uSource, uv).rgb;

  if (uBypass > 0.5) {
    outColor = vec4(src, 1.0);
    return;
  }

  vec3 c = src;
  float L;

  // 曝光：在线性光空间做 EV 增益，左右各约 1.6 档
  if (abs(uExposure) > 0.001) {
    c = toSrgb(toLinear(c) * exp2(uExposure * 1.6));
  }

  // 鲜明度：提暗部、收高光、增对比；纯亮度增量，不额外引入饱和度
  if (abs(uBrilliance) > 0.001) {
    L = clamp(luma(c), 0.0, 1.0);
    float shadowLift = smoothstep(0.0, 0.16, L) * pow(1.0 - L, 2.0) * 0.20;
    float highlightPull = (1.0 - smoothstep(0.84, 1.0, L)) * pow(L, 2.0) * 0.16;
    float midContrast = (L - 0.5) * 0.12;
    c = clamp(c + vec3(uBrilliance * (shadowLift - highlightPull + midContrast)), 0.0, 1.0);
  }

  // 高光 / 阴影：按亮度权重只动自己那一段
  L = clamp(luma(c), 0.0, 1.0);
  float hw = smoothstep(0.45, 0.98, L);
  c = uHighlights >= 0.0
    ? c + vec3(uHighlights * 0.38 * hw * (1.0 - L))
    : c * (1.0 + uHighlights * 0.62 * hw);
  L = clamp(luma(c), 0.0, 1.0);
  float sw = 1.0 - smoothstep(0.02, 0.55, L);
  c = uShadows >= 0.0
    ? c + vec3(uShadows * 0.38 * sw * (1.0 - L))
    : c * (1.0 + uShadows * 0.68 * sw);
  c = clamp(c, 0.0, 1.0);

  // 对比度：绕中灰拉开/压平，正值带轻微 S 曲线
  if (abs(uContrast) > 0.001) {
    float slope = uContrast >= 0.0 ? 1.0 + 1.1 * uContrast : 1.0 + 0.78 * uContrast;
    vec3 scaled = clamp((c - 0.5) * slope + 0.5, 0.0, 1.0);
    if (uContrast > 0.0) scaled = mix(scaled, smoothstep(0.0, 1.0, c), 0.22 * uContrast);
    c = scaled;
  }

  // 亮度：gamma 调整中间调，保留黑场与白场
  if (abs(uBrightness) > 0.001) {
    c = pow(clamp(c, 0.0, 1.0), vec3(exp2(-uBrightness * 0.7)));
  }

  // 黑点：正值压深黑场，负值抬起黑场成褪色炭灰
  if (abs(uBlackPoint) > 0.001) {
    float black = uBlackPoint * 0.22;
    c = clamp((c - black) / (1.0 - black), 0.0, 1.0);
  }

  // 色温（蓝↔黄）与色调（绿↔洋红）：白平衡增益，保持亮度不变
  if (abs(uTemperature) > 0.001 || abs(uTint) > 0.001) {
    vec3 tempGain = vec3(1.0 + 0.26 * uTemperature, 1.0 + 0.015 * uTemperature, 1.0 - 0.28 * uTemperature);
    vec3 tintGain = vec3(1.0 + 0.14 * uTint, 1.0 - 0.18 * uTint, 1.0 + 0.14 * uTint);
    vec3 balanced = c * tempGain * tintGain;
    c = clamp(balanced * (luma(c) / max(luma(balanced), 1e-4)), 0.0, 1.0);
  }

  // 饱和度 + 自然饱和度（保护肤色与已饱和色）
  if (abs(uSaturation) > 0.001 || abs(uVibrance) > 0.001) {
    L = clamp(luma(c), 0.0, 1.0);
    vec3 chroma = c - vec3(L);
    float chromaLen = length(chroma);

    float satGain = 1.0 + uSaturation;
    float protect = 1.0 - smoothstep(0.12, 0.48, chromaLen);
    float skin = smoothstep(0.02, 0.12, c.r - c.g)
               * smoothstep(0.0, 0.08, c.g - c.b)
               * (1.0 - smoothstep(0.25, 0.50, chromaLen));
    float vibGain = uVibrance >= 0.0
      ? 1.0 + uVibrance * 0.85 * mix(0.25, 1.0, protect) * mix(1.0, 0.35, skin)
      : 1.0 + uVibrance * (0.55 + 0.35 * protect);

    c = fitGamut(vec3(L) + chroma * (satGain * vibGain), L);
  }

  // 细节：锐度 / 噪点消除 / 清晰度（邻域采样，未启用时跳过采样以保帧率）
  bool needNear = abs(uSharpness) > 0.001 || abs(uNoiseReduction) > 0.001;
  bool needWide = abs(uClarity) > 0.001;
  if (needNear || needWide) {
    vec3 nearN = texture(uSource, uv + vec2(0.0, uTexel.y)).rgb;
    vec3 nearS = texture(uSource, uv - vec2(0.0, uTexel.y)).rgb;
    vec3 nearE = texture(uSource, uv + vec2(uTexel.x, 0.0)).rgb;
    vec3 nearW = texture(uSource, uv - vec2(uTexel.x, 0.0)).rgb;
    vec3 nearDetail = src - (nearN + nearS + nearE + nearW) * 0.25;

    if (abs(uSharpness) > 0.001) {
      c += vec3(luma(nearDetail) * uSharpness * 0.65);
    }

    if (abs(uNoiseReduction) > 0.001) {
      float srcL = clamp(luma(src), 0.0, 1.0);
      float edge = abs(luma(nearDetail));
      float weight = (1.0 - smoothstep(0.04, 0.42, srcL))
                   * (1.0 - smoothstep(0.01, 0.09, edge));
      c -= nearDetail * (uNoiseReduction * 0.75 * weight);
    }

    if (needWide) {
      vec2 r = uTexel * 6.0;
      vec3 wideBlur = (
        texture(uSource, uv + vec2(r.x, 0.0)).rgb +
        texture(uSource, uv - vec2(r.x, 0.0)).rgb +
        texture(uSource, uv + vec2(0.0, r.y)).rgb +
        texture(uSource, uv - vec2(0.0, r.y)).rgb +
        texture(uSource, uv + vec2(r.x, r.y) * 0.707).rgb +
        texture(uSource, uv + vec2(-r.x, r.y) * 0.707).rgb +
        texture(uSource, uv + vec2(r.x, -r.y) * 0.707).rgb +
        texture(uSource, uv + vec2(-r.x, -r.y) * 0.707).rgb
      ) * 0.125;
      float srcL = clamp(luma(src), 0.0, 1.0);
      float midWeight = 4.0 * srcL * (1.0 - srcL);
      c += vec3(luma(src - wideBlur) * uClarity * 0.9 * midWeight);
    }
  }

  // 晕影：正值压暗四周，负值提亮四周
  if (abs(uVignette) > 0.001) {
    vec2 p = (vUv - 0.5) * vec2(uFrame.x / max(uFrame.y, 1.0), 1.0);
    float d = length(p * vec2(0.85, 1.0));
    float w = smoothstep(0.30, 0.92, d);
    if (uVignette > 0.0) {
      c *= 1.0 - uVignette * 0.55 * w;
    } else {
      c += vec3((-uVignette) * 0.30 * w * (1.0 - clamp(luma(c), 0.0, 1.0)));
    }
  }

  outColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;
