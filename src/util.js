export const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 공백/기호/대소문자 차이를 무시하고 비교하기 위한 정규화 ("듄: 파트 3" == "듄-파트3") */
export const normalize = (s) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[\s\-_:;,.·'"‘’“”!?()[\]{}<>│|/\\~]/g, '');

/**
 * 목록에서 이름으로 항목 찾기.
 * 정규화 후 완전히 같은 것이 있으면 그것만, 없으면 "포함"하는 것 전부 반환.
 */
export function matchByName(items, query, getName) {
  const q = normalize(query);
  if (!q) return [];
  const exact = items.filter((it) => normalize(getName(it)) === q);
  if (exact.length) return exact;
  return items.filter((it) => normalize(getName(it)).includes(q));
}

/** "2026-12-24" | "20261224" | "2026.12.24" -> "2026-12-24" */
export function toIsoDate(d) {
  const digits = String(d).replace(/\D/g, '');
  const iso = `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
  const parsed = new Date(`${iso}T00:00:00Z`);
  const valid = digits.length === 8 && !isNaN(parsed) && parsed.toISOString().slice(0, 10) === iso;
  if (!valid) throw new Error(`날짜 형식이 올바르지 않습니다: ${d} (예: 2026-12-24)`);
  return iso;
}

export const compactDate = (iso) => iso.replace(/-/g, '');

export function todayIso() {
  // 한국 시간 기준 오늘
  const kst = new Date(Date.now() + 9 * 3600 * 1000);
  return kst.toISOString().slice(0, 10);
}

export function log(...args) {
  const t = new Date().toLocaleString('ko-KR', { hour12: false });
  console.log(`[${t}]`, ...args);
}

export async function fetchJson(url, options = {}, { retries = 2, timeoutMs = 15000 } = {}) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
      const text = await res.text();
      if (!res.ok) throw new Error(`HTTP ${res.status} ${url}: ${text.slice(0, 200)}`);
      try {
        return JSON.parse(text);
      } catch {
        throw new Error(`JSON 아님 (${url}): ${text.slice(0, 200)}`);
      }
    } catch (e) {
      lastErr = e;
      if (i < retries) await sleep(1500 * (i + 1));
    }
  }
  throw lastErr;
}
