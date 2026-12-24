export type StyleId = 'natural' | 'warm' | 'cool';

export interface Grade {
  /** 色调轴：-1 深沉 … +1 柔亮 */
  tone: number;
  /** 色彩轴：-1 淡 … +1 浓 */
  color: number;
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

export function clampUnit(value: number): number {
  return Math.min(1, Math.max(-1, value));
}
