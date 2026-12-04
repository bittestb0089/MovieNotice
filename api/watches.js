// GET /api/watches — 감시 목록 + 알림 채널 상태 + 최근 알림
// PUT /api/watches — 감시 목록 전체 저장 (body: { watches: [...] })
import { channelStatus, httpError, loadWatches, recentLog, saveWatches, withAuth } from '../src/server.js';

export default withAuth(async (req, res) => {
  if (req.method === 'GET') {
    const [watches, log, channels] = await Promise.all([loadWatches(), recentLog(), channelStatus()]);
    return res.status(200).json({ watches, channels, log });
  }
  if (req.method === 'PUT') {
    const watches = await saveWatches(req.body?.watches);
    return res.status(200).json({ watches });
  }
  throw httpError(405, 'Method not allowed');
});
