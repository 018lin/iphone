export type Facing = 'environment' | 'user';

interface StillCapture {
  takePhoto(): Promise<Blob>;
}

type ImageCaptureCtor = new (track: MediaStreamTrack) => StillCapture;

function getImageCapture(): ImageCaptureCtor | null {
  const ctor = (globalThis as unknown as { ImageCapture?: unknown }).ImageCapture;
  return typeof ctor === 'function' ? (ctor as ImageCaptureCtor) : null;
}

export async function openCamera(video: HTMLVideoElement, facing: Facing): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('当前环境无法调用相机');
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      facingMode: { ideal: facing },
      // 提高预览与回退抽帧的分辨率；2560×1920 是 iOS 各机型稳定的高档位，避免过高分辨率触发崩溃或掉帧
      width: { ideal: 2560 },
      height: { ideal: 1920 },
      frameRate: { ideal: 30 },
    },
  });
  video.srcObject = stream;
  try {
    await video.play();
  } catch (error) {
    closeCamera(video, stream);
    throw error;
  }
  return stream;
}

/**
 * 用 ImageCapture.takePhoto() 抓原生全分辨率静态照片（通常 12MP，远高于预览视频帧）。
 * Safari 18.4+ / iOS 18.4+ 与 Android Chrome 支持；不支持或失败时返回 null，由调用方回退到视频抽帧。
 */
export async function captureStillBitmap(stream: MediaStream): Promise<ImageBitmap | null> {
  const Ctor = getImageCapture();
  const track = stream.getVideoTracks()[0];
  if (!Ctor || !track) return null;
  try {
    const blob = await new Ctor(track).takePhoto();
    try {
      // from-image 让浏览器按 EXIF 自动转正；如果不识别该选项则退化为默认解码
      return await createImageBitmap(blob, { imageOrientation: 'from-image' });
    } catch {
      return await createImageBitmap(blob);
    }
  } catch {
    return null;
  }
}

export function closeCamera(video: HTMLVideoElement, stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop();
  video.srcObject = null;
}

export function describeCameraFailure(error: unknown): string {
  if (!window.isSecureContext) {
    return '这个页面是 http 打开的，浏览器禁止调用相机，需要用 https 打开';
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    return '当前浏览器不支持相机接口，如果在微信等应用里打开，请改用 Safari';
  }
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError') {
      return '相机权限被拒绝，请到 设置 → Safari → 相机 里允许后重试';
    }
    if (error.name === 'NotFoundError') return '没有检测到相机';
    if (error.name === 'NotReadableError') return '相机被其他应用占用，关掉后重试';
  }
  return '无法使用相机，先用样张或导入照片试试';
}
