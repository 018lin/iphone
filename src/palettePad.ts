import { clampUnit, type PadValue } from './state';

export interface PalettePad {
  set(value: PadValue): void;
  reset(): void;
}

export interface PalettePadElements {
  pad: HTMLElement;
  inner: HTMLElement;
  grid: HTMLElement;
  dot: HTMLElement;
}

const GRID = 11;

export function createPalettePad(
  elements: PalettePadElements,
  onChange: (value: PadValue) => void,
): PalettePad {
  const { pad, inner, grid, dot } = elements;

  const cells: HTMLElement[] = [];
  for (let i = 0; i < GRID * GRID; i++) {
    const cell = document.createElement('i');
    grid.append(cell);
    cells.push(cell);
  }

  const value: PadValue = { tone: 0, color: 0 };
  let rect = inner.getBoundingClientRect();
  let highlighted: HTMLElement[] = [];
  let highlightedRow = -1;
  let highlightedColumn = -1;

  const apply = (next: PadValue, emit: boolean): void => {
    value.tone = clampUnit(next.tone);
    value.color = clampUnit(next.color);

    // 用 transform 移动圆点，拖动时不触发重排
    dot.style.transform = `translate(${((value.color + 1) / 2) * rect.width}px, ${((1 - value.tone) / 2) * rect.height}px)`;

    // 当前所在的一行一列点亮成十字，格子没变就不动 DOM
    const column = Math.round(((value.color + 1) / 2) * (GRID - 1));
    const row = Math.round(((1 - value.tone) / 2) * (GRID - 1));
    if (row !== highlightedRow || column !== highlightedColumn) {
      for (const cell of highlighted) cell.classList.remove('on');
      highlighted = [];
      for (let i = 0; i < GRID; i++) {
        highlighted.push(cells[row * GRID + i], cells[i * GRID + column]);
      }
      for (const cell of highlighted) cell.classList.add('on');
      highlightedRow = row;
      highlightedColumn = column;
    }

    if (emit) onChange({ tone: value.tone, color: value.color });
  };

  const fromPointer = (event: PointerEvent): void => {
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    apply({ color: round2(clampUnit(x * 2 - 1)), tone: round2(clampUnit(1 - y * 2)) }, true);
  };

  let dragging = false;
  pad.addEventListener('pointerdown', (event) => {
    dragging = true;
    pad.setPointerCapture(event.pointerId);
    rect = inner.getBoundingClientRect();
    fromPointer(event);
  });
  pad.addEventListener('pointermove', (event) => {
    if (dragging) fromPointer(event);
  });
  const stop = (): void => {
    dragging = false;
  };
  pad.addEventListener('pointerup', stop);
  pad.addEventListener('pointercancel', stop);
  pad.addEventListener('lostpointercapture', stop);
  pad.addEventListener('dblclick', () => apply({ tone: 0, color: 0 }, true));

  new ResizeObserver(() => {
    rect = inner.getBoundingClientRect();
    apply({ tone: value.tone, color: value.color }, false);
  }).observe(inner);

  apply({ tone: 0, color: 0 }, false);

  return {
    set: (next) => apply(next, false),
    reset: () => apply({ tone: 0, color: 0 }, true),
  };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
