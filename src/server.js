// Vercel 함수들이 공유하는 서버 유틸: 인증, Redis, 알림 설정, 감시 목록 저장소
import { readFileSync } from 'node:fs';
import { validateWatches } from './core.js';

const PREFIX = 'movie-notice:';
const WATCHES_KEY = `${PREFIX}config:watches`;
const LOG_KEY = `${PREFIX}config:log`;

export function authorized(req) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const query = new URL(req.url, 'http://localhost').searchParams.get('key');
  return req.headers.authorization === `Bearer ${secret}` || query === secret;
}

/** 인증 + 에러 처리를 감싼 핸들러 */
export function withAuth(fn) {
  return async (req, res) => {
    // 로그인해야 보이는 데이터라 브라우저/CDN 어디에도 저장하지 않음 (→ 304 대신 항상 200)
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    if (!authorized(req)) return res.status(401).json({ error: '비밀번호(CRON_SECRET)가 올바르지 않습니다.' });
    try {
      await fn(req, res);
    } catch (e) {
      res.status(e.status ?? 500).json({ error: e.message });
    }
  };
}

export function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

/** Upstash Redis REST */
export function redis() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    throw httpError(500, 'Redis 미설정: Vercel 대시보드 → Storage → Upstash Redis 를 이 프로젝트에 연결하세요.');
  }
  return async (...args) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
    const json = await res.json();
    if (json.error) throw new Error(`Redis: ${json.error}`);
    return json.result;
  };
}

/** 이미 알린 항목 기록 (+ 최근 알림 로그) */
export function redisStore() {
  const cmd = redis();
  return {
    has: async (key) => (await cmd('EXISTS', PREFIX + key)) === 1,
    mark: async (key, hit) => {
      await cmd('SET', PREFIX + key, new Date().toISOString(), 'EX', 90 * 86400);
      if (hit) {
        const entry = { chain: hit.chain, theater: hit.theater, movie: hit.movie, date: hit.date, at: new Date().toISOString() };
        await cmd('LPUSH', LOG_KEY, JSON.stringify(entry));
        await cmd('LTRIM', LOG_KEY, 0, 49);
      }
    },
  };
}

export async function recentLog() {
  const items = (await redis()('LRANGE', LOG_KEY, 0, 49)) ?? [];
  return items.map((s) => JSON.parse(s));
}

/** 감시 목록: Redis 에 저장된 것이 있으면 그것, 없으면 저장소의 watches.json */
export async function loadWatches() {
  const raw = await redis()('GET', WATCHES_KEY);
  if (raw) return JSON.parse(raw);
  try {
    return JSON.parse(readFileSync(new URL('../watches.json', import.meta.url), 'utf8'));
  } catch {
    return [];
  }
}

export async function saveWatches(watches) {
  if (!Array.isArray(watches)) throw httpError(400, 'watches 는 배열이어야 합니다.');
  if (watches.length > 30) throw httpError(400, '감시 항목은 최대 30개까지 가능합니다.');
  let clean;
  try {
    clean = validateWatches(watches, { allowEmpty: true }).map((w) => ({
      id: String(w.id || Math.random().toString(36).slice(2, 10)),
      enabled: w.enabled !== false,
      movie: String(w.movie).trim().slice(0, 100),
      dates: [...new Set(w.dates)].sort(),
      cgv: (w.cgv ?? []).map(String),
      lotte: (w.lotte ?? []).map(String),
    }));
  } catch (e) {
    throw httpError(400, e.message);
  }
  await redis()('SET', WATCHES_KEY, JSON.stringify(clean));
  return clean;
}

// ---------- 알림 채널 ----------
// 웹에서 저장한 값(Redis)이 있으면 그 값을, 없으면 Vercel 환경변수를 사용.
// 웹에서 빈 값으로 저장하면 환경변수가 있어도 "꺼짐"으로 취급.
const CHANNELS_KEY = `${PREFIX}config:channels`;
const FIELDS = {
  ntfyTopic: 'NTFY_TOPIC',
  ntfyServer: 'NTFY_SERVER',
  telegramBotToken: 'TELEGRAM_BOT_TOKEN',
  telegramChatId: 'TELEGRAM_CHAT_ID',
  discordWebhook: 'DISCORD_WEBHOOK_URL',
};

const VALIDATORS = {
  ntfyTopic: [/^[A-Za-z0-9_-]{1,64}$/, 'ntfy 토픽은 영문/숫자/-/_ 만 사용할 수 있어요 (최대 64자).'],
  ntfyServer: [/^https:\/\/[^\s/]+(\/[^\s]*)?$/, 'ntfy 서버 주소는 https:// 로 시작해야 해요.'],
  telegramBotToken: [/^\d{5,}:[A-Za-z0-9_-]{20,}$/, '텔레그램 봇 토큰 형식이 아니에요. (예: 123456789:AA...)'],
  telegramChatId: [/^(-?\d{3,}|@[A-Za-z0-9_]{4,})$/, '텔레그램 Chat ID는 숫자(또는 @채널이름)예요.'],
  discordWebhook: [
    /^https:\/\/(discord|discordapp)\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+$/,
    '디스코드 웹후크 주소 형식이 아니에요. (https://discord.com/api/webhooks/...)',
  ],
};

async function loadSavedChannels() {
  const raw = await redis()('GET', CHANNELS_KEY);
  return raw ? JSON.parse(raw) : {};
}

/** 필드별 최종 값과 출처('web' | 'env' | null) */
async function resolveChannels() {
  const saved = await loadSavedChannels();
  const values = {};
  const sources = {};
  for (const [field, env] of Object.entries(FIELDS)) {
    if (saved[field] !== undefined) {
      values[field] = saved[field];
      sources[field] = saved[field] ? 'web' : null;
    } else {
      values[field] = process.env[env] || '';
      sources[field] = values[field] ? 'env' : null;
    }
  }
  return { values, sources };
}

const toNotifyConfig = (v) => ({
  desktop: false, // 서버에는 화면이 없음
  ntfy: { topic: v.ntfyTopic, server: v.ntfyServer },
  telegram: { botToken: v.telegramBotToken, chatId: v.telegramChatId },
  discordWebhook: v.discordWebhook,
});

const statusOf = (v) => ({
  ntfy: Boolean(v.ntfyTopic),
  telegram: Boolean(v.telegramBotToken && v.telegramChatId),
  discord: Boolean(v.discordWebhook),
});

/** only: 'ntfy' | 'telegram' | 'discord' 이면 해당 채널만 */
export async function loadNotifyConfig(only) {
  const cfg = toNotifyConfig((await resolveChannels()).values);
  if (only === 'ntfy') return { desktop: false, ntfy: cfg.ntfy };
  if (only === 'telegram') return { desktop: false, telegram: cfg.telegram };
  if (only === 'discord') return { desktop: false, discordWebhook: cfg.discordWebhook };
  return cfg;
}

export async function channelStatus() {
  return statusOf((await resolveChannels()).values);
}

const mask = (s) => (s ? `••••••${s.slice(-4)}` : '');

/** 화면 표시용 (비밀 값은 가림) */
export async function channelsForDisplay() {
  const { values, sources } = await resolveChannels();
  return {
    status: statusOf(values),
    sources,
    ntfy: { topic: values.ntfyTopic, server: values.ntfyServer },
    telegram: { botTokenMasked: mask(values.telegramBotToken), chatId: values.telegramChatId },
    discord: { webhookMasked: mask(values.discordWebhook) },
  };
}

/**
 * 부분 저장. 각 필드: undefined/null = 기존 값 유지, '' = 끄기, 문자열 = 새 값
 */
export async function saveChannels(input = {}) {
  const saved = await loadSavedChannels();
  for (const field of Object.keys(FIELDS)) {
    let v = input[field];
    if (v === undefined || v === null) continue;
    v = String(v).trim();
    if (v) {
      const [re, msg] = VALIDATORS[field];
      if (!re.test(v)) throw httpError(400, msg);
    }
    saved[field] = v;
  }
  await redis()('SET', CHANNELS_KEY, JSON.stringify(saved));
  return channelsForDisplay();
}

/** 텔레그램 봇이 받은 최근 메시지에서 chat id 찾기 (봇에게 먼저 아무 메시지나 보내야 함) */
export async function findTelegramChats(botToken) {
  const token = botToken?.trim() || (await resolveChannels()).values.telegramBotToken;
  if (!token) throw httpError(400, '봇 토큰을 먼저 입력하세요.');
  if (!VALIDATORS.telegramBotToken[0].test(token)) throw httpError(400, VALIDATORS.telegramBotToken[1]);
  const res = await fetch(`https://api.telegram.org/bot${token}/getUpdates`);
  const json = await res.json();
  if (!json.ok) throw httpError(400, `텔레그램 오류: ${json.description ?? res.status}`);
  const chats = new Map();
  for (const u of json.result ?? []) {
    const c = (u.message ?? u.channel_post ?? u.my_chat_member)?.chat;
    if (c) chats.set(c.id, { id: String(c.id), type: c.type, name: c.title || [c.first_name, c.last_name].filter(Boolean).join(' ') || c.username });
  }
  return [...chats.values()];
}
