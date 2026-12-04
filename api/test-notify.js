// POST /api/test-notify — 설정된 채널로 테스트 알림 발송
import { notifyAll } from '../src/notify.js';
import { httpError, notifyConfigFromEnv, withAuth } from '../src/server.js';

export default withAuth(async (req, res) => {
  if (req.method !== 'POST') throw httpError(405, 'Method not allowed');
  const sent = await notifyAll(notifyConfigFromEnv(), '예매 알림 테스트', '알림이 정상적으로 동작합니다 🎬');
  if (!sent) throw httpError(500, '발송된 채널이 없습니다. 환경변수(NTFY_TOPIC 등)를 확인하세요.');
  res.status(200).json({ sent });
});
