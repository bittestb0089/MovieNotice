// Vercel 서버리스 함수: GET /api/check
// Vercel Cron 또는 외부 스케줄러(cron-job.org 등)가 주기적으로 호출합니다.
import { readFileSync } from 'node:fs';
import { checkOnce, validateWatches } from '../src/core.js';

const WATCHES_URL = new URL('../watches.json', import.meta.url);

/** Upstash Redis REST (Vercel Marketplace 에서 연결하면 환경변수가 자동 주입됨) */
function redisStore() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;

  const cmd = async (...args) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
    const json = await res.json();
    if (json.error) throw new Error(`Redis: ${json.error}`);
    return json.result;
  };
  const k = (key) => `movie-notice:${key}`;
  return {
    has: async (key) => (await cmd('EXISTS', k(key))) === 1,
    // 90일 뒤 자동 삭제 (상영일이 지나면 필요 없음)
    mark: async (key) => void (await cmd('SET', k(key), new Date().toISOString(), 'EX', 90 * 86400)),
  };
}

function authorized(req) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const header = req.headers.authorization;
  const query = new URL(req.url, 'http://localhost').searchParams.get('key');
  return header === `Bearer ${secret}` || query === secret;
}

export default async function handler(req, res) {
  if (!authorized(req)) {
    return res.status(401).json({ error: 'unauthorized (CRON_SECRET 확인)' });
  }

  const store = redisStore();
  if (!store) {
    return res.status(500).json({
      error: 'Redis 미설정: Vercel 대시보드 → Storage → Upstash Redis 를 이 프로젝트에 연결하세요.',
    });
  }

  const cfg = {
    requestDelayMs: 300,
    watches: validateWatches(JSON.parse(readFileSync(WATCHES_URL, 'utf8'))),
    notify: {
      desktop: false, // 서버에는 화면이 없음
      ntfy: { topic: process.env.NTFY_TOPIC, server: process.env.NTFY_SERVER },
      telegram: { botToken: process.env.TELEGRAM_BOT_TOKEN, chatId: process.env.TELEGRAM_CHAT_ID },
      discordWebhook: process.env.DISCORD_WEBHOOK_URL,
    },
  };

  const hasChannel = cfg.notify.ntfy.topic || (cfg.notify.telegram.botToken && cfg.notify.telegram.chatId) || cfg.notify.discordWebhook;
  if (!hasChannel) {
    return res.status(500).json({ error: '알림 채널 미설정: NTFY_TOPIC / TELEGRAM_* / DISCORD_WEBHOOK_URL 중 하나를 설정하세요.' });
  }

  const result = await checkOnce(cfg, store);
  res.status(result.errors.length ? 207 : 200).json({ checkedAt: new Date().toISOString(), ...result });
}
