export interface PhotoStats {
  /** 平均亮度 0..1 */
  meanLuma: number;
  /** 亮度低于 0.25 的像素占比 */
  shadowShare: number;
  /** 亮度高于 0.75 的像素占比 */
  highlightShare: number;
  /** 最大通道接近满值的像素占比，用来判断高光有没有顶到头 */
  nearWhiteShare: number;
  /** 平均色彩浓度 */
  meanChroma: number;
  /** 平均红蓝差，正数偏暖、负数偏冷 */
  warmBias: number;
}

const MAX_EDGE = 256;

/** 把照片缩到很小再读像素，统计只留数字，不留图像 */
export function analyzePhoto(source: CanvasImageSource, width: number, height: number): PhotoStats {
  const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
  const sampleWidth = Math.max(1, Math.round(width * scale));
  const sampleHeight = Math.max(1, Math.round(height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = sampleWidth;
  canvas.height = sampleHeight;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('无法分析这张照片');

  context.drawImage(source, 0, 0, sampleWidth, sampleHeight);
  const data = context.getImageData(0, 0, sampleWidth, sampleHeight).data;

  let lumaSum = 0;
  let chromaSum = 0;
  let warmSum = 0;
  let shadows = 0;
  let highlights = 0;
  let nearWhite = 0;
  const count = sampleWidth * sampleHeight;

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i] / 255;
    const g = data[i + 1] / 255;
    const b = data[i + 2] / 255;
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    lumaSum += luma;
    chromaSum += Math.sqrt((r - luma) ** 2 + (g - luma) ** 2 + (b - luma) ** 2);
    warmSum += r - b;
    if (luma < 0.25) shadows++;
    if (luma > 0.75) highlights++;
    if (Math.max(r, g, b) >= 0.96) nearWhite++;
  }

  const round = (value: number): number => Math.round(value * 1000) / 1000;
  return {
    meanLuma: round(lumaSum / count),
    shadowShare: round(shadows / count),
    highlightShare: round(highlights / count),
    nearWhiteShare: round(nearWhite / count),
    meanChroma: round(chromaSum / count),
    warmBias: round(warmSum / count),
  };
}
