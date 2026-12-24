export type StyleId = 'natural' | 'warm' | 'cool';

/** 点阵调色盘直接控制的两项 */
export interface PadValue {
  /** 色调轴：-1 深沉 … +1 柔亮 */
  tone: number;
  /** 色彩轴：-1 淡 … +1 浓 */
  color: number;
}

/** 完整的调色参数 */
export interface Grade extends PadValue {
  /** 暗部：-1 压深 … +1 提亮 */
  shadows: number;
  /** 高光：-1 压低 … +1 提亮 */
  highlights: number;
  /** 色温：-1 偏冷 … +1 偏暖 */
  temperature: number;
}

export interface StyleDef {
  id: StyleId;
  label: string;
  tint: [number, number, number];
  tintAmount: number;
}

export const STYLES: StyleDef[] = [
  { id: 'natural', label: '自然', tint: [0, 0, 0], tintAmount: 0 },
  { id: 'warm', label: '暖调', tint: [1, 0.3, -0.9], tintAmount: 0.05 },
  { id: 'cool', label: '冷调', tint: [-0.9, 0.05, 1], tintAmount: 0.05 },
];

export const GRADE_KEYS = ['tone', 'color', 'shadows', 'highlights', 'temperature'] as const;

export const NEUTRAL: Grade = {
  tone: 0,
  color: 0,
  shadows: 0,
  highlights: 0,
  temperature: 0,
};

export function clampUnit(value: number): number {
  return Math.min(1, Math.max(-1, value));
}

export function lerpGrade(from: Grade, to: Grade, amount: number): Grade {
  const mix = (a: number, b: number): number => Math.round((a + (b - a) * amount) * 100) / 100;
  return {
    tone: mix(from.tone, to.tone),
    color: mix(from.color, to.color),
    shadows: mix(from.shadows, to.shadows),
    highlights: mix(from.highlights, to.highlights),
    temperature: mix(from.temperature, to.temperature),
  };
}
