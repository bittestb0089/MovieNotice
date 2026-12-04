# MovieNotice — CGV / 롯데시네마 예매 오픈 알리미

지정한 **영화 + 날짜 + 극장**의 예매가 열리면 알림을 보냅니다.
Node.js 20 이상만 있으면 되고, 따로 설치할 패키지는 없습니다.

## 빠른 시작

```bash
copy config.example.json config.json   # 설정 파일 만들기 (이미 있으면 생략)
npm run theaters -- cgv 용산            # 극장 이름 확인
npm run theaters -- lotte 월드
npm run test-notify                     # 알림 테스트
npm start                               # 감시 시작 (Ctrl+C로 종료)
```

## config.json

```json
{
  "intervalMinutes": 5,
  "notify": {
    "desktop": true,
    "ntfy": { "topic": "my-secret-movie-topic-1234" },
    "telegram": { "botToken": "", "chatId": "" },
    "discordWebhook": ""
  },
  "watches": [
    {
      "movie": "어벤져스 둠스데이",
      "dates": ["2026-12-24", "2026-12-25"],
      "cgv": ["용산아이파크몰", "강남"],
      "lotte": ["월드타워"]
    }
  ]
}
```

| 항목 | 설명 |
|---|---|
| `movie` | 영화 제목 일부. 띄어쓰기와 기호는 무시하고 비교합니다 (`듄 파트3` = `듄-파트 3`). 여러 편이 걸리면 전부 감시합니다 (예: 일반 / 특별관 버전). |
| `dates` | 감시할 상영 날짜. 지난 날짜는 자동으로 건너뜁니다. |
| `cgv` / `lotte` | 극장 이름. 둘 중 하나만 넣어도 됩니다. |
| `cgvMovieNo` / `lotteMovieCode` | (선택) 제목 대신 영화 코드를 직접 지정합니다. `npm run movies`로 확인할 수 있습니다. |
| `intervalMinutes` | 조회 간격(분). 너무 짧게 잡으면 차단될 수 있으니 3~5분을 권장합니다. |

같은 (극장, 영화, 날짜) 조합은 **한 번만** 알립니다. 다시 받고 싶으면 `npm run reset`을 실행하세요.

## 알림 채널

- **desktop**: Windows 토스트 / macOS 알림 / Linux `notify-send`
- **ntfy** (휴대폰 푸시, 가입 불필요): 휴대폰에 [ntfy](https://ntfy.sh) 앱을 설치하고, `topic`에 넣은 이름과 **같은 토픽**을 구독하세요. 토픽 이름을 아는 사람은 누구나 구독할 수 있으니 추측하기 어려운 이름을 쓰세요.
- **telegram**: @BotFather로 봇을 만들고 `botToken`을 넣은 뒤, 봇에게 메시지를 한 번 보내고 `https://api.telegram.org/bot<토큰>/getUpdates`에서 `chat.id`를 확인해 넣으세요.
- **discordWebhook**: 디스코드 채널 설정 → 연동 → 웹후크 URL을 넣으세요.

## PC 켤 때 자동 실행 (Windows)

`Win+R` → `shell:startup` 폴더에 아래 내용으로 `movie-notice.bat` 파일을 만드세요.

```bat
@echo off
cd /d C:\Users\MSI\MovieNotice
start "MovieNotice" /min cmd /c "npm start >> notice.log 2>&1"
```

## Vercel 배포 (PC를 켜 두지 않아도 됨)

GitHub `main`에 push하면 Vercel이 자동으로 배포합니다. 서버에서는 `/api/check`가 한 번 호출될 때마다 한 번 조회합니다.

1. **감시할 영화**는 배포된 사이트(`https://<내프로젝트>.vercel.app`)에 `CRON_SECRET`으로 로그인해서 추가·수정·삭제하세요. 설정은 Redis에 저장되므로 다시 배포할 필요가 없습니다. 사이트에서 한 번도 저장하지 않았다면 [watches.json](watches.json)을 기본값으로 씁니다.
2. **Redis 연결**: Vercel 프로젝트 → Storage → **Upstash Redis** 생성 후 이 프로젝트에 연결하세요. 이미 보낸 알림을 기록해 중복 알림을 막습니다. 환경변수는 자동으로 들어갑니다.
3. **환경변수** (Settings → Environment Variables): `CRON_SECRET`에 아무 긴 랜덤 문자열을 넣으세요 (필수). 바꾼 뒤에는 **Redeploy** 해야 반영됩니다.
4. **알림 채널**: 사이트의 **⚙️ 알림 채널**에서 ntfy, 텔레그램, 디스코드를 등록하고 테스트해 보세요. 텔레그램 Chat ID는 **🔍 자동 찾기**로 채울 수 있습니다.
   - 환경변수(`NTFY_TOPIC`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `DISCORD_WEBHOOK_URL`)로도 넣을 수 있습니다. 웹에서 저장한 값이 있으면 그 값이 우선합니다.
5. **실행 주기**: Vercel **Hobby(무료) 플랜의 Cron은 하루 1번만** 실행됩니다 (`vercel.json`은 매일 09:00 KST로 설정). 5분마다 확인하려면 둘 중 하나를 고르세요.
   - 무료: [cron-job.org](https://cron-job.org)에서 5분 간격 작업을 만들고 URL `https://<내프로젝트>.vercel.app/api/check`, 헤더 `Authorization: Bearer <CRON_SECRET>`을 넣으세요.
   - Pro 플랜: `vercel.json`의 `schedule`을 `*/5 * * * *`로 바꾸세요.
6. 확인: `curl -H "Authorization: Bearer <CRON_SECRET>" https://<내프로젝트>.vercel.app/api/check` → `{"notified":[],"errors":[]}`가 나오면 정상입니다. `errors`에 CGV 차단 메시지가 보이면 Vercel 서버 IP가 막힌 것입니다.

함수는 서울 리전(`icn1`)에서 실행되도록 설정되어 있습니다.

## 동작 방식과 한계

- 두 극장 웹사이트의 예매 페이지가 사용하는 공개 JSON API를 조회합니다. 로그인은 필요 없습니다.
  - CGV: `cgv.co.kr/api/v1/booking/searchSiteScnscYmdListByMov` (극장·영화별 상영일) → 열린 날짜가 있으면 `searchSchByMov`로 시간표 조회
  - 롯데시네마: `LCWS/Ticketing/TicketingData.aspx`의 `GetPlaySequence` (극장·날짜·영화별 회차)
- 공식 API가 아니어서 **사이트가 개편되면 동작이 멈출 수 있습니다.** 조회 실패는 `❌`로 로그에 남습니다.
- CGV는 Cloudflare 봇 차단을 사용합니다. 조회 간격을 너무 짧게 잡으면 막힐 수 있습니다.
- 감시하는 동안 PC가 켜져 있어야 합니다.
