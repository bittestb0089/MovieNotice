// GET /api/check — Vercel Cron 또는 외부 스케줄러가 주기적으로 호출. 한 번 조회하고 새로 열린 예매를 알림.
import { checkOnce, validateWatches } from '../src/core.js';
import { channelStatus, httpError, loadNotifyConfig, loadWatches, redisStore, withAuth } from '../src/server.js';

export default withAuth(async (req, res) => {
  const store = redisStore();
  if (!Object.values(await channelStatus()).some(Boolean)) {
    throw httpError(500, '알림 채널이 없어요. 사이트의 "알림 채널" 설정에서 하나 이상 등록하세요.');
  }
  const cfg = {
    requestDelayMs: 300,
    watches: validateWatches(await loadWatches(), { allowEmpty: true }),
    notify: await loadNotifyConfig(),
  };
  const result = await checkOnce(cfg, store);
  res.status(200).json({ checkedAt: new Date().toISOString(), ...result });
});
