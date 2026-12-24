export type Facing = 'environment' | 'user';

export async function openCamera(video: HTMLVideoElement, facing: Facing): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('当前环境无法调用相机');
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      facingMode: { ideal: facing },
      width: { ideal: 1920 },
      height: { ideal: 1440 },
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
