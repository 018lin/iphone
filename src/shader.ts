export const VERT = `#version 300 es
in vec2 aPos;
out vec2 vUv;

void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

export const FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 outColor;

uniform sampler2D uSource;
uniform vec2 uCrop;
uniform float uTone;
uniform float uColor;
uniform float uShadows;
uniform float uHighlights;
uniform float uTemperature;
uniform vec3 uTint;
uniform float uTintAmount;
uniform float uBypass;
uniform float uMirror;

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
const vec3 WARM = vec3(1.0, 0.3, -0.9);

void main() {
  vec2 uv = (vUv - 0.5) * uCrop + 0.5;
  if (uMirror > 0.5) uv.x = 1.0 - uv.x;
  uv.y = 1.0 - uv.y;
  vec3 src = texture(uSource, uv).rgb;

  if (uBypass > 0.5) {
    outColor = vec4(src, 1.0);
    return;
  }

  // 风格底色和色温只落在中间调，高光和暗部不跟着偏色
  float srcLuma = clamp(dot(src, LUMA), 0.0, 1.0);
  float midWeight = 4.0 * srcLuma * (1.0 - srcLuma);
  vec3 rgb = src + (uTint * uTintAmount + WARM * uTemperature * 0.05) * midWeight;

  // 色调轴：gamma 曲线天然在高光处收敛，向上拖不会把天空顶爆
  vec3 c = clamp(rgb, 0.0, 1.0);
  vec3 lifted = c + 0.010 * uTone * pow(1.0 - c, vec3(3.0));
  rgb = pow(max(lifted, 0.0), vec3(1.0 - 0.26 * uTone));

  // 阴影和高光各自只动自己那一段，提暗部不会把天空一起抬亮
  float luma = clamp(dot(rgb, LUMA), 0.0, 1.0);
  float shadowWeight = 1.0 - smoothstep(0.0, 0.55, luma);
  float highlightWeight = smoothstep(0.45, 1.0, luma);
  rgb = rgb * (1.0 + min(uShadows, 0.0) * 0.6 * shadowWeight)
      + max(uShadows, 0.0) * 0.22 * shadowWeight * (1.0 - rgb);
  rgb = rgb * (1.0 + min(uHighlights, 0.0) * 0.35 * highlightWeight)
      + max(uHighlights, 0.0) * 0.15 * highlightWeight * (1.0 - rgb);

  // 色彩轴：已经很鲜艳的颜色少加一点，避免红花和霓虹变成色块
  luma = clamp(dot(rgb, LUMA), 0.0, 1.0);
  vec3 chroma = rgb - luma;
  float protect = 1.0 - smoothstep(0.22, 0.55, length(chroma));
  float gain = uColor >= 0.0
    ? 1.0 + 0.45 * uColor * mix(0.3, 1.0, protect)
    : 1.0 + 0.42 * uColor;

  // 加浓后超出显示范围的颜色按比例收回色彩、保留亮度，
  // 硬裁切会让蓝天、霓虹整片变成没有层次的色块
  vec3 offset = chroma * gain;
  vec3 roomUp = (1.0 - luma) / max(offset, 1e-5);
  vec3 roomDown = luma / max(-offset, 1e-5);
  float fit = min(1.0, min(min(roomUp.r, roomUp.g), min(roomUp.b, min(roomDown.r, min(roomDown.g, roomDown.b)))));
  rgb = luma + offset * fit;

  outColor = vec4(clamp(rgb, 0.0, 1.0), 1.0);
}`;
