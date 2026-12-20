# 하루에이전트 (Fullstack Starter)

모바일·태블릿 최적화 **대화형 AI 타임 코치**와 **Google 캘린더 양방향 연동**, **아침/저녁/주간/월간 자동 브리핑 스케줄러**를 한 번에 묶은 스타터 프로젝트입니다.

## 폴더 구조

- `server.js` — Express 서버, Google OAuth, Calendar API 라우트, Gemini AI 코치 라우트, 자동 크론 스케줄
- `lib/googleCalendar.js` — Google OAuth2 토큰 갱신 및 캘린더 일정 읽기/생성/수정
- `lib/aiCoach.js` — Gemini REST API 기반 아침 브리핑 · 대안 제안 · 하루 회고 · 리포트 프롬프트(JSON 액션 응답)
- `lib/store.js` — 경량 JSON 저장소(`data/store.json`). 실운영 시 Supabase / PostgreSQL로 이 파일만 교체하면 됩니다.
- `public/index.html` — 모바일·태블릿 반응형 하루에이전트 UI
- `public/manifest.json`, `public/sw.js` — 휴대폰·태블릿 홈 화면 설치(PWA) 지원

## 1. 로컬 실행

Node.js 20 이상이 필요합니다.

```bash
npm install
cp .env.example .env
# .env 파일에 GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GEMINI_API_KEY 입력
npm run dev
```

브라우저에서 `http://localhost:3000`을 열고, Google 연동을 시작하려면 `http://localhost:3000/auth/google`로 접속하세요.

## 2. Google Cloud 설정

1. Google Cloud Console에서 새 프로젝트 생성 → **Google Calendar API** 사용 설정
2. **OAuth 동의 화면** 설정 (개인용이면 테스트 사용자에 본인 Gmail 추가)
3. **사용자 인증 정보 → OAuth 클라이언트 ID (웹 애플리케이션)** 생성
4. 승인된 리디렉션 URI에 아래 주소 등록:
   - 로컬: `http://localhost:3000/auth/google/callback`
   - 배포 후: `https://내도메인/auth/google/callback`

## 3. 자동 브리핑 · 리포트 스케줄 (KST 기준)

`server.js`에 아래 4개 스케줄이 기본 등록되어 있습니다.

| 주기 | 시간 | 동작 |
| --- | --- | --- |
| 매일 아침 | `07:30` | 오늘 일정 & 빈 시간 요약, 계획 질문 |
| 매일 밤 | `21:30` | 완료/미완료 확인, 내일로 미루기 제안 |
| 매주 일요일 | `21:00` | 주간 시간 분포, 목표 달성률, 반성 & 새 목표 |
| 매월 말일 | `21:00` | 월간 결산 리포트 & 다음 달 목표 제안 |

외부 크론(GitHub Actions, Cloud Scheduler 등)에서 호출할 때는 `Authorization: Bearer <CRON_SECRET>` 헤더와 함께 `POST /api/cron/morning` (`evening`, `weekly`, `monthly`)을 호출하면 됩니다.

## 4. 배포 추천 (저비용·간편)

- **Railway / Render / Cloud Run**: 상시 실행 컨테이너에 올려두면 `node-cron`이 바로 동작합니다.
- **PWA 설치**: 배포된 `https://` 주소를 아이폰 Safari(공유 → 홈 화면에 추가) 또는 안드로이드 Chrome(앱 설치)으로 추가하면 일반 앱처럼 바로 열 수 있습니다.
- **알림 수신**: `.env`의 `NOTIFY_WEBHOOK_URL`에 슬랙/디스코드 웹훅 주소를 넣으면 아침·저녁 브리핑이 휴대폰 알림으로 바로 도착합니다.

## 5. 운영 시 체크리스트

- 현재 `lib/store.js`는 단일 사용자용 로컬 JSON 저장소입니다. 다중 사용자 서비스나 서버리스 환경으로 확장할 때는 **Supabase / PostgreSQL**로 교체하고, 토큰을 암호화해 저장하세요.
- `public/index.html`은 현재 미리보기용 로컬 상태 기반 UI가 포함되어 있습니다. 백엔드와 연결하려면 `loadState()` / `saveState()`와 `handleCoachUserInput()` 부분을 `/api/calendar/events`, `/api/coach`, `/api/coach/apply` 호출로 전환하면 됩니다.
