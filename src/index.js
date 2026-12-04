#!/usr/bin/env node
// 영화 예매 오픈 알리미 — CGV / 롯데시네마
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { CHAINS, checkOnce, validateWatches } from './core.js';
import { notifyAll } from './notify.js';
import { log, matchByName, sleep } from './util.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG_PATH = process.env.MOVIE_NOTICE_CONFIG || join(ROOT, 'config.json');
const STATE_PATH = join(ROOT, 'state.json');

function loadConfig() {
  if (!existsSync(CONFIG_PATH)) {
    console.error(`설정 파일이 없습니다: ${CONFIG_PATH}\n  copy config.example.json config.json 후 수정하세요.`);
    process.exit(1);
  }
  const cfg = JSON.parse(readFileSync(CONFIG_PATH, 'utf8'));
  return { ...cfg, watches: validateWatches(cfg.watches) };
}

/** 로컬 실행용: state.json 파일에 알림 기록 */
function fileStore() {
  const state = existsSync(STATE_PATH) ? JSON.parse(readFileSync(STATE_PATH, 'utf8')) : { notified: {} };
  return {
    has: async (key) => Boolean(state.notified[key]),
    mark: async (key) => {
      state.notified[key] = new Date().toISOString();
      writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));
    },
  };
}

// ---------- CLI ----------
async function cmdWatch({ once }) {
  const cfg = loadConfig();
  const store = fileStore();
  const intervalMs = Math.max(1, cfg.intervalMinutes ?? 5) * 60_000;

  log(`감시 시작: ${cfg.watches.map((w) => `${w.movie} [${w.dates.join(', ')}]`).join(' / ')}`);
  for (;;) {
    const { notified } = await checkOnce(cfg, store);
    log(notified.length ? `새 예매 오픈 ${notified.length}건 알림` : '새로 열린 예매 없음');
    if (once) return;
    // 서버 부하/차단 방지를 위해 약간의 랜덤 지연 추가
    await sleep(intervalMs + Math.random() * 30_000);
  }
}

async function cmdTheaters(chain, query) {
  const mod = CHAINS[chain];
  if (!mod || !query) return console.log('사용법: npm run theaters -- <cgv|lotte> <극장명 일부>');
  const list = await mod.findTheaters(query);
  if (!list.length) return console.log('검색 결과 없음');
  for (const t of list) console.log(`${t.name}\t(${t.region})\tcode=${t.code}`);
}

async function cmdMovies(chain, query = '') {
  const mods = chain && CHAINS[chain] ? { [chain]: CHAINS[chain] } : CHAINS;
  if (chain && !CHAINS[chain]) query = chain;
  for (const [name, mod] of Object.entries(mods)) {
    const movies = await mod.listMovies();
    const list = query ? matchByName(movies, query, (m) => m.name) : movies;
    console.log(`\n[${name}] 예매 가능 영화 ${list.length}편`);
    for (const m of list) console.log(`  ${m.name}\tcode=${m.code}`);
  }
}

async function cmdTestNotify() {
  const cfg = loadConfig();
  const n = await notifyAll(cfg.notify, '예매 알림 테스트', '알림이 정상적으로 동작합니다 🎬', 'https://cgv.co.kr');
  console.log(n ? `${n}개 채널 발송 성공` : '발송 실패 — 설정을 확인하세요');
}

const [cmd = 'watch', ...rest] = process.argv.slice(2);
const commands = {
  watch: () => cmdWatch({ once: false }),
  once: () => cmdWatch({ once: true }),
  theaters: () => cmdTheaters(rest[0], rest.slice(1).join(' ')),
  movies: () => cmdMovies(rest[0], rest.slice(1).join(' ')),
  'test-notify': cmdTestNotify,
  reset: async () => {
    writeFileSync(STATE_PATH, JSON.stringify({ notified: {} }, null, 2));
    console.log('알림 기록을 초기화했습니다.');
  },
};

if (!commands[cmd]) {
  console.log(`명령: ${Object.keys(commands).join(', ')}`);
  process.exit(1);
}
commands[cmd]().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
