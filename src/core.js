// 로컬 CLI 와 Vercel 함수가 함께 쓰는 핵심 로직
import * as cgv from './cgv.js';
import * as lotte from './lotte.js';
import { notifyAll } from './notify.js';
import { log, toIsoDate, todayIso } from './util.js';

export const CHAINS = { cgv, lotte };

/** watches 배열 검증 + 날짜 정규화 */
export function validateWatches(watches, { allowEmpty = false } = {}) {
  if (!Array.isArray(watches) || (!allowEmpty && !watches.length)) throw new Error('watches 가 비어 있습니다.');
  return watches.map((w) => {
    if (!w.movie) throw new Error('watches 항목에 movie 가 필요합니다.');
    if (!Array.isArray(w.dates) || !w.dates.length) throw new Error(`"${w.movie}": dates 가 필요합니다.`);
    if (!(w.cgv?.length || w.lotte?.length)) throw new Error(`"${w.movie}": cgv 또는 lotte 극장을 하나 이상 지정하세요.`);
    return { ...w, dates: w.dates.map(toIsoDate) };
  });
}

export function formatBody(hit) {
  const times = [...hit.showtimes]
    .sort((a, b) => a.start.localeCompare(b.start))
    .slice(0, 8)
    .map((s) => `${s.start} ${s.screen ?? ''}${s.format ? ` (${s.format})` : ''}`.trim())
    .join('\n');
  const more = hit.showtimes.length > 8 ? `\n…외 ${hit.showtimes.length - 8}회` : '';
  return `${hit.chain} ${hit.theater} · ${hit.date}\n${times || '상영 시간표 확인 필요'}${more}\n${hit.url}`;
}

/**
 * 한 번 조회하고 새로 열린 예매를 알림.
 * store: { has(key): Promise<boolean>, mark(key): Promise<void> } — 이미 알린 항목 기록
 * 반환: { notified: [...], errors: [...] }
 */
export async function checkOnce(cfg, store) {
  const today = todayIso();
  const notified = [];
  const errors = [];

  for (const watch of cfg.watches) {
    if (watch.enabled === false) continue;
    const active = { ...watch, dates: watch.dates.filter((d) => d >= today) };
    if (!active.dates.length) continue; // 지난 날짜만 남은 항목은 건너뜀

    for (const [name, mod] of Object.entries(CHAINS)) {
      if (!active[name]?.length) continue;
      let hits;
      try {
        hits = await mod.check(active, { delayMs: cfg.requestDelayMs ?? 400 });
      } catch (e) {
        log(`❌ ${name} 조회 실패 (${watch.movie}): ${e.message}`);
        errors.push({ chain: name, movie: watch.movie, error: e.message });
        continue;
      }
      for (const hit of hits) {
        if (await store.has(hit.key)) continue;
        const title = `예매 오픈! ${hit.movie}`;
        const body = formatBody(hit);
        log(`🎉 ${title}\n${body}`);
        const sent = await notifyAll(cfg.notify, title, body, hit.url);
        if (sent > 0) await store.mark(hit.key, hit);
        notified.push({ key: hit.key, movie: hit.movie, theater: hit.theater, date: hit.date, sent });
      }
    }
  }
  return { notified, errors };
}
