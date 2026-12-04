// GET /api/catalog — 설정 화면용: 두 극장의 전체 극장 목록 + 현재 예매 중인 영화 목록
import * as cgv from '../src/cgv.js';
import * as lotte from '../src/lotte.js';
import { withAuth } from '../src/server.js';

const safe = (p) => p.catch((e) => ({ error: e.message }));

export default withAuth(async (req, res) => {
  const [cgvTheaters, cgvMovies, lotteTheaters, lotteMovies] = await Promise.all([
    safe(cgv.listTheaters()),
    safe(cgv.listMovies()),
    safe(lotte.listTheaters()),
    safe(lotte.listMovies()),
  ]);
  res.status(200).json({
    cgv: { theaters: cgvTheaters, movies: cgvMovies },
    lotte: { theaters: lotteTheaters, movies: lotteMovies },
  });
});
