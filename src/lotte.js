// 롯데시네마 (lottecinema.co.kr) — 웹사이트가 쓰는 공개 JSON 엔드포인트 사용 (로그인 불필요)
import { UA, fetchJson, matchByName, sleep } from './util.js';

const URL_ = 'https://www.lottecinema.co.kr/LCWS/Ticketing/TicketingData.aspx';

async function call(methodName, params = {}) {
  const body = new FormData();
  body.append(
    'paramList',
    JSON.stringify({ MethodName: methodName, channelType: 'HO', osType: 'W', osVersion: UA, ...params }),
  );
  const json = await fetchJson(URL_, {
    method: 'POST',
    body,
    headers: { 'User-Agent': UA, Referer: 'https://www.lottecinema.co.kr/NLCHS/Ticketing' },
  });
  if (String(json.IsOK).toLowerCase() !== 'true') {
    throw new Error(`롯데시네마 ${methodName} 실패: ${json.ResultMessage}`);
  }
  return json;
}

async function ticketingPage() {
  return call('GetTicketingPageTOBE', { memberOnNo: '0' });
}

let theaterCache = null;

/** 전체 극장 목록 [{ code: "1|0001|1016", name, region }] */
export async function listTheaters() {
  if (theaterCache) return theaterCache;
  const page = await ticketingPage();
  const regions = new Map(
    (page.CinemaDivison?.AreaDivisions?.Items ?? []).map((a) => [a.DetailDivisionCode, a.GroupNameKR]),
  );
  // DivisionCode 1 = 지역별 목록 (2 = 특별관 그룹이라 중복)
  theaterCache = (page.Cinemas?.Cinemas?.Items ?? [])
    .filter((c) => c.DivisionCode === 1)
    .map((c) => ({
      code: `${c.DivisionCode}|${c.DetailDivisionCode}|${c.CinemaID}`,
      name: c.CinemaNameKR,
      region: regions.get(c.DetailDivisionCode) ?? '',
    }));
  return theaterCache;
}

/** 현재 예매 가능한 영화 목록 [{ code, name }] */
export async function listMovies() {
  const page = await ticketingPage();
  return (page.Movies?.Movies?.Items ?? [])
    .filter((m) => m.MovieNameKR)
    .map((m) => ({ code: m.RepresentationMovieCode, name: m.MovieNameKR }));
}

export async function findTheaters(query) {
  return matchByName(await listTheaters(), query, (t) => t.name);
}

/** 특정 극장/날짜/영화의 상영 회차 */
async function playSequences(cinemaCode, iso, movieCode) {
  const json = await call('GetPlaySequence', {
    playDate: iso,
    cinemaID: cinemaCode,
    representationMovieCode: movieCode,
  });
  return (json.PlaySeqs?.Items ?? []).filter((s) => s.RepresentationMovieCode === movieCode);
}

/** watch: { movie, dates: [iso], lotte: [극장명] } */
export async function check(watch, { delayMs = 400 } = {}) {
  const theaterNames = watch.lotte ?? [];
  if (!theaterNames.length) return [];

  const movies = watch.lotteMovieCode
    ? [{ code: String(watch.lotteMovieCode), name: watch.movie }]
    : matchByName(await listMovies(), watch.movie, (m) => m.name);
  if (!movies.length) return [];

  const found = [];
  for (const tName of theaterNames) {
    const theaters = await findTheaters(tName);
    if (!theaters.length) throw new Error(`롯데시네마 극장을 찾을 수 없습니다: "${tName}" (npm run theaters -- lotte ${tName} 로 검색)`);
    const theater = theaters[0];
    for (const movie of movies) {
      for (const iso of watch.dates) {
        await sleep(delayMs);
        const seqs = await playSequences(theater.code, iso, movie.code);
        if (!seqs.length) continue;
        found.push({
          chain: '롯데시네마',
          theater: theater.name,
          movie: seqs[0].MovieNameKR || movie.name,
          date: iso,
          showtimes: seqs.map((s) => ({
            start: s.StartTime,
            screen: s.ScreenNameKR ?? s.BrandNm_KR,
            format: s.FilmNameKR,
            seats: s.TotalSeatCount != null ? `${s.BookingSeatCount}/${s.TotalSeatCount}` : undefined,
          })),
          url: 'https://www.lottecinema.co.kr/NLCHS/Ticketing',
          key: `LOTTE|${theater.code}|${movie.code}|${iso}`,
        });
      }
    }
  }
  return found;
}
