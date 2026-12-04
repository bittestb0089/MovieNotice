import { spawn } from 'node:child_process';
import { log } from './util.js';

const xmlEscape = (s) =>
  String(s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]);

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: 'ignore', windowsHide: true });
    p.on('error', reject);
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} exit ${code}`))));
  });
}

/** OS 데스크톱 알림 (Windows 토스트 / macOS / Linux notify-send) — 별도 설치 불필요 */
async function desktop(title, body) {
  if (process.platform === 'win32') {
    const xml = `<toast scenario="reminder"><visual><binding template="ToastGeneric"><text>${xmlEscape(title)}</text><text>${xmlEscape(body)}</text></binding></visual><actions><action content="확인" arguments="dismiss" activationType="system"/></actions><audio src="ms-winsoundevent:Notification.Looping.Alarm" loop="false"/></toast>`;
    const ps = `
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$xml.LoadXml(@'
${xml}
'@)
$appId = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId).Show([Windows.UI.Notifications.ToastNotification]::new($xml))
`;
    const encoded = Buffer.from(ps, 'utf16le').toString('base64');
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded]);
  } else if (process.platform === 'darwin') {
    const esc = (s) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    await run('osascript', ['-e', `display notification "${esc(body)}" with title "${esc(title)}" sound name "Glass"`]);
  } else {
    await run('notify-send', ['-u', 'critical', title, body]);
  }
}

/** ntfy.sh — 휴대폰에 ntfy 앱 설치 후 같은 토픽 구독하면 푸시 수신 (가입 불필요) */
async function ntfy(cfg, title, body, url) {
  const server = (cfg.server || 'https://ntfy.sh').replace(/\/$/, '');
  const res = await fetch(`${server}/${encodeURIComponent(cfg.topic)}`, {
    method: 'POST',
    body,
    headers: {
      // HTTP 헤더는 ASCII만 가능 -> RFC 2047 인코딩
      Title: `=?UTF-8?B?${Buffer.from(title).toString('base64')}?=`,
      Priority: 'urgent',
      Tags: 'movie_camera',
      ...(url ? { Click: url } : {}),
    },
  });
  if (!res.ok) throw new Error(`ntfy HTTP ${res.status}`);
}

async function telegram(cfg, title, body) {
  const res = await fetch(`https://api.telegram.org/bot${cfg.botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: cfg.chatId, text: `🎬 ${title}\n\n${body}`, disable_web_page_preview: true }),
  });
  if (!res.ok) throw new Error(`Telegram HTTP ${res.status}: ${await res.text()}`);
}

async function discord(webhookUrl, title, body) {
  const res = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content: `🎬 **${title}**\n${body}`.slice(0, 2000) }),
  });
  if (!res.ok) throw new Error(`Discord HTTP ${res.status}`);
}

/**
 * 설정된 모든 채널로 발송. 한 채널이 실패해도 나머지는 보냄.
 * 반환: 성공한 채널 수 (errors 배열을 넘기면 실패 내역을 채워 줌)
 */
export async function notifyAll(notifyCfg = {}, title, body, url, errors = []) {
  const jobs = [];
  if (notifyCfg.desktop !== false) jobs.push(['desktop', () => desktop(title, body)]);
  if (notifyCfg.ntfy?.topic) jobs.push(['ntfy', () => ntfy(notifyCfg.ntfy, title, body, url)]);
  if (notifyCfg.telegram?.botToken && notifyCfg.telegram?.chatId)
    jobs.push(['telegram', () => telegram(notifyCfg.telegram, title, body)]);
  if (notifyCfg.discordWebhook) jobs.push(['discord', () => discord(notifyCfg.discordWebhook, title, body)]);

  let ok = 0;
  for (const [name, fn] of jobs) {
    try {
      await fn();
      ok++;
    } catch (e) {
      log(`⚠️ 알림 실패 (${name}): ${e.message}`);
      errors.push({ channel: name, error: e.message });
    }
  }
  return ok;
}
