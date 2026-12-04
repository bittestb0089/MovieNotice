// CGV (cgv.co.kr) — 웹사이트가 쓰는 공개 BFF 엔드포인트 사용 (로그인 불필요)
import { UA, fetchJson, matchByName, compactDate, sleep } from './util.js';

const BASE = 'https://cgv.co.kr/api/v1/booking';
const CO_CD = 'A420';
const HEADERS = {
  'User-Agent': UA,
  Accept: 'application/json',
  'Accept-Language': 'ko-KR',
  Referer: 'https://cgv.co.kr/cnm/movieBook',
};

async function get(path, params) {
  const qs = new URLSearchParams({ coCd: CO_CD, ...params }).toString();
  const json = await fetchJson(`${BASE}/${path}?${qs}`, { headers: HEADERS });
  if (json.statusCode !== 0) {
    throw new Error(`CGV ${path} 실패: ${json.statusMessage ?? JSON.stringify(json).slice(0, 200)}`);
  }
  return json.data ?? [];
}

let theaterCache = null;

/** 전체 극장 목록 [{ code, name, region }] */
export async function listTheaters() {
  if (theaterCache) return theaterCache;
  const regions = await get('searchRegnList', {});
  const map = new Map();
  for (const r of regions) {
    for (const s of r.siteList ?? []) {
      if (!map.has(s.siteNo)) map.set(s.siteNo, { code: s.siteNo, name: s.siteNm, region: r.regnGrpNm });
    }
  }
  theaterCache = [...map.values()];
  return theaterCache;
}

/** 현재 예매 가능한 영화 목록 [{ code, name }] — 예매가 열리기 전 영화는 여기 없을 수 있음 */
export async function listMovies() {
  const data = await get('searchAtktTopPostrList', { movNm: '', div: '', attrCd: '' });
  return data.map((m) => ({ code: m.movNo, name: m.movNm }));
}

export async function findTheaters(query) {
  return matchByName(await listTheaters(), query, (t) => t.name);
}

/** 특정 극장에서 해당 영화의 상영(예매 가능) 날짜 목록 -> ["20261224", ...] */
async function screeningDates(movNo, siteNo) {
  const data = await get('searchSiteScnscYmdListByMov', { movNo, siteNo });
  return data.map((d) => d.scnYmd);
}

/** 상영 시간표 (실패해도 알림 자체엔 지장 없도록 빈 배열 반환) */
async function showtimes(movNo, siteNo, ymd) {
  try {
    const data = await get('searchSchByMov', { siteNo, scnYmd: ymd, movNo, rtctlScopCd: '08' });
    return data.map((s) => ({
      start: `${s.scnsrtTm.slice(0, 2)}:${s.scnsrtTm.slice(2)}`,
      screen: s.expoScnsNm ?? s.scnsNm,
      format: s.movkndDsplNm,
      seats: s.frSeatCnt != null ? `${s.frSeatCnt}/${s.stcnt}` : undefined,
    }));
  } catch {
    return [];
  }
}

/**
 * watch: { movie, dates: [iso], cgv: [극장명] }
 * 반환: 열린 항목 [{ chain, theater, movie, date, showtimes, key }]
 */
export async function check(watch, { delayMs = 400 } = {}) {
  const theaterNames = watch.cgv ?? [];
  if (!theaterNames.length) return [];

  const movies = watch.cgvMovieNo
    ? [{ code: String(watch.cgvMovieNo), name: watch.movie }]
    : matchByName(await listMovies(), watch.movie, (m) => m.name);
  if (!movies.length) return []; // 아직 예매 목록에 영화가 없음 = 안 열림

  const found = [];
  for (const tName of theaterNames) {
    const theaters = await findTheaters(tName);
    if (!theaters.length) throw new Error(`CGV 극장을 찾을 수 없습니다: "${tName}" (npm run theaters -- cgv ${tName} 로 검색)`);
    const theater = theaters[0];
    for (const movie of movies) {
      await sleep(delayMs);
      const dates = new Set(await screeningDates(movie.code, theater.code));
      for (const iso of watch.dates) {
        const ymd = compactDate(iso);
        if (!dates.has(ymd)) continue;
        await sleep(delayMs);
        found.push({
          chain: 'CGV',
          theater: theater.name,
          movie: movie.name,
          date: iso,
          showtimes: await showtimes(movie.code, theater.code, ymd),
          url: 'https://cgv.co.kr/cnm/movieBook',
          key: `CGV|${theater.code}|${movie.code}|${iso}`,
        });
      }
    }
  }
  return found;
}
