import './style.css';
import { closeCamera, describeCameraFailure, openCamera, type Facing } from './camera';
import { createPalettePad } from './palettePad';
import { GradeRenderer } from './renderer';
import { STYLES, type Grade, type StyleId } from './state';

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
} = {
  mode: 'camera',
  origin: 'sample',
  sampleId: SAMPLES[0].id,
  style: 'natural',
  grade: { tone: 0, color: 0 },
  bypass: false,
  cameraAvailable: true,
  facing: 'environment',
};

let stream: MediaStream | null = null;
let still: Still | null = null;
let sourceAspect = CAMERA_ASPECT;
let frameId = 0;
let lastBackdropAt = 0;

function currentParams(): {
  tone: number;
  color: number;
  tint: readonly [number, number, number];
  tintAmount: number;
  bypass: boolean;
  mirror: boolean;
} {
  const style = STYLES.find((item) => item.id === state.style) ?? STYLES[0];
  return {
    tone: state.grade.tone,
    color: state.grade.color,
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
  readoutEl.replaceChildren(readoutItem('色调', state.grade.tone), readoutItem('颜色', state.grade.color));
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
}

function fitFrame(): void {
  const top = topEl.getBoundingClientRect().bottom;
  const bottom = (padRowEl.hidden ? dockEl : padRowEl).getBoundingClientRect().top;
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
  renderer.setSource(source, width, height);
  drawBackdrop(source);
  statusEl.textContent = '';
  renderSources();
  updateUi();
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
  statusEl.textContent = '';
  renderSources();
  updateUi();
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

const pad = createPalettePad(
  {
    pad: $<HTMLElement>('#pad'),
    inner: $<HTMLElement>('#padInner'),
    grid: $<HTMLElement>('#padGrid'),
    dot: $<HTMLElement>('#padDot'),
  },
  (value) => {
    state.grade = value;
    scheduleDraw();
  },
);

resetEl.addEventListener('click', () => pad.reset());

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

function setPadOpen(open: boolean): void {
  padRowEl.hidden = !open;
  styleEl.hidden = !open;
  reopenEl.hidden = open;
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
updateUi();
layout();
void enterCamera();
