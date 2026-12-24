import { clampUnit, type PadValue } from './state';

export interface PalettePad {
  set(value: PadValue): void;
  reset(): void;
}

export interface PalettePadElements {
  pad: HTMLElement;
  dot: HTMLElement;
}

const CENTER = { tone: 0, color: 0 };

/**
 * iPhone 摄影风格式 2D 调色盘（象限调整）：
 * 中心空心圆为原点，十字线为两轴参考，实心白点为当前值。
 * X 轴 = 色彩浓淡，Y 轴 = 色调（明暗/反差）；拖动即时预览，无刻度数字。
 */
export function createPalettePad(
  elements: PalettePadElements,
  onChange: (value: PadValue) => void,
): PalettePad {
  const { pad, dot } = elements;
  const value: PadValue = { ...CENTER };
  let rect = pad.getBoundingClientRect();
  let dragging = false;

  const apply = (next: PadValue, emit: boolean): void => {
    value.tone = clampUnit(next.tone);
    value.color = clampUnit(next.color);

    // 通过 CSS 变量驱动十字参考线与象限染色，白点用 transform 移动避免重排
    pad.style.setProperty('--pad-x', String((value.color + 1) / 2));
    pad.style.setProperty('--pad-y', String((1 - value.tone) / 2));
    dot.style.transform = `translate(${((value.color + 1) / 2) * rect.width}px, ${((1 - value.tone) / 2) * rect.height}px)`;

    if (emit) onChange({ tone: value.tone, color: value.color });
  };

  const fromPointer = (event: PointerEvent): void => {
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    apply({ color: round2(clampUnit(x * 2 - 1)), tone: round2(clampUnit(1 - y * 2)) }, true);
  };

  pad.addEventListener('pointerdown', (event) => {
    dragging = true;
    pad.classList.add('dragging');
    pad.setPointerCapture(event.pointerId);
    rect = pad.getBoundingClientRect();
    fromPointer(event);
  });
  pad.addEventListener('pointermove', (event) => {
    if (dragging) fromPointer(event);
  });
  const stop = (): void => {
    dragging = false;
    pad.classList.remove('dragging');
  };
  pad.addEventListener('pointerup', stop);
  pad.addEventListener('pointercancel', stop);
  pad.addEventListener('lostpointercapture', stop);
  pad.addEventListener('dblclick', () => apply(CENTER, true));

  new ResizeObserver(() => {
    rect = pad.getBoundingClientRect();
    apply(value, false);
  }).observe(pad);

  apply(CENTER, false);

  return {
    set: (next) => apply(next, false),
    reset: () => apply(CENTER, true),
  };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
