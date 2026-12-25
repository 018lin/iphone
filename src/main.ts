import './style.css';
import { analyzePhoto, type PhotoStats } from './ai/stats';
import { captureStillBitmap, closeCamera, describeCameraFailure, openCamera, type Facing } from './camera';
import { deleteMedia, listMedia, makeThumb, saveMedia, updateMedia, type MediaItem } from './gallery';
import { createPalettePad } from './palettePad';
import { GradeRenderer, coverCrop } from './renderer';
import {
  DEFAULT_PHOTO_STYLE,
  GRADE_KEYS,
  GROUPS,
  NEUTRAL,
  PARAM_DEFS,
  PHOTO_STYLES,
  combineGrade,
  lerpGrade,
  styleToGrade,
  toDisplay,
  type Grade,
  type GradeKey,
  type PhotoStyleId,
  type PhotoStyleState,
} from './state';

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
/** 拍照导出长边上限：保留静态照片的高分辨率（约 12MP），同时避免超大画布耗尽移动设备显存 */
const MAX_CAPTURE_EDGE = 4096;
const EXPORT_QUALITY = 0.95;
/** 模糊背景：极小画布放大铺满，避免 CSS 滤镜在 iOS 上掉帧 */
const BACKDROP_WIDTH = 24;
const BACKDROP_HEIGHT = 32;
/** 约 11fps 的节流：模糊背景无需逐帧刷新，避免视频帧读回阻塞取景主线程 */
const BACKDROP_INTERVAL = 90;
const TOKEN_KEY = 'ai-passphrase';
const QUICK_INTENTS = ['自然一点', '清透冷调', '暖调胶片', '保留夜色'];

/** /api/grade 的返回结构 */
interface Suggestion {
  grade: Grade;
  note: string;
}

type AskResult = { ok: true; suggestion: Suggestion } | { ok: false; reason: 'token' | 'failed' };

type StillOrigin = 'capture' | 'import' | 'sample' | 'gallery';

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
const frameEl = $<HTMLElement>('#frame');
const canvas = $<HTMLCanvasElement>('#view');
const backdrop = $<HTMLCanvasElement>('#backdrop');
const videoEl = $<HTMLVideoElement>('#camera');
const sourcesEl = $<HTMLElement>('#sources');
const readoutEl = $<HTMLOutputElement>('#readout');
const statusEl = $<HTMLElement>('#status');
const importEl = $<HTMLButtonElement>('#import');
const flashBtnEl = $<HTMLButtonElement>('#flashBtn');
const flashBadgeEl = $<HTMLElement>('#flashBadge');
const controlsBtnEl = $<HTMLButtonElement>('#controlsBtn');
const controlsTrayEl = $<HTMLElement>('#controlsTray');
const ctlFlashEl = $<HTMLButtonElement>('#ctlFlash');
const ctlGridEl = $<HTMLButtonElement>('#ctlGrid');
const ctlStyleEl = $<HTMLButtonElement>('#ctlStyle');
const ctlAspectEl = $<HTMLButtonElement>('#ctlAspect');
const ctlAspectValueEl = $<HTMLElement>('#ctlAspectValue');
const styleStripEl = $<HTMLElement>('#styleStrip');
const styleGroupEl = $<HTMLElement>('#styleGroup');
const intensityEl = $<HTMLInputElement>('#intensity');
const shootEl = $<HTMLElement>('#shoot');
const shutterEl = $<HTMLLabelElement>('#shutter');
const flipEl = $<HTMLButtonElement>('#flip');
const thumbEl = $<HTMLButtonElement>('#thumb');
const modeStripEl = $<HTMLElement>('#modeStrip');
const focusBoxEl = $<HTMLElement>('#focusBox');
const ratioMaskEl = $<HTMLElement>('#ratioMask');
const actionsEl = $<HTMLElement>('#actions');
const retakeEl = $<HTMLButtonElement>('#retake');
const recIndicatorEl = $<HTMLElement>('#recIndicator');
const recTimeEl = $<HTMLElement>('#recTime');
const padRowEl = $<HTMLElement>('#padRow');
const adjustOpenEl = $<HTMLButtonElement>('#adjustOpen');
const adjustPanelEl = $<HTMLElement>('#adjust');
const adjustBackEl = $<HTMLButtonElement>('#adjustBack');
const adjustCloseEl = $<HTMLButtonElement>('#adjustClose');
const adjustResetEl = $<HTMLButtonElement>('#adjustReset');
const adjustListEl = $<HTMLElement>('#adjustList');
const saveEditEl = $<HTMLButtonElement>('#saveEdit');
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

// 本地相册
const galleryEl = $<HTMLElement>('#gallery');
const galleryGridEl = $<HTMLElement>('#galleryGrid');
const galleryCountEl = $<HTMLElement>('#galleryCount');
const galleryEmptyEl = $<HTMLElement>('#galleryEmpty');
const galleryBarEl = $<HTMLElement>('#galleryBar');
const gallerySelectEl = $<HTMLButtonElement>('#gallerySelect');
const viewerEl = $<HTMLElement>('#viewer');
const viewerStageEl = $<HTMLElement>('#viewerStage');
const viewerNameEl = $<HTMLElement>('#viewerName');
const viewerGradeEl = $<HTMLButtonElement>('#viewerGrade');

// 画布尺寸只分配一次，绘制时复用；alpha:false 减少合成开销
backdrop.width = BACKDROP_WIDTH;
backdrop.height = BACKDROP_HEIGHT;
const backdropCtx = backdrop.getContext('2d', { alpha: false });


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
  style: PhotoStyleState;
  grade: Grade;
  bypass: boolean;
  cameraAvailable: boolean;
  facing: Facing;
  padOpen: boolean;
  adjustOpen: boolean;
  shootMode: 'photo' | 'video';
  ratio: '4:3' | '1:1' | '16:9';
  controlsOpen: boolean;
  flash: 'auto' | 'on' | 'off';
  grid: boolean;
} = {
  mode: 'camera',
  origin: 'sample',
  sampleId: SAMPLES[0].id,
  style: { ...DEFAULT_PHOTO_STYLE },
  grade: { ...NEUTRAL },
  bypass: false,
  cameraAvailable: true,
  facing: 'environment',
  padOpen: true,
  adjustOpen: false,
  shootMode: 'photo',
  ratio: '4:3',
  controlsOpen: false,
  flash: 'auto',
  grid: true,
};

/**
 * iPhone 原生三档宽高比，标签按「长边:短边」（传感器横向）定义，
 * 竖握时取景框随屏幕方向旋转：4:3→3:4、1:1→1:1、16:9→9:16。
 */
const RATIOS = ['4:3', '1:1', '16:9'] as const;
const RATIO_VALUES: Record<typeof state.ratio, number> = {
  '4:3': 4 / 3,
  '1:1': 1,
  '16:9': 16 / 9,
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
let editingId: number | null = null;
let stillStats: PhotoStats | null = null;
let sourceVersion = 0;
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

/** 用户手动微调的 15 项参数：有 AI 预览时是预览值，否则是自己调的 */
function manualGrade(): Grade {
  if (ai.status !== 'ready' || !ai.before || !ai.suggestion) return state.grade;
  return ai.holding ? ai.before : lerpGrade(ai.before, ai.suggestion, ai.amount);
}

/** 画面上最终生效的参数：手动微调 + iPhone 摄影风格叠加 */
function effectiveGrade(): Grade {
  return combineGrade(manualGrade(), styleToGrade(state.style));
}

function currentParams() {
  return {
    ...effectiveGrade(),
    bypass: state.bypass,
    // 前置按镜像显示和保存，跟系统相机一致；定格后的照片已经镜像过，不再重复
    mirror: state.mode === 'camera' && state.facing === 'user',
  };
}

function readoutItem(label: string, value: number, signed = true): HTMLElement {
  const item = document.createElement('span');
  const key = document.createElement('span');
  key.className = 'k';
  key.textContent = label;
  const number = document.createElement('span');
  number.className = 'v';
  const display = toDisplay(value);
  number.textContent = signed && display > 0 ? `+${display}` : String(display);
  item.append(key, number);
  return item;
}

function draw(): void {
  // 相机模式下由逐帧循环负责渲染，这里只更新读数与控件
  if (state.mode === 'still') renderer.render(currentParams());
  const manual = manualGrade();
  syncPad();
  syncSliders(manual);
  syncStyleUi();
  // 原生相机风格面板打开时，顶部显示 TONE / COLOR / PALETTE 三值
  if (state.padOpen && !state.adjustOpen && !ai.open) {
    readoutEl.classList.add('style-mode');
    readoutEl.replaceChildren(
      readoutItem('色调', state.style.tone),
      readoutItem('色彩', state.style.color),
      readoutItem('强度', state.style.palette, false),
    );
    return;
  }
  readoutEl.classList.remove('style-mode');
  const active = PARAM_DEFS.filter((item) => Math.abs(manual[item.key]) >= 0.005);
  if (active.length === 0) {
    const neutral = document.createElement('span');
    neutral.className = 'k';
    neutral.textContent = '原图';
    readoutEl.replaceChildren(neutral);
  } else {
    readoutEl.replaceChildren(
      ...active.slice(0, 4).map((item) => readoutItem(item.label, manual[item.key])),
    );
  }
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
  const context = backdropCtx;
  if (!context) return;
  // 用 setTransform 覆盖而非 translate/scale 累加，避免切换前后摄时镜像变换叠加错位
  context.setTransform(mirror ? -1 : 1, 0, 0, 1, mirror ? BACKDROP_WIDTH : 0, 0);
  // 画得很小再拉伸铺满，等于一次免费的模糊；不用 CSS 滤镜，iOS 上才不卡
  context.drawImage(source, 0, 0, BACKDROP_WIDTH, BACKDROP_HEIGHT);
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

const GROUP_LABELS: Record<string, string> = {
  undertone: '底色',
  standard: '标准',
  mood: '情境',
};

const styleThumbs = new Map<PhotoStyleId, HTMLButtonElement>();

function buildStyleStrip(): void {
  styleStripEl.replaceChildren(
    ...PHOTO_STYLES.map((preset) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'style-thumb';
      button.setAttribute('aria-label', preset.label);
      const swatch = document.createElement('span');
      swatch.className = 'swatch';
      swatch.style.background = preset.swatch;
      const label = document.createElement('span');
      label.textContent = preset.label;
      button.append(swatch, label);
      button.addEventListener('click', () => selectStyle(preset.id));
      styleThumbs.set(preset.id, button);
      return button;
    }),
  );
}

function selectStyle(id: PhotoStyleId): void {
  const preset = PHOTO_STYLES.find((item) => item.id === id);
  if (!preset) return;
  state.style = { id: preset.id, tone: preset.tone, color: preset.color, palette: preset.palette };
  draw();
  styleThumbs.get(id)?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
}

/** 同步风格条高亮、当前风格名、顶部分组标签与强度滑块 */
function syncStyleUi(): void {
  const preset = PHOTO_STYLES.find((item) => item.id === state.style.id) ?? PHOTO_STYLES[0];
  styleGroupEl.textContent = GROUP_LABELS[preset.group] ?? '标准';
  for (const [id, button] of styleThumbs) {
    button.setAttribute('aria-pressed', String(id === state.style.id));
  }
  const percent = Math.round(state.style.palette * 100);
  if (document.activeElement !== intensityEl && intensityEl.value !== String(percent)) {
    intensityEl.value = String(percent);
  }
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
  // 选色调时：风格色块占据快门行、隐藏快门/翻转/缩略图，调色盘在其上方
  const picking = state.padOpen && !ai.open && !state.adjustOpen;
  styleStripEl.hidden = !picking;
  shootEl.classList.toggle('picking', picking);
  shutterEl.hidden = !live || picking;
  flipEl.hidden = !live || picking;
  thumbEl.hidden = !live || picking;
  actionsEl.hidden = live;

  // 非相机状态（导入/样张/相册编辑）用底部按钮返回
  retakeEl.textContent =
    state.origin === 'gallery' ? '取消' : state.origin === 'capture' ? '返回相机' : '开启相机';
  saveEditEl.hidden = state.origin !== 'gallery';

  shutterEl.classList.toggle('video', state.shootMode === 'video');
  shutterEl.setAttribute('aria-label', state.shootMode === 'video' ? '录制视频' : '拍照');
  for (const button of modeStripEl.querySelectorAll<HTMLButtonElement>('.mode')) {
    const active = button.dataset.mode === state.shootMode;
    button.classList.toggle('on', active);
    button.setAttribute('aria-pressed', String(active));
  }

  padRowEl.hidden = !picking;
  modeStripEl.hidden = picking || !live;
  adjustOpenEl.hidden = !state.padOpen || state.adjustOpen || ai.open;
  adjustPanelEl.hidden = !state.adjustOpen || ai.open;
  // 调色面板收起后显示「调色」按钮，可随时重新展开并预览成片
  reopenEl.hidden = state.padOpen || state.adjustOpen || ai.open;
  aiOpenEl.hidden = live || ai.open || state.adjustOpen || !stillStats;
  aiPanelEl.hidden = !ai.open;

  // 相机控制托盘：只在该面板打开时显示，宽高比钮直接显示当前比例
  const controlsOpen = live && state.controlsOpen;
  controlsTrayEl.hidden = !controlsOpen;
  controlsBtnEl.hidden = !live;
  controlsBtnEl.setAttribute('aria-expanded', String(controlsOpen));
  controlsBtnEl.classList.toggle('active', controlsOpen);
  controlsBtnEl.title = '相机控制';

  ctlFlashEl.classList.toggle('on', state.flash === 'on');
  ctlGridEl.classList.toggle('on', state.grid);
  ctlGridEl.setAttribute('aria-pressed', String(state.grid));
  ctlStyleEl.classList.toggle('on', state.padOpen);
  ctlStyleEl.setAttribute('aria-pressed', String(state.padOpen));
  ctlAspectEl.classList.toggle('on', state.ratio !== '4:3');
  ctlAspectValueEl.textContent = state.ratio;
  ctlAspectEl.title = `宽高比：${state.ratio}（点按切换）`;

  syncRatio();
  flashBtnEl.classList.toggle('active', state.flash === 'on');
  flashBadgeEl.hidden = state.flash === 'off';
  flashBtnEl.title = state.flash === 'on' ? '闪光灯：开' : state.flash === 'off' ? '闪光灯：关' : '闪光灯：自动';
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

/**
 * 画幅裁切窗口（相对取景框的 CSS 像素），对齐 iPhone 竖/横握行为：
 * 标签按长边:短边，竖握时把比例旋转为 3:4 / 1:1 / 9:16，取景框在整屏内等比居中，
 * 上下（或左右）黑条对称，与 iPhone「取景框外」一致。
 */
function ratioRect(): { left: number; top: number; width: number; height: number } | null {
  if (state.mode !== 'camera') return null;
  const frame = frameEl.getBoundingClientRect();
  const gray = RATIO_VALUES[state.ratio];
  // 竖屏取景：把 4:3 / 16:9 旋转为 3:4 / 9:16；横屏保持原样
  const target = frame.height > frame.width ? 1 / gray : gray;
  let width: number;
  let height: number;
  if (frame.width / frame.height > target) {
    height = frame.height;
    width = height * target;
  } else {
    width = frame.width;
    height = width / target;
  }
  return { left: (frame.width - width) / 2, top: (frame.height - height) / 2, width, height };
}

function syncRatio(): void {
  const rect = ratioRect();
  ratioMaskEl.hidden = !rect;
  if (rect) {
    ratioMaskEl.style.left = `${rect.left}px`;
    ratioMaskEl.style.top = `${rect.top}px`;
    ratioMaskEl.style.width = `${rect.width}px`;
    ratioMaskEl.style.height = `${rect.height}px`;
  }
  const showGrid = state.grid && state.mode === 'camera';
  ratioMaskEl.classList.toggle('show-grid', showGrid && !!rect);
  frameEl.classList.toggle('show-grid', showGrid && !rect);
}

function layout(): void {
  renderer.resize();
  syncRatio();
  draw();
}

let backdropFrameHandle: number | null = null;

function stopBackdropFrames(): void {
  if (backdropFrameHandle !== null && typeof videoEl.cancelVideoFrameCallback === 'function') {
    videoEl.cancelVideoFrameCallback(backdropFrameHandle);
  }
  backdropFrameHandle = null;
}

/** 优先按视频新帧驱动背景，避免 rAF 空绘与视频帧错位；不支持的浏览器回退到 rAF 节流 */
function startBackdropFrames(): void {
  stopBackdropFrames();
  if (typeof videoEl.requestVideoFrameCallback !== 'function') return;
  const onFrame = (now: number): void => {
    if (state.mode !== 'camera' || !stream || document.hidden) return;
    if (now - lastBackdropAt >= BACKDROP_INTERVAL) {
      drawBackdrop(videoEl, state.facing === 'user');
      lastBackdropAt = now;
    }
    backdropFrameHandle = videoEl.requestVideoFrameCallback(onFrame);
  };
  backdropFrameHandle = videoEl.requestVideoFrameCallback(onFrame);
}

function stopCamera(): void {
  cancelAnimationFrame(frameId);
  stopBackdropFrames();
  if (recorder && recorder.state !== 'inactive') recorder.stop();
  releaseVideoAudio();
  if (!stream) return;
  closeCamera(videoEl, stream);
  stream = null;
}

function startLoop(): void {
  cancelAnimationFrame(frameId);
  startBackdropFrames();
  const tick = (now: number): void => {
    if (state.mode !== 'camera' || !stream) return;
    if (videoEl.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && videoEl.videoWidth > 0) {
      renderer.setSource(videoEl, videoEl.videoWidth, videoEl.videoHeight);
      renderer.render(currentParams());
      // 仅在无 requestVideoFrameCallback 的浏览器上由 rAF 兜底刷新背景
      if (backdropFrameHandle === null && !document.hidden && now - lastBackdropAt >= BACKDROP_INTERVAL) {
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
  // 新照片总是进入风格编辑态（可再收起预览），导入与相册编辑从干净的微调参数起步
  state.padOpen = true;
  state.adjustOpen = false;
  state.bypass = false;
  if (origin === 'import' || origin === 'gallery') state.grade = { ...NEUTRAL };
  still = { source, width, height };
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
  still = null;
  stillStats = null;
  statusEl.textContent = '';
  resetAi();
  renderSources();
  renderAi();
  layout();
  startLoop();
}

/** 把任意源（预览视频帧或原生静态照片）按取景框与画幅裁切为待调色的画布 */
function cropSource(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  maxEdge: number,
): HTMLCanvasElement | null {
  if (sourceWidth <= 0 || sourceHeight <= 0) return null;
  // 与预览同一套裁切：先把取景框填满画面，再按画幅窗口在可用取景区域内的位置精确映射
  const crop = coverCrop(sourceWidth, sourceHeight, canvas.width, canvas.height);
  const visW = sourceWidth * crop.x;
  const visH = sourceHeight * crop.y;
  const visX = (sourceWidth - visW) / 2;
  const visY = (sourceHeight - visH) / 2;
  const rect = ratioRect();
  const fx = rect ? rect.left / frameEl.clientWidth : 0;
  const fy = rect ? rect.top / frameEl.clientHeight : 0;
  const fw = rect ? rect.width / frameEl.clientWidth : 1;
  const fh = rect ? rect.height / frameEl.clientHeight : 1;
  const x = visX + fx * visW;
  const y = visY + fy * visH;
  const width = fw * visW;
  const height = fh * visH;

  const scale = Math.min(1, maxEdge / Math.max(width, height));
  const photo = document.createElement('canvas');
  photo.width = Math.max(1, Math.round(width * scale));
  photo.height = Math.max(1, Math.round(height * scale));
  const context = photo.getContext('2d');
  if (!context) return null;
  if (state.facing === 'user') {
    context.translate(photo.width, 0);
    context.scale(-1, 1);
  }
  context.drawImage(source, x, y, width, height, 0, 0, photo.width, photo.height);
  return photo;
}

function grabFrame(): HTMLCanvasElement | null {
  if (state.mode !== 'camera' || !stream || videoEl.videoWidth === 0) return null;
  return cropSource(videoEl, videoEl.videoWidth, videoEl.videoHeight, MAX_CAPTURE_EDGE);
}

async function shareOrDownload(blob: Blob, name: string): Promise<void> {
  const file = new File([blob], name, { type: blob.type });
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

/** 快门马达震动：iOS 由 label 关联的 switch 触发 Taptic，Android/Chromium 走 Vibration API */
function shutterHaptic(): void {
  try {
    navigator.vibrate?.(16);
  } catch {
    // 不支持震动的浏览器静默忽略
  }
}

let capturing = false;

async function capture(): Promise<void> {
  shutterHaptic();
  if (state.shootMode === 'video') {
    toggleRecording();
    return;
  }
  if (capturing) return;
  const activeStream = stream;
  if (state.mode !== 'camera' || !activeStream) return;

  if (state.flash === 'on') {
    flashEl.classList.remove('on');
    void flashEl.offsetWidth;
    flashEl.classList.add('on');
  }

  capturing = true;
  try {
    // 优先抓原生静态照片（12MP 级），显著清晰于预览视频帧；不支持时回退抽帧
    let photo: HTMLCanvasElement | null = null;
    const bitmap = await captureStillBitmap(activeStream);
    if (bitmap) {
      if (state.mode === 'camera' && stream === activeStream) {
        photo = cropSource(bitmap, bitmap.width, bitmap.height, MAX_CAPTURE_EDGE);
      }
      bitmap.close();
    }
    if (!photo) photo = grabFrame();
    if (!photo || state.mode !== 'camera' || stream !== activeStream) return;

    // 拍照即存入本地相册，不进入定格预览
    const params = { ...currentParams(), mirror: false };
    exporter ??= new GradeRenderer(document.createElement('canvas'));
    exporter.setSize(photo.width, photo.height);
    exporter.setSource(photo, photo.width, photo.height);
    exporter.render({ ...params, bypass: false });
    const blob = await exporter.toBlob('image/jpeg', EXPORT_QUALITY);
    if (state.mode !== 'camera' || stream !== activeStream) return;
    await storeCapture(blob, 'photo', `photo-${fileStamp()}.jpg`);
  } finally {
    capturing = false;
  }
}

async function storeCapture(blob: Blob, kind: 'photo' | 'video', name: string): Promise<void> {
  const thumb = await makeThumb(blob, kind);
  if (thumb) setThumb(thumb);
  try {
    await saveMedia({ kind, name, blob, thumb, createdAt: Date.now() });
    if (galleryOpen) await renderGallery();
  } catch {
    statusEl.textContent = '本地存储失败，请检查浏览器存储权限';
    void shareOrDownload(blob, name);
  }
}

function setThumb(url: string): void {
  thumbEl.replaceChildren();
  if (url) {
    const image = document.createElement('img');
    image.src = url;
    image.alt = '最近照片';
    thumbEl.append(image);
  } else {
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('fill', 'none');
    icon.setAttribute('stroke', 'currentColor');
    icon.setAttribute('stroke-width', '1.6');
    icon.setAttribute('stroke-linecap', 'round');
    icon.setAttribute('stroke-linejoin', 'round');
    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    rect.setAttribute('x', '3');
    rect.setAttribute('y', '4');
    rect.setAttribute('width', '18');
    rect.setAttribute('height', '16');
    rect.setAttribute('rx', '3');
    const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    circle.setAttribute('cx', '8.5');
    circle.setAttribute('cy', '9');
    circle.setAttribute('r', '1.4');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M4 17l4.6-4.4a1.4 1.4 0 0 1 2 0L14 15l2.2-2.1a1.4 1.4 0 0 1 2 0L20 14');
    icon.append(rect, circle, path);
    thumbEl.append(icon);
  }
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

const VIDEO_MIMES = [
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
];

let recorder: MediaRecorder | null = null;
let recChunks: Blob[] = [];
let recCanvasStream: MediaStream | null = null;
let videoAudioStream: MediaStream | null = null;
let recStartedAt = 0;
let recTimer = 0;

/** 进入视频模式时预取麦克风；拿不到就录无声视频，不阻塞快门 */
function prepareVideoAudio(): void {
  if (videoAudioStream) return;
  void navigator.mediaDevices?.getUserMedia({ audio: true }).then(
    (audio) => {
      if (state.shootMode === 'video') {
        videoAudioStream = audio;
      } else {
        audio.getTracks().forEach((track) => track.stop());
      }
    },
    () => {
      videoAudioStream = null;
    },
  );
}

function releaseVideoAudio(): void {
  videoAudioStream?.getTracks().forEach((track) => track.stop());
  videoAudioStream = null;
}

function toggleRecording(): void {
  if (recorder && recorder.state !== 'inactive') {
    recorder.stop();
    return;
  }
  if (state.mode !== 'camera' || !stream || typeof MediaRecorder === 'undefined' ||
      typeof canvas.captureStream !== 'function') {
    statusEl.textContent = '当前浏览器不支持录制视频';
    return;
  }

  const mimeType = VIDEO_MIMES.find((type) => MediaRecorder.isTypeSupported(type)) ?? '';
  recCanvasStream = canvas.captureStream(30);
  const tracks: MediaStreamTrack[] = [
    ...recCanvasStream.getVideoTracks(),
    ...(videoAudioStream?.getAudioTracks() ?? []),
  ];
  try {
    recorder = new MediaRecorder(new MediaStream(tracks), {
      ...(mimeType ? { mimeType } : {}),
      videoBitsPerSecond: 4_000_000,
    });
  } catch {
    recCanvasStream.getTracks().forEach((track) => track.stop());
    recCanvasStream = null;
    statusEl.textContent = '无法开始录制视频';
    return;
  }

  recChunks = [];
  const activeRecorder = recorder;
  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) recChunks.push(event.data);
  };
  recorder.onstop = () => {
    const type = activeRecorder.mimeType || mimeType || 'video/webm';
    const blob = new Blob(recChunks, { type });
    const ext = type.includes('mp4') ? 'mp4' : 'webm';
    recCanvasStream?.getTracks().forEach((track) => track.stop());
    recCanvasStream = null;
    recorder = null;
    window.clearInterval(recTimer);
    recIndicatorEl.hidden = true;
    shutterEl.classList.remove('recording');
    if (blob.size > 0) {
      const frame = grabFrame();
      const fallback = frame ? frame.toDataURL('image/jpeg', 0.5) : '';
      // 视频先存本地相册；缩略图可能异步生成，先占位再更新
      if (fallback) setThumb(fallback);
      void storeCapture(blob, 'video', `video-${fileStamp()}.${ext}`);
    }
  };

  recStartedAt = Date.now();
  recTimeEl.textContent = '00:00';
  recIndicatorEl.hidden = false;
  shutterEl.classList.add('recording');
  recorder.start(250);
  recTimer = window.setInterval(() => {
    const seconds = Math.floor((Date.now() - recStartedAt) / 1000);
    const mm = String(Math.floor(seconds / 60)).padStart(2, '0');
    const ss = String(seconds % 60).padStart(2, '0');
    recTimeEl.textContent = `${mm}:${ss}`;
  }, 250);
}

const pad = createPalettePad(
  {
    pad: $<HTMLElement>('#pad'),
    dot: $<HTMLElement>('#padDot'),
  },
  (value) => {
    state.style = { ...state.style, tone: value.tone, color: value.color };
    scheduleDraw();
  },
);

function syncPad(): void {
  pad.set({ tone: state.style.tone, color: state.style.color });
}

interface SliderRow {
  input: HTMLInputElement;
  label: HTMLButtonElement;
  value: HTMLElement;
}

const sliderRows = new Map<GradeKey, SliderRow>();

function buildAdjustPanel(): void {
  for (const group of GROUPS) {
    const heading = document.createElement('div');
    heading.className = 'adjust-group';
    heading.textContent = group.label;
    adjustListEl.append(heading);

    for (const def of PARAM_DEFS.filter((item) => item.group === group.id)) {
      const row = document.createElement('div');
      row.className = 'adjust-row';

      const label = document.createElement('button');
      label.type = 'button';
      label.className = 'adjust-label';
      label.textContent = def.label;
      label.title = `${def.low} ↔ ${def.high}（点按归零）`;
      label.addEventListener('click', () => {
        state.grade[def.key] = 0;
        draw();
      });

      const input = document.createElement('input');
      input.className = 'adjust-input';
      input.type = 'range';
      input.min = '-100';
      input.max = '100';
      input.step = '1';
      input.value = '0';
      input.setAttribute('aria-label', def.label);
      input.addEventListener('input', () => {
        state.grade[def.key] = Number(input.value) / 100;
        draw();
      });

      const value = document.createElement('span');
      value.className = 'adjust-value';
      value.textContent = '0';

      row.append(label, input, value);
      adjustListEl.append(row);
      sliderRows.set(def.key, { input, label, value });
    }
  }
}

function syncSliders(grade: Grade = manualGrade()): void {
  for (const [key, row] of sliderRows) {
    const display = toDisplay(grade[key]);
    if (document.activeElement !== row.input && row.input.value !== String(display)) {
      row.input.value = String(display);
    }
    row.value.textContent = display > 0 ? `+${display}` : String(display);
    const active = display !== 0;
    row.label.classList.toggle('active', active);
    row.value.classList.toggle('active', active);
  }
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

function resetGrade(): void {
  state.grade = { ...NEUTRAL };
  draw();
}

function resetStyle(): void {
  state.style = { ...DEFAULT_PHOTO_STYLE };
  pad.reset();
  draw();
}

// 调色盘圆形箭头还原风格（色调/色彩/强度/预设）；调整面板的还原只清 15 项微调
resetEl.addEventListener('click', resetStyle);
adjustResetEl.addEventListener('click', resetGrade);

// 强度滑块：控制整套摄影风格的作用程度，0% 即标准原片
intensityEl.addEventListener('input', () => {
  state.style = { ...state.style, palette: Number(intensityEl.value) / 100 };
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
  if (state.origin === 'gallery') {
    // 取消相册内调色：丢弃改动，直接回到相册
    editingId = null;
    void enterCamera();
    void openGallery();
    return;
  }
  // 没有保存按钮：若对导入/样张做过调色，回相机前自动保存成片
  const grade = effectiveGrade();
  const edited =
    GRADE_KEYS.some((key) => Math.abs(grade[key]) >= 0.005) ||
    state.style.id !== 'standard' ||
    state.style.tone !== 0 ||
    state.style.color !== 0 ||
    state.style.palette !== 1;
  if (state.mode === 'still' && still && edited) {
    exporter ??= new GradeRenderer(document.createElement('canvas'));
    exporter.setSize(still.width, still.height);
    exporter.setSource(still.source, still.width, still.height);
    exporter.render({ ...currentParams(), bypass: false });
    void exporter.toBlob('image/jpeg', EXPORT_QUALITY).then((blob) => {
      void shareOrDownload(blob, `photo-${fileStamp()}.jpg`);
    });
  }
  void enterCamera(true);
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
  if (!open) state.adjustOpen = false;
  updateUi();
  layout();
}

closeEl.addEventListener('click', () => setPadOpen(false));
adjustCloseEl.addEventListener('click', () => setPadOpen(false));
reopenEl.addEventListener('click', () => setPadOpen(true));

// 相册内调色完成：导出成片并覆盖原条目（含缩略图）
saveEditEl.addEventListener('click', async () => {
  if (state.origin !== 'gallery' || editingId === null || !still) return;
  try {
    exporter ??= new GradeRenderer(document.createElement('canvas'));
    exporter.setSize(still.width, still.height);
    exporter.setSource(still.source, still.width, still.height);
    exporter.render({ ...currentParams(), bypass: false });
    const blob = await exporter.toBlob('image/jpeg', EXPORT_QUALITY);
    const thumb = await makeThumb(blob, 'photo');
    await updateMedia(editingId, { blob, thumb });
    const saved = await listMedia();
    if (saved[0]?.thumb) setThumb(saved[0].thumb);
    editingId = null;
    void enterCamera();
    await openGallery();
  } catch {
    statusEl.textContent = '保存调色失败，请重试';
  }
});

adjustOpenEl.addEventListener('click', () => {
  state.adjustOpen = true;
  updateUi();
  layout();
});
adjustBackEl.addEventListener('click', () => {
  state.adjustOpen = false;
  updateUi();
  layout();
});

// 长按读数对比原图（iPhone 编辑界面习惯）
readoutEl.addEventListener('pointerdown', (event) => {
  readoutEl.setPointerCapture(event.pointerId);
  state.bypass = true;
  draw();
});
const endCompare = (): void => {
  if (!state.bypass) return;
  state.bypass = false;
  draw();
};
readoutEl.addEventListener('pointerup', endCompare);
readoutEl.addEventListener('pointercancel', endCompare);

// 相机控制按钮（iOS 26：点按或上滑唤出，点菜单外关闭）
controlsBtnEl.addEventListener('click', () => {
  state.controlsOpen = !state.controlsOpen;
  updateUi();
});
frameEl.addEventListener('pointerdown', () => {
  if (state.controlsOpen) {
    state.controlsOpen = false;
    updateUi();
  }
});
// 从底部模式条向上轻扫也可唤出相机控制
let swipeStartY = 0;
modeStripEl.addEventListener('pointerdown', (event) => {
  swipeStartY = event.clientY;
});
modeStripEl.addEventListener('pointerup', (event) => {
  if (swipeStartY - event.clientY > 40 && state.mode === 'camera') {
    state.controlsOpen = true;
    updateUi();
  }
});

// 托盘内各项：点按切换，宽高比再点循环下一档
ctlFlashEl.addEventListener('click', () => {
  state.flash = state.flash === 'auto' ? 'on' : state.flash === 'on' ? 'off' : 'auto';
  updateUi();
});
ctlGridEl.addEventListener('click', () => {
  state.grid = !state.grid;
  updateUi();
});
ctlStyleEl.addEventListener('click', () => {
  state.controlsOpen = false;
  setPadOpen(!state.padOpen);
});
ctlAspectEl.addEventListener('click', () => {
  const index = RATIOS.indexOf(state.ratio);
  state.ratio = RATIOS[(index + 1) % RATIOS.length];
  updateUi();
  layout();
});

// 左下缩略图：打开本地相册
thumbEl.addEventListener('click', () => void openGallery());

// 模式条：视频 / 照片（不重启相机，仅切换快门行为）
for (const button of modeStripEl.querySelectorAll<HTMLButtonElement>('.mode')) {
  button.addEventListener('click', () => {
    const next = button.dataset.mode === 'video' ? 'video' : 'photo';
    if (next === state.shootMode) return;
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    state.shootMode = next;
    if (next === 'video') prepareVideoAudio();
    else releaseVideoAudio();
    updateUi();
  });
}

// 点按取景框对焦并上下拖动调整曝光
let focusTimer = 0;
let focusDrag: { startY: number; startExposure: number; pointerId: number } | null = null;
frameEl.addEventListener('pointerdown', (event) => {
  if (state.mode !== 'camera') return;
  const rect = frameEl.getBoundingClientRect();
  focusBoxEl.style.left = `${event.clientX - rect.left}px`;
  focusBoxEl.style.top = `${event.clientY - rect.top}px`;
  focusBoxEl.hidden = false;
  focusDrag = { startY: event.clientY, startExposure: state.grade.exposure, pointerId: event.pointerId };
  frameEl.setPointerCapture(event.pointerId);
  window.clearTimeout(focusTimer);
});
frameEl.addEventListener('pointermove', (event) => {
  if (!focusDrag || focusDrag.pointerId !== event.pointerId) return;
  const delta = (focusDrag.startY - event.clientY) / 160;
  state.grade.exposure = Math.min(1, Math.max(-1, focusDrag.startExposure + delta));
  draw();
});
const endFocus = (): void => {
  if (!focusDrag) return;
  focusDrag = null;
  focusTimer = window.setTimeout(() => {
    focusBoxEl.hidden = true;
  }, 900);
};
frameEl.addEventListener('pointerup', endFocus);
frameEl.addEventListener('pointercancel', endFocus);
frameEl.addEventListener('lostpointercapture', endFocus);

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || state.mode !== 'camera') return;
  // 回前台时立刻允许刷新一次背景，不沿用离开前的旧帧
  lastBackdropAt = 0;
  const track = stream?.getVideoTracks()[0];
  if (!track || track.readyState === 'ended') void enterCamera();
});

new ResizeObserver(() => layout()).observe(appEl);

/** 空闲时预热首张样张，相机不可用切到兜底画面时不必等网络加载 */
function prefetchSample(): void {
  const warm = (): void => {
    const image = new Image();
    image.decoding = 'async';
    image.src = SAMPLES[0].url;
  };
  const idle = (window as Window & { requestIdleCallback?: (cb: () => void) => void })
    .requestIdleCallback;
  if (typeof idle === 'function') idle.call(window, warm);
  else setTimeout(warm, 1000);
}

/* ── 本地相册逻辑 ── */
let galleryOpen = false;
let selectMode = false;
let items: MediaItem[] = [];
const selected = new Set<number>();
let viewerItem: MediaItem | null = null;

async function renderGallery(): Promise<void> {
  items = await listMedia();
  galleryCountEl.textContent = String(items.length);
  galleryEmptyEl.hidden = items.length > 0;
  galleryGridEl.replaceChildren(
    ...items.map((item) => {
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'gallery-cell' + (selected.has(item.id) ? ' selected' : '');
      const image = document.createElement('img');
      image.src = item.thumb;
      image.alt = item.name;
      image.loading = 'lazy';
      cell.append(image);
      if (item.kind === 'video') {
        const badge = document.createElement('span');
        badge.className = 'badge';
        badge.textContent = '视频';
        cell.append(badge);
      }
      if (selectMode) {
        const check = document.createElement('span');
        check.className = 'check';
        check.textContent = selected.has(item.id) ? '✓' : '';
        cell.append(check);
      }
      cell.addEventListener('click', () => {
        if (selectMode) {
          if (selected.has(item.id)) selected.delete(item.id);
          else selected.add(item.id);
          void renderGallery();
        } else {
          void openViewer(item);
        }
      });
      return cell;
    }),
  );
  galleryBarEl.hidden = !selectMode;
  gallerySelectEl.textContent = selectMode ? '完成' : '选择';
}

async function openGallery(): Promise<void> {
  if (recorder && recorder.state !== 'inactive') recorder.stop();
  state.controlsOpen = false;
  galleryOpen = true;
  selectMode = false;
  selected.clear();
  galleryEl.hidden = false;
  viewerEl.hidden = true;
  await renderGallery();
}

function closeGallery(): void {
  galleryOpen = false;
  selectMode = false;
  selected.clear();
  galleryEl.hidden = true;
  viewerEl.hidden = true;
  viewerItem = null;
  viewerStageEl.replaceChildren();
  updateUi();
}

function downloadItem(item: MediaItem): void {
  const url = URL.createObjectURL(item.blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = item.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function openViewer(item: MediaItem): Promise<void> {
  viewerItem = item;
  viewerNameEl.textContent = item.name;
  viewerGradeEl.hidden = item.kind !== 'photo';
  viewerStageEl.replaceChildren();
  const url = URL.createObjectURL(item.blob);
  if (item.kind === 'photo') {
    const image = document.createElement('img');
    image.src = url;
    image.alt = item.name;
    viewerStageEl.append(image);
  } else {
    const video = document.createElement('video');
    video.src = url;
    video.controls = true;
    video.playsInline = true;
    viewerStageEl.append(video);
  }
  viewerEl.hidden = false;
}

function closeViewer(): void {
  if (viewerItem?.kind === 'video') {
    viewerStageEl.querySelector('video')?.pause();
  }
  viewerEl.hidden = true;
  viewerItem = null;
  viewerStageEl.replaceChildren();
}

$<HTMLButtonElement>('#galleryClose').addEventListener('click', closeGallery);
$<HTMLButtonElement>('#gallerySelect').addEventListener('click', () => {
  selectMode = !selectMode;
  selected.clear();
  void renderGallery();
});
$<HTMLButtonElement>('#galleryAll').addEventListener('click', () => {
  if (selected.size === items.length) selected.clear();
  else for (const item of items) selected.add(item.id);
  void renderGallery();
});
$<HTMLButtonElement>('#galleryDownload').addEventListener('click', () => {
  for (const item of items) if (selected.has(item.id)) downloadItem(item);
});
$<HTMLButtonElement>('#galleryDelete').addEventListener('click', () => {
  if (selected.size === 0) return;
  if (!window.confirm(`删除选中的 ${selected.size} 项？`)) return;
  const ids = [...selected];
  void deleteMedia(ids).then(() => {
    selected.clear();
    return renderGallery();
  });
});
$<HTMLButtonElement>('#viewerClose').addEventListener('click', closeViewer);
viewerGradeEl.addEventListener('click', () => {
  const item = viewerItem;
  if (!item || item.kind !== 'photo') return;
  void createImageBitmap(item.blob).then(
    (bitmap) => {
      editingId = item.id;
      closeViewer();
      galleryEl.hidden = true;
      galleryOpen = false;
      showStill(bitmap, bitmap.width, bitmap.height, 'gallery');
    },
    () => {
      statusEl.textContent = '无法读取这张照片，请重试';
    },
  );
});
$<HTMLButtonElement>('#viewerDownload').addEventListener('click', () => {
  if (viewerItem) downloadItem(viewerItem);
});
$<HTMLButtonElement>('#viewerDelete').addEventListener('click', () => {
  if (!viewerItem) return;
  if (!window.confirm(`删除「${viewerItem.name}」？`)) return;
  const id = viewerItem.id;
  closeViewer();
  void deleteMedia([id]).then(() => renderGallery());
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  if (!viewerEl.hidden) closeViewer();
  else if (galleryOpen) closeGallery();
});

buildAdjustPanel();
buildStyleStrip();
renderSources();
renderAiChips();
renderAi();
layout();
void enterCamera();
prefetchSample();
void listMedia().then((saved) => {
  if (saved.length > 0 && saved[0].thumb) setThumb(saved[0].thumb);
});
