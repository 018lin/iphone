import './style.css';
import { analyzePhoto, type PhotoStats } from './ai/stats';
import { closeCamera, describeCameraFailure, openCamera, type Facing } from './camera';
import { createPalettePad } from './palettePad';
import { GradeRenderer } from './renderer';
import { GRADE_KEYS, NEUTRAL, STYLES, lerpGrade, type Grade, type StyleId } from './state';

interface Sample {
  id: string;
  label: string;
  url: string;
}

const SAMPLES: Sample[] = [
  { id: 'portrait', label: '人像', url: '/samples/portrait.png' },
  { id: 'sky', label: '蓝天', url: '/samples/sky.png' },
  { id: 'night', label: '夜景', url: '/samples/night.png' },
];

const MAX_IMPORT_EDGE = 2048;
const CAMERA_ASPECT = 3 / 4;
const EXPORT_QUALITY = 0.92;
const TOKEN_KEY = 'ai-passphrase';
const QUICK_INTENTS = ['自然一点', '清透冷调', '暖调胶片', '保留夜色'];

/** /api/grade 的返回结构 */
interface Suggestion {
  grade: Grade;
  note: string;
}

type AskResult = { ok: true; suggestion: Suggestion } | { ok: false; reason: 'token' | 'failed' };

type StillOrigin = 'capture' | 'import' | 'sample';

interface Still {
  source: HTMLCanvasElement | HTMLImageElement | ImageBitmap;
  width: number;
  height: number;
}

function $<T extends HTMLElement>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`缺少元素 ${selector}`);
  return element;
}

const appEl = $<HTMLElement>('#app');
const topEl = $<HTMLElement>('#top');
const dockEl = $<HTMLElement>('#dock');
const frameEl = $<HTMLElement>('#frame');
const canvas = $<HTMLCanvasElement>('#view');
const backdrop = $<HTMLCanvasElement>('#backdrop');
const videoEl = $<HTMLVideoElement>('#camera');
const sourcesEl = $<HTMLElement>('#sources');
const readoutEl = $<HTMLOutputElement>('#readout');
const statusEl = $<HTMLElement>('#status');
const compareEl = $<HTMLButtonElement>('#compare');
const importEl = $<HTMLButtonElement>('#import');
const styleEl = $<HTMLButtonElement>('#style');
const styleNameEl = $<HTMLElement>('#styleName');
const styleDotsEl = $<HTMLElement>('#styleDots');
const shutterEl = $<HTMLButtonElement>('#shutter');
const flipEl = $<HTMLButtonElement>('#flip');
const actionsEl = $<HTMLElement>('#actions');
const retakeEl = $<HTMLButtonElement>('#retake');
const saveEl = $<HTMLButtonElement>('#save');
const padRowEl = $<HTMLElement>('#padRow');
const reopenEl = $<HTMLButtonElement>('#reopen');
const closeEl = $<HTMLButtonElement>('#close');
const resetEl = $<HTMLButtonElement>('#reset');
const aiOpenEl = $<HTMLButtonElement>('#aiOpen');
const aiPanelEl = $<HTMLElement>('#ai');
const aiAuthEl = $<HTMLElement>('#aiAuth');
const aiTokenEl = $<HTMLInputElement>('#aiToken');
const aiTokenSaveEl = $<HTMLButtonElement>('#aiTokenSave');
const aiChipsEl = $<HTMLElement>('#aiChips');
const aiFormEl = $<HTMLFormElement>('#aiForm');
const aiInputEl = $<HTMLInputElement>('#aiInput');
const aiNoteEl = $<HTMLElement>('#aiNote');
const aiBeforeEl = $<HTMLButtonElement>('#aiBefore');
const aiLighterEl = $<HTMLButtonElement>('#aiLighter');
const aiCancelEl = $<HTMLButtonElement>('#aiCancel');
const aiApplyEl = $<HTMLButtonElement>('#aiApply');
const flashEl = $<HTMLElement>('#flash');
const fileEl = $<HTMLInputElement>('#file');

function createRenderer(target: HTMLCanvasElement): GradeRenderer {
  try {
    return new GradeRenderer(target);
  } catch (error) {
    statusEl.textContent = error instanceof Error ? error.message : '初始化失败';
    throw error;
  }
}

const renderer = createRenderer(canvas);
let exporter: GradeRenderer | null = null;

const state: {
  mode: 'camera' | 'still';
  origin: StillOrigin;
  sampleId: string;
  style: StyleId;
  grade: Grade;
  bypass: boolean;
  cameraAvailable: boolean;
  facing: Facing;
  padOpen: boolean;
} = {
  mode: 'camera',
  origin: 'sample',
  sampleId: SAMPLES[0].id,
  style: 'natural',
  grade: { ...NEUTRAL },
  bypass: false,
  cameraAvailable: true,
  facing: 'environment',
  padOpen: true,
};

// AI 调色：预览期间不改动 state.grade，取消就是什么都不变
const ai: {
  open: boolean;
  status: 'idle' | 'loading' | 'ready' | 'error';
  before: Grade | null;
  suggestion: Grade | null;
  note: string;
  amount: number;
  holding: boolean;
  needsToken: boolean;
  lastIntent: string;
} = {
  open: false,
  status: 'idle',
  before: null,
  suggestion: null,
  note: '',
  amount: 1,
  holding: false,
  needsToken: false,
  lastIntent: '',
};

// 每次请求和每次重置都换一个编号，过期结果回来时靠它丢弃
let aiRequest = 0;

let stream: MediaStream | null = null;
let still: Still | null = null;
let stillStats: PhotoStats | null = null;
let sourceVersion = 0;
let sourceAspect = CAMERA_ASPECT;
let frameId = 0;
let lastBackdropAt = 0;

function resetAi(): void {
  aiRequest++;
  ai.open = false;
  ai.status = 'idle';
  ai.before = null;
  ai.suggestion = null;
  ai.note = '';
  ai.amount = 1;
  ai.holding = false;
  ai.needsToken = false;
  ai.lastIntent = '';
}

function readToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? '';
  } catch {
    return '';
  }
}

function writeToken(value: string): void {
  try {
    localStorage.setItem(TOKEN_KEY, value);
  } catch {
    // 存不了就每次重填，不影响使用
  }
}

/** 画面上实际生效的参数：有 AI 预览时是预览值，否则是用户自己调的 */
function effectiveGrade(): Grade {
  if (ai.status !== 'ready' || !ai.before || !ai.suggestion) return state.grade;
  return ai.holding ? ai.before : lerpGrade(ai.before, ai.suggestion, ai.amount);
}

function currentParams() {
  const style = STYLES.find((item) => item.id === state.style) ?? STYLES[0];
  const grade = effectiveGrade();
  return {
    tone: grade.tone,
    color: grade.color,
    shadows: grade.shadows,
    highlights: grade.highlights,
    temperature: grade.temperature,
    tint: style.tint,
    tintAmount: style.tintAmount,
    bypass: state.bypass,
    // 前置按镜像显示和保存，跟系统相机一致；定格后的照片已经镜像过，不再重复
    mirror: state.mode === 'camera' && state.facing === 'user',
  };
}

function readoutItem(label: string, value: number): HTMLElement {
  const item = document.createElement('span');
  const key = document.createElement('span');
  key.className = 'k';
  key.textContent = label;
  const number = document.createElement('span');
  number.className = 'v';
  number.textContent = String(Math.round(value * 100));
  item.append(key, number);
  return item;
}

function draw(): void {
  // 相机模式下由逐帧循环负责渲染，这里只更新读数
  if (state.mode === 'still') renderer.render(currentParams());
  const grade = effectiveGrade();
  readoutEl.replaceChildren(readoutItem('色调', grade.tone), readoutItem('颜色', grade.color));
}

let drawQueued = false;
function scheduleDraw(): void {
  if (drawQueued) return;
  drawQueued = true;
  requestAnimationFrame(() => {
    drawQueued = false;
    draw();
  });
}

function drawBackdrop(source: CanvasImageSource, mirror = false): void {
  const context = backdrop.getContext('2d');
  if (!context) return;
  // 画得很小再拉伸铺满，等于一次免费的模糊；不用 CSS 滤镜，iOS 上才不卡
  backdrop.width = 24;
  backdrop.height = 32;
  if (mirror) {
    context.translate(24, 0);
    context.scale(-1, 1);
  }
  context.drawImage(source, 0, 0, 24, 32);
}

function chip(label: string, active: boolean, onClick: () => void): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'chip';
  button.textContent = label;
  button.setAttribute('aria-pressed', String(active));
  button.addEventListener('click', onClick);
  return button;
}

function renderSources(): void {
  sourcesEl.hidden = state.cameraAvailable;
  if (state.cameraAvailable) return;
  sourcesEl.replaceChildren(
    ...SAMPLES.map((sample) =>
      chip(sample.label, state.origin === 'sample' && state.sampleId === sample.id, () => {
        state.sampleId = sample.id;
        void loadSample(sample);
      }),
    ),
  );
}

function renderStyle(): void {
  const index = STYLES.findIndex((item) => item.id === state.style);
  styleNameEl.textContent = STYLES[index].label;
  styleDotsEl.replaceChildren(
    ...STYLES.map((_, i) => {
      const dot = document.createElement('i');
      if (i === index) dot.className = 'on';
      return dot;
    }),
  );
}

function renderAiChips(): void {
  aiChipsEl.replaceChildren(
    ...QUICK_INTENTS.map((label) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'chip';
      button.textContent = label;
      button.addEventListener('click', () => {
        void requestSuggestion(label);
      });
      return button;
    }),
  );
}

function updateUi(): void {
  const live = state.mode === 'camera';
  shutterEl.hidden = !live;
  flipEl.hidden = !live;
  actionsEl.hidden = live;

  // 相机从没打开过时，这个按钮就是入口，需要显眼
  const entry = !state.cameraAvailable && state.origin !== 'capture';
  retakeEl.textContent = state.origin === 'capture' ? '重拍' : entry ? '开启相机' : '返回相机';
  retakeEl.classList.toggle('primary', entry);
  saveEl.classList.toggle('primary', !entry);

  padRowEl.hidden = !state.padOpen || ai.open;
  styleEl.hidden = !state.padOpen;
  reopenEl.hidden = state.padOpen || ai.open;
  aiOpenEl.hidden = live || ai.open || !stillStats;
  aiPanelEl.hidden = !ai.open;
}

function renderAi(): void {
  const ready = ai.status === 'ready';
  aiNoteEl.textContent = ai.note;
  aiAuthEl.hidden = !ai.needsToken;
  aiBeforeEl.hidden = !ready;
  aiLighterEl.hidden = !ready;
  aiApplyEl.hidden = !ready;
  aiLighterEl.textContent = ai.amount < 1 ? '还原强度' : '轻一点';
  aiCancelEl.textContent = ready ? '取消' : '收起';
  updateUi();
}

function fitFrame(): void {
  const top = topEl.getBoundingClientRect().bottom;
  const anchor = ai.open ? aiPanelEl : padRowEl.hidden ? dockEl : padRowEl;
  const bottom = anchor.getBoundingClientRect().top;
  const availableHeight = Math.max(80, bottom - top - 8);
  const availableWidth = appEl.clientWidth - 24;
  const width = Math.max(1, Math.floor(Math.min(availableWidth, availableHeight * sourceAspect)));
  const height = Math.max(1, Math.floor(width / sourceAspect));
  frameEl.style.left = `${Math.floor((appEl.clientWidth - width) / 2)}px`;
  frameEl.style.top = `${Math.floor(top + 4)}px`;
  frameEl.style.width = `${width}px`;
  frameEl.style.height = `${height}px`;
}

function layout(): void {
  fitFrame();
  renderer.resize();
  draw();
}

function stopCamera(): void {
  cancelAnimationFrame(frameId);
  if (!stream) return;
  closeCamera(videoEl, stream);
  stream = null;
}

function startLoop(): void {
  cancelAnimationFrame(frameId);
  const tick = (now: number): void => {
    if (state.mode !== 'camera' || !stream) return;
    if (videoEl.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && videoEl.videoWidth > 0) {
      renderer.setSource(videoEl, videoEl.videoWidth, videoEl.videoHeight);
      renderer.render(currentParams());
      if (now - lastBackdropAt > 1000) {
        drawBackdrop(videoEl, state.facing === 'user');
        lastBackdropAt = now;
      }
    }
    frameId = requestAnimationFrame(tick);
  };
  frameId = requestAnimationFrame(tick);
}

function showStill(
  source: HTMLCanvasElement | HTMLImageElement | ImageBitmap,
  width: number,
  height: number,
  origin: StillOrigin,
): void {
  stopCamera();
  state.mode = 'still';
  state.origin = origin;
  still = { source, width, height };
  sourceAspect = width / height;
  sourceVersion++;
  try {
    stillStats = analyzePhoto(source, width, height);
  } catch {
    stillStats = null;
  }
  // 换了图，之前的建议和预览一律作废
  resetAi();
  renderer.setSource(source, width, height);
  drawBackdrop(source);
  statusEl.textContent = '';
  renderSources();
  renderAi();
  syncPad();
  layout();
}

async function loadSample(sample: Sample): Promise<void> {
  try {
    const image = new Image();
    image.src = sample.url;
    await image.decode();
    showStill(image, image.naturalWidth, image.naturalHeight, 'sample');
  } catch {
    statusEl.textContent = `样张「${sample.label}」加载失败`;
  }
}

async function enterCamera(userInitiated = false): Promise<void> {
  stopCamera();
  let opened = false;
  let failure = '';
  try {
    stream = await openCamera(videoEl, state.facing);
    opened = true;
  } catch (error) {
    stream = null;
    failure = describeCameraFailure(error);
  }
  state.cameraAvailable = opened;

  if (!opened) {
    renderSources();
    if (!still) await loadSample(SAMPLES[0]);
    // 放在样张加载之后设置，否则会被 showStill 清掉。
    // iOS 常常要求用户点一下才允许申请相机，所以自动尝试失败时先引导点击，不急着报错。
    statusEl.textContent =
      userInitiated || !window.isSecureContext
        ? failure
        : '点「开启相机」，浏览器会询问是否允许访问相机';
    updateUi();
    layout();
    return;
  }

  state.mode = 'camera';
  sourceAspect = CAMERA_ASPECT;
  still = null;
  stillStats = null;
  statusEl.textContent = '';
  resetAi();
  renderSources();
  renderAi();
  layout();
  startLoop();
}

function capture(): void {
  if (state.mode !== 'camera' || !stream || videoEl.videoWidth === 0) return;
  const sourceWidth = videoEl.videoWidth;
  const sourceHeight = videoEl.videoHeight;
  const targetAspect = canvas.width / canvas.height;

  // 与预览同一套裁切：预览填满取景框，拍下来的就是框里看到的
  let x = 0;
  let y = 0;
  let width = sourceWidth;
  let height = sourceHeight;
  if (sourceWidth / sourceHeight > targetAspect) {
    width = sourceHeight * targetAspect;
    x = (sourceWidth - width) / 2;
  } else {
    height = sourceWidth / targetAspect;
    y = (sourceHeight - height) / 2;
  }

  const photo = document.createElement('canvas');
  photo.width = Math.max(1, Math.round(width));
  photo.height = Math.max(1, Math.round(height));
  const context = photo.getContext('2d');
  if (!context) return;
  if (state.facing === 'user') {
    context.translate(photo.width, 0);
    context.scale(-1, 1);
  }
  context.drawImage(videoEl, x, y, width, height, 0, 0, photo.width, photo.height);

  flashEl.classList.remove('on');
  void flashEl.offsetWidth;
  flashEl.classList.add('on');

  showStill(photo, photo.width, photo.height, 'capture');
}

async function loadPhoto(file: File): Promise<ImageBitmap> {
  const original = await createImageBitmap(file);
  const scale = Math.min(1, MAX_IMPORT_EDGE / Math.max(original.width, original.height));
  if (scale === 1) return original;
  const resized = await createImageBitmap(original, {
    resizeWidth: Math.round(original.width * scale),
    resizeHeight: Math.round(original.height * scale),
    resizeQuality: 'high',
  });
  original.close();
  return resized;
}

function fileStamp(): string {
  const now = new Date();
  const pad = (value: number): string => String(value).padStart(2, '0');
  return (
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  );
}

async function savePhoto(): Promise<void> {
  if (!still) return;
  const { source, width, height } = still;
  exporter ??= new GradeRenderer(document.createElement('canvas'));
  exporter.setSize(width, height);
  exporter.setSource(source, width, height);
  exporter.render({ ...currentParams(), bypass: false });
  const blob = await exporter.toBlob('image/jpeg', EXPORT_QUALITY);

  const name = `photo-${fileStamp()}.jpg`;
  const file = new File([blob], name, { type: 'image/jpeg' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
    }
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const pad = createPalettePad(
  {
    pad: $<HTMLElement>('#pad'),
    inner: $<HTMLElement>('#padInner'),
    grid: $<HTMLElement>('#padGrid'),
    dot: $<HTMLElement>('#padDot'),
  },
  (value) => {
    state.grade = { ...state.grade, tone: value.tone, color: value.color };
    scheduleDraw();
  },
);

function syncPad(): void {
  const grade = effectiveGrade();
  pad.set({ tone: grade.tone, color: grade.color });
}

function openAi(): void {
  if (!still || !stillStats) return;
  resetAi();
  ai.open = true;
  ai.needsToken = readToken() === '';
  ai.note = '选一个方向，或用一句话描述想要的效果';
  aiInputEl.value = '';
  renderAi();
  layout();
}

function closeAi(): void {
  resetAi();
  renderAi();
  syncPad();
  layout();
}

function isSuggestion(value: unknown): value is Suggestion {
  if (typeof value !== 'object' || value === null) return false;
  const { grade, note } = value as { grade?: unknown; note?: unknown };
  if (typeof note !== 'string' || note === '') return false;
  if (typeof grade !== 'object' || grade === null) return false;
  return GRADE_KEYS.every((key) => {
    const item = (grade as Record<string, unknown>)[key];
    return typeof item === 'number' && Number.isFinite(item) && item >= -1 && item <= 1;
  });
}

/** 只发统计数字、当前参数和那句话，不发照片 */
async function askModel(intent: string): Promise<AskResult> {
  if (!stillStats) return { ok: false, reason: 'failed' };
  try {
    const response = await fetch('/api/grade', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        stats: stillStats,
        grade: state.grade,
        intent,
        token: readToken(),
      }),
    });
    if (response.status === 401) return { ok: false, reason: 'token' };
    if (!response.ok) return { ok: false, reason: 'failed' };
    const data: unknown = await response.json();
    return isSuggestion(data) ? { ok: true, suggestion: data } : { ok: false, reason: 'failed' };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

async function requestSuggestion(intent: string): Promise<void> {
  if (!still || !stillStats || ai.status === 'loading') return;
  const version = sourceVersion;
  const requestId = ++aiRequest;
  ai.status = 'loading';
  ai.before = { ...state.grade };
  ai.suggestion = null;
  ai.amount = 1;
  ai.holding = false;
  ai.lastIntent = intent;
  ai.note = '正在生成建议…';
  renderAi();
  draw();

  const outcome = await askModel(intent);
  // 等待期间换了图、关了面板或又发了一次请求，旧结果都不能盖到新画面上
  if (requestId !== aiRequest || version !== sourceVersion) return;

  if (!outcome.ok) {
    ai.status = 'error';
    ai.needsToken = outcome.reason === 'token';
    ai.note = outcome.reason === 'token' ? '口令不对，填好后再试' : '这次没生成建议，照片未改动';
  } else {
    ai.status = 'ready';
    ai.suggestion = outcome.suggestion.grade;
    ai.note = outcome.suggestion.note;
  }
  renderAi();
  syncPad();
  draw();
}

fileEl.addEventListener('change', async () => {
  const file = fileEl.files?.[0];
  if (!file) return;
  try {
    const bitmap = await loadPhoto(file);
    showStill(bitmap, bitmap.width, bitmap.height, 'import');
  } catch {
    statusEl.textContent = '无法读取这张照片，请换一张或先转成 JPEG';
  } finally {
    fileEl.value = '';
  }
});

importEl.addEventListener('click', () => fileEl.click());

resetEl.addEventListener('click', () => {
  state.grade = { ...NEUTRAL };
  pad.set(NEUTRAL);
  draw();
});

styleEl.addEventListener('click', () => {
  const index = STYLES.findIndex((item) => item.id === state.style);
  state.style = STYLES[(index + 1) % STYLES.length].id;
  renderStyle();
  draw();
});

shutterEl.addEventListener('click', capture);
flipEl.addEventListener('click', async () => {
  const previous = state.facing;
  state.facing = previous === 'environment' ? 'user' : 'environment';
  await enterCamera(true);
  if (state.cameraAvailable) return;
  // 换不了就换回原来的摄像头，别把人留在样张上
  state.facing = previous;
  await enterCamera(true);
  statusEl.textContent = '切换失败，已换回原来的摄像头';
});
retakeEl.addEventListener('click', () => {
  void enterCamera(true);
});
saveEl.addEventListener('click', () => {
  void savePhoto();
});

aiOpenEl.addEventListener('click', openAi);
aiCancelEl.addEventListener('click', closeAi);
aiApplyEl.addEventListener('click', () => {
  state.grade = effectiveGrade();
  closeAi();
});
aiLighterEl.addEventListener('click', () => {
  ai.amount = ai.amount < 1 ? 1 : 0.5;
  renderAi();
  syncPad();
  draw();
});
aiBeforeEl.addEventListener('pointerdown', (event) => {
  aiBeforeEl.setPointerCapture(event.pointerId);
  ai.holding = true;
  draw();
});
const endHold = (): void => {
  if (!ai.holding) return;
  ai.holding = false;
  draw();
};
aiBeforeEl.addEventListener('pointerup', endHold);
aiBeforeEl.addEventListener('pointercancel', endHold);

aiFormEl.addEventListener('submit', (event) => {
  event.preventDefault();
  const text = aiInputEl.value.trim();
  if (text) void requestSuggestion(text);
});

aiTokenSaveEl.addEventListener('click', () => {
  const value = aiTokenEl.value.trim();
  if (!value) return;
  writeToken(value);
  ai.needsToken = false;
  aiTokenEl.value = '';
  renderAi();
  if (ai.lastIntent) void requestSuggestion(ai.lastIntent);
});

function setPadOpen(open: boolean): void {
  state.padOpen = open;
  updateUi();
  layout();
}

closeEl.addEventListener('click', () => setPadOpen(false));
reopenEl.addEventListener('click', () => setPadOpen(true));

compareEl.addEventListener('pointerdown', (event) => {
  compareEl.setPointerCapture(event.pointerId);
  state.bypass = true;
  draw();
});
const endCompare = (): void => {
  if (!state.bypass) return;
  state.bypass = false;
  draw();
};
compareEl.addEventListener('pointerup', endCompare);
compareEl.addEventListener('pointercancel', endCompare);

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || state.mode !== 'camera') return;
  const track = stream?.getVideoTracks()[0];
  if (!track || track.readyState === 'ended') void enterCamera();
});

new ResizeObserver(() => layout()).observe(appEl);

renderStyle();
renderSources();
renderAiChips();
renderAi();
layout();
void enterCamera();
