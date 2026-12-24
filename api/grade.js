import { timingSafeEqual } from 'node:crypto';

const DEEPSEEK_URL = 'https://api.deepseek.com/chat/completions';
const DEFAULT_MODEL = 'deepseek-flash';

const GRADE_KEYS = [
  'exposure',
  'brilliance',
  'highlights',
  'shadows',
  'contrast',
  'brightness',
  'blackPoint',
  'saturation',
  'vibrance',
  'temperature',
  'tint',
  'sharpness',
  'clarity',
  'noiseReduction',
  'vignette',
];
const STAT_KEYS = [
  'meanLuma',
  'shadowShare',
  'highlightShare',
  'nearWhiteShare',
  'meanChroma',
  'warmBias',
];

const MAX_PER_MINUTE = 3;
const MAX_PER_DAY = 30;
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_DELTA = 0.6;
const MAX_INTENT = 40;
const MAX_NOTE = 30;
const TIMEOUT_MS = 15_000;

const SYSTEM_PROMPT = `你是 iPhone 原生调色助手。用户会给你一张照片的统计数字、当前调色参数和一句需求。

以下 15 项与 iPhone「照片」App 的「调整」一一对应，取值 -1 到 1，等于界面上的 -100 到 +100：
光线：
- exposure 曝光：-1 更暗，1 更亮（整体明暗）
- brilliance 鲜明度：-1 柔和，1 通透（提暗部、收高光、增对比，不额外加饱和度）
- highlights 高光：-1 压低，1 提亮
- shadows 阴影：-1 压深，1 提亮
- contrast 对比度：-1 降低，1 增强
- brightness 亮度：-1 更暗，1 更亮（中间调）
- blackPoint 黑点：-1 褪色抬黑，1 深沉压黑
颜色：
- saturation 饱和度：-1 淡（去色），1 浓
- vibrance 自然饱和度：-1 淡，1 浓（智能提色、保护肤色）
- temperature 色温：-1 冷（蓝），1 暖（黄）
- tint 色调：-1 绿，1 洋红
细节：
- sharpness 锐度：-1 柔化，1 锐化
- clarity 清晰度：-1 柔化，1 清晰（局部对比）
- noiseReduction 噪点消除：-1 保留颗粒，1 消除噪点
- vignette 晕影：-1 提亮四周，1 压暗四周

规则：
1. 只输出一个 JSON 对象，不要输出任何其他文字。
2. 给出的是相对当前参数的调整量 delta，每项范围 -0.6 到 0.6，必须包含全部 15 个键，不要覆盖用户已经调好的部分；不需要动的参数给 0。
3. 只根据统计数字判断整体，不做局部调整，不识别画面内容，不描述你看不到的东西。
4. note 用一句不超过 30 字的中文，说明你实际做了什么。

输出格式：
{"delta":{"exposure":0,"brilliance":0,"highlights":0,"shadows":0,"contrast":0,"brightness":0,"blackPoint":0,"saturation":0,"vibrance":0,"temperature":0,"tint":0,"sharpness":0,"clarity":0,"noiseReduction":0,"vignette":0},"note":""}`;

// 按来源 IP 记录调用时间。函数实例是无状态的，这里只做粗略限流，
// 真正的门槛是口令；口令不对的请求在到达这里之前就被拒绝了。
const hits = new Map();

function rateLimited(ip, now) {
  const recent = (hits.get(ip) ?? []).filter((time) => now - time < DAY_MS);
  const inMinute = recent.filter((time) => now - time < MINUTE_MS).length;
  if (inMinute >= MAX_PER_MINUTE || recent.length >= MAX_PER_DAY) {
    hits.set(ip, recent);
    return true;
  }
  recent.push(now);
  hits.set(ip, recent);
  return false;
}

function sameSecret(received, expected) {
  if (typeof received !== 'string' || typeof expected !== 'string') return false;
  const left = Buffer.from(received);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isUnit(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= -1 && value <= 1;
}

function clamp(value, low, high) {
  return Math.min(high, Math.max(low, value));
}

function pick(source, keys) {
  const result = {};
  for (const key of keys) result[key] = source[key];
  return result;
}

function extractJson(text) {
  if (typeof text !== 'string') return null;
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

/** 把模型给的调整量叠到当前参数上；模型返回一律当作不可信数据，只取数值和一句短说明 */
function buildSuggestion(current, content) {
  const parsed = extractJson(content);
  if (!isRecord(parsed) || !isRecord(parsed.delta)) return null;

  const grade = {};
  for (const key of GRADE_KEYS) {
    const value = parsed.delta[key];
    const change =
      typeof value === 'number' && Number.isFinite(value) ? clamp(value, -MAX_DELTA, MAX_DELTA) : 0;
    grade[key] = clamp(Math.round((current[key] + change) * 100) / 100, -1, 1);
  }

  const note = typeof parsed.note === 'string' ? parsed.note.trim().slice(0, MAX_NOTE) : '';
  return note ? { grade, note } : null;
}

export default async function handler(request, response) {
  const startedAt = Date.now();
  if (request.method !== 'POST') {
    return response.status(405).json({ error: 'method' });
  }

  const apiKey = process.env.DEEPSEEK_API_KEY;
  const passphrase = process.env.AI_PASSPHRASE;
  if (!apiKey || !passphrase) {
    console.warn(JSON.stringify({ error: 'config' }));
    return response.status(503).json({ error: 'config' });
  }

  const body = isRecord(request.body) ? request.body : {};
  if (!sameSecret(body.token, passphrase)) {
    return response.status(401).json({ error: 'token' });
  }

  const ip = String(request.headers['x-forwarded-for'] ?? '').split(',')[0].trim() || 'unknown';
  if (rateLimited(ip, startedAt)) {
    return response.status(429).json({ error: 'rate' });
  }

  const { stats, grade } = body;
  const intent = typeof body.intent === 'string' ? body.intent.trim().slice(0, MAX_INTENT) : '';
  const valid =
    isRecord(stats) &&
    isRecord(grade) &&
    STAT_KEYS.every((key) => isUnit(stats[key])) &&
    GRADE_KEYS.every((key) => isUnit(grade[key])) &&
    intent !== '';
  if (!valid) {
    return response.status(400).json({ error: 'input' });
  }

  const model = process.env.DEEPSEEK_MODEL || DEFAULT_MODEL;
  let upstream;
  try {
    upstream = await fetch(DEEPSEEK_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          {
            role: 'user',
            content: JSON.stringify({
              照片统计: pick(stats, STAT_KEYS),
              当前参数: pick(grade, GRADE_KEYS),
              需求: intent,
            }),
          },
        ],
        stream: false,
        temperature: 0.2,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    console.warn(JSON.stringify({ error: 'network', ms: Date.now() - startedAt }));
    return response.status(502).json({ error: 'upstream' });
  }

  if (!upstream.ok) {
    console.warn(JSON.stringify({ error: 'upstream', status: upstream.status, ms: Date.now() - startedAt }));
    return response.status(502).json({ error: 'upstream' });
  }

  let data;
  try {
    data = await upstream.json();
  } catch {
    return response.status(502).json({ error: 'upstream' });
  }

  const suggestion = buildSuggestion(grade, data?.choices?.[0]?.message?.content);
  if (!suggestion) {
    console.warn(JSON.stringify({ error: 'parse', ms: Date.now() - startedAt }));
    return response.status(502).json({ error: 'parse' });
  }

  // 只记耗时和用量，不记用户输入的文字和照片统计
  console.info(
    JSON.stringify({
      ok: true,
      model,
      ms: Date.now() - startedAt,
      tokens: data?.usage?.total_tokens ?? null,
    }),
  );
  return response.status(200).json(suggestion);
}
