import { FRAG, VERT } from './shader';

export interface RenderParams {
  tone: number;
  color: number;
  shadows: number;
  highlights: number;
  temperature: number;
  tint: readonly [number, number, number];
  tintAmount: number;
  bypass: boolean;
  mirror: boolean;
}

const UNIFORMS = [
  'uSource',
  'uCrop',
  'uTone',
  'uColor',
  'uShadows',
  'uHighlights',
  'uTemperature',
  'uTint',
  'uTintAmount',
  'uBypass',
  'uMirror',
];

export class GradeRenderer {
  private readonly gl: WebGL2RenderingContext;
  private readonly program: WebGLProgram;
  private readonly texture: WebGLTexture;
  private readonly vao: WebGLVertexArrayObject;
  private readonly uniforms: Map<string, WebGLUniformLocation | null>;
  private sourceWidth = 1;
  private sourceHeight = 1;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false });
    if (!gl) throw new Error('当前浏览器不支持 WebGL 2，无法预览调色');
    this.gl = gl;
    this.program = createProgram(gl, VERT, FRAG);

    this.uniforms = new Map(
      UNIFORMS.map((name) => [name, gl.getUniformLocation(this.program, name)]),
    );

    const vao = gl.createVertexArray();
    const buffer = gl.createBuffer();
    const texture = gl.createTexture();
    if (!vao || !buffer || !texture) throw new Error('WebGL 资源创建失败');
    this.vao = vao;
    this.texture = texture;

    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(this.program, 'aPos');
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  setSource(source: TexImageSource, width: number, height: number): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    this.sourceWidth = width;
    this.sourceHeight = height;
  }

  resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.setSize(
      Math.max(1, Math.round(this.canvas.clientWidth * dpr)),
      Math.max(1, Math.round(this.canvas.clientHeight * dpr)),
    );
  }

  setSize(width: number, height: number): void {
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
  }

  toBlob(type = 'image/jpeg', quality = 0.92): Promise<Blob> {
    return new Promise((resolve, reject) => {
      this.canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('导出失败'))),
        type,
        quality,
      );
    });
  }

  render(params: RenderParams): void {
    const gl = this.gl;
    const { width, height } = this.canvas;
    if (width === 0 || height === 0) return;

    gl.viewport(0, 0, width, height);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.uniform1i(this.uniform('uSource'), 0);

    // 画面按「填满」裁切：宽于取景框就裁两侧，高于就裁上下
    const sourceAspect = this.sourceWidth / this.sourceHeight;
    const targetAspect = width / height;
    if (sourceAspect > targetAspect) {
      gl.uniform2f(this.uniform('uCrop'), targetAspect / sourceAspect, 1);
    } else {
      gl.uniform2f(this.uniform('uCrop'), 1, sourceAspect / targetAspect);
    }

    gl.uniform1f(this.uniform('uTone'), params.tone);
    gl.uniform1f(this.uniform('uColor'), params.color);
    gl.uniform1f(this.uniform('uShadows'), params.shadows);
    gl.uniform1f(this.uniform('uHighlights'), params.highlights);
    gl.uniform1f(this.uniform('uTemperature'), params.temperature);
    gl.uniform3f(this.uniform('uTint'), params.tint[0], params.tint[1], params.tint[2]);
    gl.uniform1f(this.uniform('uTintAmount'), params.tintAmount);
    gl.uniform1f(this.uniform('uBypass'), params.bypass ? 1 : 0);
    gl.uniform1f(this.uniform('uMirror'), params.mirror ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private uniform(name: string): WebGLUniformLocation {
    const location = this.uniforms.get(name);
    if (!location) throw new Error(`着色器缺少 uniform ${name}`);
    return location;
  }
}

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('着色器创建失败');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(`着色器编译失败：${gl.getShaderInfoLog(shader)}`);
  }
  return shader;
}

function createProgram(gl: WebGL2RenderingContext, vert: string, frag: string): WebGLProgram {
  const program = gl.createProgram();
  if (!program) throw new Error('着色器程序创建失败');
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, vert));
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, frag));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(`着色器链接失败：${gl.getProgramInfoLog(program)}`);
  }
  return program;
}
