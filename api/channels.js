// GET  /api/channels — 알림 채널 설정 (비밀 값은 가려서)
// PUT  /api/channels — 채널 설정 저장 (부분 저장)
// POST /api/channels — { action: 'test', channel? } 테스트 알림 / { action: 'telegram-chat-id', botToken? } Chat ID 찾기
import { notifyAll } from '../src/notify.js';
import {
  channelsForDisplay,
  findTelegramChats,
  httpError,
  loadNotifyConfig,
  saveChannels,
  withAuth,
} from '../src/server.js';

export default withAuth(async (req, res) => {
  if (req.method === 'GET') return res.status(200).json(await channelsForDisplay());
  if (req.method === 'PUT') return res.status(200).json(await saveChannels(req.body ?? {}));

  if (req.method === 'POST') {
    const { action, channel, botToken } = req.body ?? {};
    if (action === 'test') {
      if (channel && !['ntfy', 'telegram', 'discord'].includes(channel)) throw httpError(400, '알 수 없는 채널');
      const errors = [];
      const sent = await notifyAll(
        await loadNotifyConfig(channel),
        '예매 알림 테스트',
        '알림이 정상적으로 동작합니다 🎬',
        undefined,
        errors,
      );
      if (!sent) {
        const detail = errors.map((e) => `${e.channel}: ${e.error}`).join(' / ');
        throw httpError(400, detail || '설정된 채널이 없어요.');
      }
      return res.status(200).json({ sent, errors });
    }
    if (action === 'telegram-chat-id') {
      return res.status(200).json({ chats: await findTelegramChats(botToken) });
    }
  }
  throw httpError(405, 'Method not allowed');
});
