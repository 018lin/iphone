import { clampUnit, type Grade } from '../state';
import type { PhotoStats } from './stats';

export interface Suggestion {
  /** 完整参数：在当前调色基础上叠加建议后的结果 */
  grade: Grade;
  /** 一句说明，只描述实际做了什么 */
  note: string;
}

export const QUICK_INTENTS = [
  { id: 'natural', label: '自然一点' },
  { id: 'clear', label: '清透冷调' },
  { id: 'film', label: '暖调胶片' },
  { id: 'night', label: '保留夜色' },
] as const;

type Delta = Partial<Grade>;

interface Plan {
  delta: Delta;
  notes: string[];
}

/**
 * 本地版建议引擎：按片统计和意图给出参数调整量，不改当前参数本身，
 * 所以「再暖一点」会保留你已经调好的色调和饱和度。
 * 接入模型后由接口返回同样结构的结果，这里的规则不再使用。
 */
const TEXT_RULES: Array<{ pattern: RegExp; delta: Delta; note: string }> = [
  { pattern: /提亮|亮一点|亮一些|再亮|太暗|偏暗|暗了点/, delta: { tone: 0.25, shadows: 0.3 }, note: '提亮整体和暗部' },
  { pattern: /压暗|暗一点|暗一些|再暗|太亮|偏亮|刺眼|过亮/, delta: { tone: -0.25, highlights: -0.25 }, note: '压暗整体和高光' },
  { pattern: /暖一点|加暖|再暖|偏冷|太冷/, delta: { temperature: 0.4 }, note: '加暖' },
  { pattern: /冷一点|加冷|再冷|偏暖|太暖/, delta: { temperature: -0.4 }, note: '偏冷' },
  { pattern: /淡一点|调淡|素一点|低饱和|太艳|太浓/, delta: { color: -0.3 }, note: '颜色调淡' },
  { pattern: /浓一点|加浓|鲜艳|饱和|太淡|太灰/, delta: { color: 0.3 }, note: '颜色加浓' },
  { pattern: /天空|过曝|发白|别白|高光/, delta: { highlights: -0.45 }, note: '压低高光' },
  { pattern: /脸|人像|皮肤/, delta: { shadows: 0.3 }, note: '全图提亮暗部（本地版不识别人脸）' },
];

function planText(text: string): Plan {
  const delta: Delta = {};
  const notes: string[] = [];
  for (const rule of TEXT_RULES) {
    if (!rule.pattern.test(text)) continue;
    for (const [key, value] of Object.entries(rule.delta) as Array<[keyof Grade, number]>) {
      delta[key] = (delta[key] ?? 0) + value;
    }
    if (!notes.includes(rule.note)) notes.push(rule.note);
  }
  return { delta, notes };
}

function planIntent(intent: string, stats: PhotoStats): Plan {
  const delta: Delta = {};
  const notes: string[] = [];
  const add = (key: keyof Grade, value: number, note: string): void => {
    delta[key] = (delta[key] ?? 0) + value;
    if (!notes.includes(note)) notes.push(note);
  };

  if (intent === 'natural') {
    if (stats.meanLuma < 0.4) {
      add('shadows', 0.45, '提亮暗部');
      add('tone', 0.15, '提亮暗部');
    } else if (stats.meanLuma > 0.62) {
      add('tone', -0.15, '压低高光');
      add('highlights', -0.3, '压低高光');
    }
    if (stats.nearWhiteShare > 0.08) add('highlights', -0.35, '压低高光');
    if (stats.meanChroma > 0.18) add('color', -0.2, '颜色收一点');
    else if (stats.meanChroma < 0.08) add('color', 0.15, '颜色稍微放开');
    if (stats.warmBias > 0.06) add('temperature', -0.3, '去掉一点偏黄');
    else if (stats.warmBias < -0.06) add('temperature', 0.3, '去掉一点偏蓝');
    if (notes.length === 0) add('tone', 0.1, '基本不动，只稍微提亮');
  } else if (intent === 'clear') {
    add('temperature', stats.warmBias < -0.04 ? -0.2 : -0.45, '偏冷');
    add('tone', stats.meanLuma < 0.4 ? 0.25 : 0.12, '稍微提亮');
    add('highlights', stats.nearWhiteShare > 0.08 ? -0.4 : -0.2, '亮部收住');
    add('color', 0.1, '颜色通透一点');
  } else if (intent === 'film') {
    add('temperature', stats.warmBias > 0.05 ? 0.2 : 0.45, '加暖');
    add('shadows', 0.25, '暗部抬起一点');
    add('tone', 0.1, '整体稍微提亮');
    add('color', -0.15, '颜色略淡');
  } else {
    if (stats.meanLuma > 0.5) {
      add('highlights', -0.25, '这张不暗，只把高光收了一点');
    } else {
      add('tone', -0.1, '保持暗调');
      add('shadows', 0.15, '保留暗部细节');
      add('highlights', -0.35, '灯牌和路面的高光收住');
      add('color', 0.1, '颜色稍微加浓');
    }
  }

  return { delta, notes };
}

function applyDelta(current: Grade, delta: Delta): Grade {
  const add = (value: number, change = 0): number => clampUnit(Math.round((value + change) * 100) / 100);
  return {
    tone: add(current.tone, delta.tone),
    color: add(current.color, delta.color),
    shadows: add(current.shadows, delta.shadows),
    highlights: add(current.highlights, delta.highlights),
    temperature: add(current.temperature, delta.temperature),
  };
}

export function suggest(stats: PhotoStats, current: Grade, intent: string): Suggestion | null {
  const isQuick = QUICK_INTENTS.some((item) => item.id === intent);
  const plan = isQuick ? planIntent(intent, stats) : planText(intent);
  if (plan.notes.length === 0) return null;
  return { grade: applyDelta(current, plan.delta), note: `${plan.notes.join('，')}。` };
}
