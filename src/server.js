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

export function notifyConfigFromEnv() {
  return {
    desktop: false, // 서버에는 화면이 없음
    ntfy: { topic: process.env.NTFY_TOPIC, server: process.env.NTFY_SERVER },
    telegram: { botToken: process.env.TELEGRAM_BOT_TOKEN, chatId: process.env.TELEGRAM_CHAT_ID },
    discordWebhook: process.env.DISCORD_WEBHOOK_URL,
  };
}

export function channelStatus() {
  const n = notifyConfigFromEnv();
  return {
    ntfy: Boolean(n.ntfy.topic),
    telegram: Boolean(n.telegram.botToken && n.telegram.chatId),
    discord: Boolean(n.discordWebhook),
  };
}
