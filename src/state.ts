/** iPhone 摄影风格：底色（5）→ 标准 → 情境（9） */
export type PhotoStyleId =
  | 'coolRose'
  | 'coolBlue'
  | 'neutral'
  | 'roseGold'
  | 'gold'
  | 'amber'
  | 'standard'
  | 'vibrant'
  | 'natural'
  | 'luminous'
  | 'dramatic'
  | 'quiet'
  | 'cozy'
  | 'ethereal'
  | 'mutedBw'
  | 'starkBw';

export type PhotoStyleGroup = 'undertone' | 'standard' | 'mood';

export interface PhotoStyleDef {
  id: PhotoStyleId;
  label: string;
  group: PhotoStyleGroup;
  /** 缩略图配色（近似该风格色调，用于横条预览） */
  swatch: string;
  /** 风格预设自带的 15 项基准增量 */
  base: Partial<Grade>;
  /** 选中该风格时调色盘的默认位置与强度 */
  tone: number;
  color: number;
  palette: number;
}

/** 用户当前选择：风格预设 + 调色盘位置（色调/色彩）+ 强度 */
export interface PhotoStyleState {
  id: PhotoStyleId;
  tone: number;
  color: number;
  palette: number;
}

export const PHOTO_STYLES: readonly PhotoStyleDef[] = [
  // 底色：微调肤色，尽量不影响背景
  {
    id: 'coolRose',
    label: '冷调玫瑰',
    group: 'undertone',
    swatch: 'linear-gradient(135deg, #d9a7b0, #b48a9c)',
    base: { temperature: -0.16, tint: 0.22, vibrance: 0.04 },
    tone: 0, color: 0, palette: 1,
  },
  {
    id: 'coolBlue',
    label: '冷蓝',
    group: 'undertone',
    swatch: 'linear-gradient(135deg, #9fc4e8, #5b86bd)',
    base: { temperature: -0.46, tint: -0.08, vibrance: 0.06, clarity: 0.04 },
    tone: 0, color: 0, palette: 1,
  },
  {
    id: 'neutral',
    label: '中性',
    group: 'undertone',
    swatch: 'linear-gradient(135deg, #cfc7bd, #a79f97)',
    base: { temperature: -0.08, tint: -0.04, saturation: -0.06 },
    tone: 0, color: 0, palette: 1,
  },
  {
    id: 'roseGold',
    label: '玫瑰金',
    group: 'undertone',
    swatch: 'linear-gradient(135deg, #e6b9a5, #c68f80)',
    base: { temperature: 0.18, tint: 0.14, vibrance: 0.08 },
    tone: 0, color: 0, palette: 1,
  },
  {
    id: 'gold',
    label: '金色',
    group: 'undertone',
    swatch: 'linear-gradient(135deg, #e8c48a, #c29658)',
    base: { temperature: 0.36, tint: 0.02, vibrance: 0.1 },
    tone: -12 / 100, color: 0, palette: 1,
  },
  {
    id: 'amber',
    label: '琥珀色',
    group: 'undertone',
    swatch: 'linear-gradient(135deg, #d79b62, #ad6f3b)',
    base: { temperature: 0.48, tint: -0.06, contrast: 0.06 },
    tone: -18 / 100, color: 0, palette: 1,
  },
  // 标准：不加任何风格
  {
    id: 'standard',
    label: '标准',
    group: 'standard',
    swatch: 'linear-gradient(135deg, #c7c7cc, #8e8e93)',
    base: {},
    tone: 0, color: 0, palette: 1,
  },
  // 情境：整体风格化
  {
    id: 'vibrant',
    label: '鲜明',
    group: 'mood',
    swatch: 'linear-gradient(135deg, #e2725b, #4a90d9)',
    base: { vibrance: 0.42, saturation: 0.14, contrast: 0.12, brilliance: 0.14 },
    tone: 0, color: 0.15, palette: 1,
  },
  {
    id: 'natural',
    label: '自然',
    group: 'mood',
    swatch: 'linear-gradient(135deg, #b7c9a8, #7f9c86)',
    base: { vibrance: 0.1, contrast: -0.04, shadows: 0.06 },
    tone: 0, color: 0, palette: 1,
  },
  {
    id: 'luminous',
    label: '明亮',
    group: 'mood',
    swatch: 'linear-gradient(135deg, #f0e6d2, #c8d6e5)',
    base: { brightness: 0.16, shadows: 0.26, contrast: -0.08, brilliance: 0.18 },
    tone: 0.1, color: 0, palette: 1,
  },
  {
    id: 'dramatic',
    label: '戏剧',
    group: 'mood',
    swatch: 'linear-gradient(135deg, #3a3a42, #9a7f6b)',
    base: { contrast: 0.4, shadows: -0.24, blackPoint: 0.2, highlights: -0.16, vibrance: 0.12 },
    tone: -0.2, color: 0, palette: 1,
  },
  {
    id: 'quiet',
    label: '安静',
    group: 'mood',
    swatch: 'linear-gradient(135deg, #c9ccd1, #9ba0a8)',
    base: { contrast: -0.22, saturation: -0.2, brightness: 0.06, blackPoint: -0.08 },
    tone: 0, color: -0.1, palette: 1,
  },
  {
    id: 'cozy',
    label: '温馨',
    group: 'mood',
    swatch: 'linear-gradient(135deg, #e3b38b, #9c6b53)',
    base: { temperature: 0.28, tint: 0.06, contrast: -0.04, vibrance: 0.1, blackPoint: -0.06 },
    tone: 0, color: 0, palette: 1,
  },
  {
    id: 'ethereal',
    label: '缥缈',
    group: 'mood',
    swatch: 'linear-gradient(135deg, #e3e8f0, #b9c4d6)',
    base: { brightness: 0.14, contrast: -0.18, blackPoint: -0.2, saturation: -0.1, temperature: -0.08 },
    tone: 0.12, color: -0.08, palette: 1,
  },
  {
    id: 'mutedBw',
    label: '柔和黑白',
    group: 'mood',
    swatch: 'linear-gradient(135deg, #c8c8c8, #6f6f6f)',
    base: { saturation: -1, contrast: -0.1, blackPoint: -0.1, brightness: 0.05 },
    tone: 0, color: 0, palette: 1,
  },
  {
    id: 'starkBw',
    label: '强烈黑白',
    group: 'mood',
    swatch: 'linear-gradient(135deg, #ececec, #161616)',
    base: { saturation: -1, contrast: 0.36, blackPoint: 0.18, highlights: -0.1 },
    tone: -0.15, color: 0, palette: 1,
  },
];

export const DEFAULT_PHOTO_STYLE: PhotoStyleState = {
  id: 'standard',
  tone: 0,
  color: 0,
  palette: 1,
};

/**
 * iPhone 原生调色盘（照片 App「调整」）的 15 项标准参数。
 * 内部统一归一化到 -1..+1，界面按原生刻度显示为 -100..+100。
 * 顺序与分组对齐 Apple「光线 / 颜色 / 细节」的调整顺序。
 */
export type GradeKey =
  | 'exposure'
  | 'brilliance'
  | 'highlights'
  | 'shadows'
  | 'contrast'
  | 'brightness'
  | 'blackPoint'
  | 'saturation'
  | 'vibrance'
  | 'temperature'
  | 'tint'
  | 'sharpness'
  | 'clarity'
  | 'noiseReduction'
  | 'vignette';

export type Grade = Record<GradeKey, number>;

export type GradeGroup = 'light' | 'color' | 'detail';

export interface ParamDef {
  key: GradeKey;
  label: string;
  group: GradeGroup;
  /** 滑块左端含义 */
  low: string;
  /** 滑块右端含义 */
  high: string;
}

export const GROUPS: readonly { id: GradeGroup; label: string }[] = [
  { id: 'light', label: '光线' },
  { id: 'color', label: '颜色' },
  { id: 'detail', label: '细节' },
];

export const PARAM_DEFS: readonly ParamDef[] = [
  { key: 'exposure', label: '曝光', group: 'light', low: '更暗', high: '更亮' },
  { key: 'brilliance', label: '鲜明度', group: 'light', low: '柔和', high: '通透' },
  { key: 'highlights', label: '高光', group: 'light', low: '压低', high: '提亮' },
  { key: 'shadows', label: '阴影', group: 'light', low: '压深', high: '提亮' },
  { key: 'contrast', label: '对比度', group: 'light', low: '降低', high: '增强' },
  { key: 'brightness', label: '亮度', group: 'light', low: '更暗', high: '更亮' },
  { key: 'blackPoint', label: '黑点', group: 'light', low: '褪色', high: '深沉' },
  { key: 'saturation', label: '饱和度', group: 'color', low: '淡', high: '浓' },
  { key: 'vibrance', label: '自然饱和度', group: 'color', low: '淡', high: '浓' },
  { key: 'temperature', label: '色温', group: 'color', low: '冷（蓝）', high: '暖（黄）' },
  { key: 'tint', label: '色调', group: 'color', low: '绿', high: '洋红' },
  { key: 'sharpness', label: '锐度', group: 'detail', low: '柔化', high: '锐化' },
  { key: 'clarity', label: '清晰度', group: 'detail', low: '柔化', high: '清晰' },
  { key: 'noiseReduction', label: '噪点消除', group: 'detail', low: '保留', high: '消除' },
  { key: 'vignette', label: '晕影', group: 'detail', low: '提亮四周', high: '压暗四周' },
];

export const GRADE_KEYS: readonly GradeKey[] = PARAM_DEFS.map((item) => item.key);

/** 调色盘两轴：上下调色调（明暗/反差），左右调色彩（浓淡），对齐 iPhone 摄影风格调色盘 */
export interface PadValue {
  tone: number;
  color: number;
}

export const NEUTRAL: Grade = {
  exposure: 0,
  brilliance: 0,
  highlights: 0,
  shadows: 0,
  contrast: 0,
  brightness: 0,
  blackPoint: 0,
  saturation: 0,
  vibrance: 0,
  temperature: 0,
  tint: 0,
  sharpness: 0,
  clarity: 0,
  noiseReduction: 0,
  vignette: 0,
};

/**
 * 把 iPhone 摄影风格（预设 + 调色盘色调/色彩 + 强度）换算为 15 项调色增量。
 * 色调轴对齐 Apple 语义：主要作用于阴影与反差（向上提亮/变平，向下压暗/增反差）；
 * 色彩轴控制浓淡；强度整体缩放这套风格，强度 0 即标准原片。
 */
export function styleToGrade(style: PhotoStyleState): Grade {
  const preset = PHOTO_STYLES.find((item) => item.id === style.id) ?? PHOTO_STYLES[0];
  const result = { ...NEUTRAL };
  const intensity = clampUnit(style.palette);
  const tone = clampUnit(style.tone);
  const color = clampUnit(style.color);

  for (const key of GRADE_KEYS) {
    const base = preset.base[key] ?? 0;
    let axis = 0;
    if (key === 'shadows') axis = tone * 0.34;
    else if (key === 'brightness') axis = tone * 0.12;
    else if (key === 'contrast') axis = -tone * 0.22;
    else if (key === 'blackPoint') axis = -tone * 0.1;
    else if (key === 'vibrance') axis = color * 0.62;
    else if (key === 'saturation') axis = color * 0.18;
    result[key] = round2(clampUnit((base + axis) * intensity));
  }
  return result;
}

/** 把「手动微调」与「摄影风格」两套增量相加并夹到原生范围 */
export function combineGrade(manual: Grade, style: Grade): Grade {
  const result = { ...NEUTRAL };
  for (const key of GRADE_KEYS) {
    result[key] = round2(clampUnit(manual[key] + style[key]));
  }
  return result;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function clampUnit(value: number): number {
  return Math.min(1, Math.max(-1, value));
}

export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** 内部 -1..+1 换算为 iPhone 原生刻度 -100..+100 */
export function toDisplay(value: number): number {
  return Math.round(clampUnit(value) * 100);
}

export function lerpGrade(from: Grade, to: Grade, amount: number): Grade {
  const mix = (a: number, b: number): number => Math.round((a + (b - a) * amount) * 100) / 100;
  const result = { ...NEUTRAL };
  for (const key of GRADE_KEYS) {
    result[key] = mix(from[key], to[key]);
  }
  return result;
}
