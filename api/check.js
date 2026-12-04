// GET /api/check — Vercel Cron 또는 외부 스케줄러가 주기적으로 호출. 한 번 조회하고 새로 열린 예매를 알림.
import { checkOnce, validateWatches } from '../src/core.js';
import { channelStatus, httpError, loadWatches, notifyConfigFromEnv, redisStore, withAuth } from '../src/server.js';

export default withAuth(async (req, res) => {
  const store = redisStore();
  if (!Object.values(channelStatus()).some(Boolean)) {
    throw httpError(500, '알림 채널 미설정: NTFY_TOPIC / TELEGRAM_* / DISCORD_WEBHOOK_URL 중 하나를 설정하세요.');
  }
  const cfg = {
    requestDelayMs: 300,
    watches: validateWatches(await loadWatches(), { allowEmpty: true }),
    notify: notifyConfigFromEnv(),
  };
  const result = await checkOnce(cfg, store);
  res.status(200).json({ checkedAt: new Date().toISOString(), ...result });
});
