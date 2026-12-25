# Krikbuzz Live 🏏

A real-time cricket match centre that a fan keeps open through a match: the live score updates within a second for everyone, ball-by-ball AI commentary, over-by-over predictions with a live leaderboard, moderated fan chat, and **Ask the match**, which answers only from recorded data.

**Live demo:** https://129-203-85-164.sslip.io · **Architecture:** [ARCHITECTURE.md](ARCHITECTURE.md)

![Live view on a desktop](docs/desktop.png)

![Live, Scorecard, Predict and Ask on a phone](docs/phone.png)

**Two-minute tour**

1. Open the live demo. A ball is bowled every 2.5 seconds, all day; the match is simulated.
2. Tap **Sign in**, then **Fan**, and predict the next over. It is scored when the over ends.
3. In **Ask**, try "Who is the top scorer?", then "Who won the 2011 World Cup?" to see it refuse.
4. Turn off your connection for 20 seconds and turn it on again: the missed balls fill in, in order.
5. Sign in as **Admin** in a second window: the simulator controls change the match for everyone.

| | |
|---|---|
| Frontend | React 19 + Vite, mobile-first PWA (offline scorecard, wicket push, voice Ask) |
| Backend | Node.js 22, Express 5, `ws` WebSockets |
| Data | PostgreSQL (PGlite, i.e. Postgres in WASM, for local dev and tests), optional Redis pub/sub |
| AI | Any OpenAI-compatible LLM (default: Groq `gpt-oss-20b`, then `gpt-oss-120b`, then an optional second provider) with a number-grounding guardrail |

---

## Feature status

| # | Requirement | Status | Where |
|---|---|---|---|
| M1 | Sign up / log in, `fan` and `admin` roles enforced on the server | ✅ | `server/src/auth/`, `routes/auth.js` |
| M2 | Every delivery stored with a seq; runs, wickets, legal-ball overs, run rate correct to the ball | ✅ | `services/balls.js`, `shared/cricket.js` |
| M3 | WebSocket fan-out under 1 s; reconnect with `since` gets every missed ball in order before live ones | ✅ | `realtime/hub.js`, `web/src/hooks/useMatch.js` |
| M4 | Predict next over (0-5 / 6-10 / 11+), locked at over start, one per fan per over, scored 10/3, live leaderboard | ✅ | `services/predictions.js` |
| M5 | Realtime chat, 5 msgs / 10 s rate limit (429), AI moderation (422) | ✅ | `routes/matches.js`, `ai/moderation.js` |
| M6a | One line of AI commentary per ball from ball data only, never blocking the feed | ✅ (needs an LLM key; see [how it fits a free quota](#ai-commentary-on-a-free-quota)) | `ai/commentary.js`, `ai/lineBank.js` |
| M6b | Ask the match: grounded answers, never invents numbers, refuses otherwise | ✅ | `ai/ask.js`, `ai/facts.js`, `ai/grounding.js` |
| M7 | Responsive mobile UI; loading, empty and error states; keyboard + screen reader basics | ✅ | `web/src/` |
| G1 | WebSocket hub across 2 instances with Redis pub/sub | ✅ | `realtime/bus.js`, `docker-compose.yml` |
| G2 | AI innings summary with 3 highlights when an innings ends | ✅ | `ai/summary.js` |
| Bonus | Push notifications for wickets (Web Push / VAPID) | ✅ (on in the live demo; needs VAPID keys) | `push/webpush.js`, `web/public/sw.js` |
| Bonus | PWA that works offline for the scorecard | ✅ | `web/public/sw.js`, `useMatch.js` snapshot |
| Bonus | Voice "Ask the match" (speech in, optional speech out) | ✅ (Chrome/Edge/Safari) | `web/src/components/Ask.jsx` |

Engineering: 65 automated tests (unit + contract + realtime), a 50-client WebSocket load-test script, GitHub Actions CI, Dockerfile, a 2-instance compose file.

---

## Test logins

| Role | Email | Password |
|---|---|---|
| Admin | `admin@krikbuzz.live` | `Admin@12345` |
| Fan | `fan@krikbuzz.live` | `Fan@12345` |

These are demo accounts seeded on boot (`SEED_DEMO_USERS=true`). Anyone can also sign up; signup always creates a **fan**, who can delete the account again on the `/privacy` page. The sign-in dialog has one-tap buttons for both demo accounts.

---

## Quick start (local)

Requirements: **Node.js 20+**. No database, Redis or API key needed: locally the server uses embedded Postgres (PGlite) and deterministic AI fallbacks.

```bash
npm install
npm run build     # builds the React app into web/dist
npm start         # API + WebSocket + UI on http://localhost:8080
```

Development with hot reload (two terminals):

```bash
npm run dev:server   # http://localhost:8080 (auto-restarts on change)
npm run dev:web      # http://localhost:5173 (proxies /api and /ws to :8080)
```

To enable real LLM output, copy `.env.example` to `.env` and set `LLM_API_KEY` (a free key from console.groq.com works).

### AI commentary on a free quota

The demo bowls about 34,500 balls a day and a free LLM key allows a few hundred calls, so one call per ball is impossible. Instead:

- Two calls write about ten short lines for each kind of ball (dot, single, four, six, wide...). The lines hold placeholders for the batter and bowler, never numbers. The server fills in the names from the ball itself.
- A wicket while someone is watching gets its own live LLM line.
- Lines are rewritten every 12 hours, and only if the match is being watched.
- With no key, or if the quota runs out, a template line is used. The feed never waits.

### Environment variables

See [`.env.example`](.env.example) for the full list. The important ones:

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | empty → PGlite | Postgres connection string (production) |
| `JWT_SECRET` | dev value | **Required in production** |
| `REDIS_URL` | empty → in-process bus | Enables cross-instance fan-out and shared rate limits (G1) |
| `RUN_SIMULATOR` | `true` | Set `true` on exactly one instance |
| `BALL_INTERVAL_MS` | `2500` | Ball every 2.5 s (capped at 3 s) |
| `OVERS_PER_INNINGS` | `5` | Short games so the demo loops through innings, results and summaries quickly |
| `LLM_API_KEY` / `LLM_BASE_URL` / `LLM_MODEL` | Groq | Any OpenAI-compatible endpoint; `LLM_MODEL` is a comma-separated list tried in order |
| `LLM_WRITER_MODEL` | `openai/gpt-oss-120b` | The model tried first for commentary |
| `LLM_FALLBACK_API_KEY` | empty | Optional second provider (Google AI Studio by default) |
| `LLM_DAILY_CALLS` | `200` | Daily cap on LLM calls, shared out between the features |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | empty | Wicket push notifications (`npx web-push generate-vapid-keys`) |

---

## API contract

Bearer token auth: `Authorization: Bearer <token>`. Errors always look like `{ "error": { "code", "message", "details?" } }`.

| Method | Path | Auth | Body → Response |
|---|---|---|---|
| GET | `/api/health` | | → `{ "status": "ok" }` |
| POST | `/api/auth/signup` | | `{email, password, name}` → `201 { token, user }` (409 if the email exists) |
| POST | `/api/auth/login` | | `{email, password}` → `{ token, user }` (401 on bad credentials) |
| GET | `/api/auth/me` | fan | → `{ user }` |
| DELETE | `/api/auth/me` | fan | → `{ ok: true }`: deletes the account, its predictions and chat messages (403 for the demo accounts) |
| GET | `/api/matches` | | → `{ matches: [...] }` |
| GET | `/api/matches/:id` | | → summary: all balls of the current game, `nextPrediction`, innings summaries |
| GET | `/api/matches/:id/balls?since=<seq>` | | → `{ balls: [...], nextSince, hasMore }`, every ball after `seq`, paged at 2,000. `since=0` (or none) gives the latest 500, up to now |
| POST | `/api/matches/:id/predictions` | fan | `{innings, over, bucket}` → `201 { prediction }`; 409 `ALREADY_PREDICTED` / `PREDICTION_LOCKED` |
| GET | `/api/matches/:id/predictions/me` | fan | → `{ predictions }` |
| GET | `/api/matches/:id/leaderboard` | | → `{ leaderboard: [{rank, userId, name, points, exact, played}] }` |
| GET | `/api/matches/:id/chat` | | → `{ messages }` (last 50) |
| POST | `/api/matches/:id/chat` | fan | `{text}` → `201 { message }`; 422 blocked by moderation; 429 rate limited |
| POST | `/api/matches/:id/ask` | optional | `{question}` → `{ answer, source: "ai"\|"data"\|"refusal", asOfSeq }` |
| POST | `/api/matches/:id/simulate` | **admin** | `{action: "step"\|"pause"\|"resume"\|"speed", intervalMs?}` → simulator status |
| GET | `/api/metrics` | | Instance, socket count, LLM stats, simulator status |

**Conventions:**
- `over` is 1-based (the first over is over 1).
- `innings` is a match-wide counter: the demo match loops forever, so game *N* is innings *2N-1* and *2N*. A prediction may also send `innings: 1` or `2` (innings within the current game); the server maps it to the global number.
- `since=0` means "I have seen nothing yet". The match never ends, so REST and WebSocket both answer with the latest 500 balls instead of the whole history. Any other `since` gets every later ball. To page through everything from ball 1, add a limit: `?since=0&limit=2000`, then follow `nextSince`.
- `nextPrediction` in the match summary always names an over that is still open.

### WebSocket: `/ws?matchId=<id>&since=<seq>`

Server → client messages:

| `type` | When | Payload |
|---|---|---|
| `hello` | On connect | `matchId`, `since`, `serverTime` |
| `ball` | Every delivery (replayed balls first, then live) | `seq` (increasing integer), `innings`, `over`, `batter`, `bowler`, `batRuns`, `extras`, `extraType`, `isWicket`, `event`, `score {runs, wickets, overs, runRate}`, `commentary`... |
| `replay_complete` | After every missed ball has been sent | `lastSeq` |
| `commentary` | AI line ready for a ball | `seq`, `text`, `source` |
| `over_result` | An over ended and predictions were scored | `innings`, `over`, `runs`, `bucket`, `leaderboard` |
| `innings_summary` | An innings ended (G2) | `headline`, `highlights[3]`, `source` |
| `chat` | A message passed moderation | `message` |

Without `since` the client gets live events only; with `since=0` it gets the latest 500 balls first. The client may send `{"type":"ping"}` and receives a `pong`. It may also send `{"type":"visibility","visible":false}` when its tab is hidden: the feed goes on, but no AI calls are spent on it.

```bash
# Try it
curl localhost:8080/api/health
curl "localhost:8080/api/matches/demo/balls?since=0&limit=5"
npx wscat -c "ws://localhost:8080/ws?matchId=demo&since=0"
```

---

## Tests

```bash
npm test            # 65 tests: unit, API contract, realtime (in-memory Postgres, ~20 s)
npm run loadtest    # 50 WebSocket clients against localhost:8080 for 30 s
node server/scripts/ws-load-test.js https://129-203-85-164.sslip.io 50 30   # against the deployed app
```

| Suite | Covers |
|---|---|
| `cricket.test.js` | Buckets, 10/3/0 points, legal-ball overs, run rate, over locking, wides vs no-balls in the scorecard |
| `engine.test.js` | 6 legal balls per over, running score equals rebuilt scorecard, innings/game endings, bowler rotation |
| `ai.test.js` | Grounding rejects invented numbers and names, ties name everyone, moderation (leetspeak, Hindi abuse, threats), grounded rule answers, commentary fallback, G2 summary |
| `llm.test.js` | Model and provider fallback, daily caps, reusable commentary lines: placeholders only, filled from the ball |
| `push.test.js` | Wicket alerts accept real browser push services only |
| `api.test.js` | Every contract endpoint, 401 vs 403, concurrent duplicate predictions (exactly one 201), lock at over start, scoring + leaderboard, chat 422/429, Ask grounding and refusals, WebSocket replay during live play, **50 clients < 1 s** |

---

## Deploying (must stay up until 31 Jan)

The app needs an **always-on Node process**: WebSockets plus a simulator that loops forever. That rules out serverless (Vercel/Netlify functions) and free tiers that sleep.

**Oracle Cloud Always Free VM (used for the live demo):** `docker-compose.prod.yml` runs Caddy (automatic HTTPS), two app instances, Redis and Postgres on one server, so G1 is live too.

1. Create an Ubuntu 24.04 VM with a public IPv4 address. In its subnet's security list, allow inbound TCP **80** and **443** from `0.0.0.0/0`.
2. On the server:

   ```bash
   git clone https://github.com/digicbyte-0844/krikbuzz-live.git && cd krikbuzz-live
   bash deploy/setup.sh                      # https://<public-ip>.sslip.io
   # or, with your own domain already pointing at the server:
   bash deploy/setup.sh match.example.com
   ```

   The script installs Docker, generates the secrets into `.env.production` (never committed), starts everything and adds a daily database backup (last 3 kept in `backups/`).
3. Optional: put `LLM_API_KEY` and the VAPID keys in `.env.production` and run the script again.
4. Update after new commits: `git pull && bash deploy/setup.sh`.

   On a 1 GB server the build is slow. Build on your own machine and send the image instead:

   ```bash
   docker build --platform linux/amd64 -t krikbuzz-live .
   docker save krikbuzz-live | gzip | ssh ubuntu@<server> 'gunzip | sudo docker load'
   ssh ubuntu@<server> 'cd krikbuzz-live && git pull && SKIP_BUILD=1 bash deploy/setup.sh'
   ```

**Railway / Render (paid):** both build the `Dockerfile`. Set `NODE_ENV=production`, `DATABASE_URL`, a long random `JWT_SECRET` and the health check path `/api/health`. `render.yaml` is a ready blueprint; use the *starter* instance, because the free one sleeps.

**Two instances + Redis (G1), locally:**

```bash
docker compose up --build
# load balancer :8080 → app1 (runs simulator) + app2 (receives balls via Redis)
curl localhost:8082/api/metrics   # app2: simulator not here, yet its sockets get every ball
```

---

## Project structure

```
krikbuzz-live/
├── shared/cricket.js          # cricket rules shared by server and browser
├── server/
│   ├── src/
│   │   ├── app.js             # composition root
│   │   ├── auth/              # JWT + role middleware
│   │   ├── realtime/          # event bus (local/Redis) + WebSocket hub
│   │   ├── simulator/         # pure engine + transactional runner
│   │   ├── services/          # balls, matches, predictions, chat, users
│   │   ├── ai/                # llm, grounding, commentary, lineBank, ask, moderation, summary
│   │   ├── routes/            # HTTP contract
│   │   └── db/schema.sql
│   ├── test/                  # node:test suites
│   └── scripts/ws-load-test.js
├── web/                       # React PWA
│   ├── src/hooks/useMatch.js  # REST + WebSocket + reconnect
│   ├── src/components/
│   └── public/sw.js           # offline + push
├── deploy/                    # server setup, backup, Caddy and nginx config
├── Dockerfile · docker-compose.yml · docker-compose.prod.yml · render.yaml
├── README.md · ARCHITECTURE.md
```

---

## AI usage log

> Round 2 allows any AI tool, but I must understand every line I ship. This log records what was AI-assisted and how I checked it.

| Date | Tool | What it helped with | How I verified / what I changed |
|---|---|---|---|
| 21 Dec | Claude Code (Claude Opus 5.5) | Initial scaffold of the server, simulator, realtime hub, AI layer, React UI, tests and docs from my problem statement | Ran all 42 tests, ran the app locally, tested sign-in, prediction scoring, chat moderation and Ask in the browser |
| 23 Dec | Claude Code (Claude Opus 5.6) | Oracle server deployment (`docker-compose.prod.yml`, `deploy/`), rate-limit and innings-mapping fixes | Ran the two-server stack in Docker: 50-client load test, 29 contract checks, restart and backup restore |
| 23 Dec | Claude Code (Claude Opus 5.6) | Restricted push subscriptions to browser push services (SSRF), added a rate limit and timeout | 2 new tests; subscribed in Edge on the live site and received a real wicket alert |
| 23 Dec | Claude Code (Claude Opus 5.6) | Made the AI fit a free quota: reusable commentary lines, daily caps, fallback models | 8 new tests with a fake LLM |
| 23 Dec | Claude Code (Claude Opus 5.6) | Redesigned the whole interface for phone and desktop (two designs compared), added the run chart | axe accessibility check on 5 screens × 4 widths × light and dark, tab arrow keys, screenshots |
| 23 Dec | Claude Code (Claude Opus 5.6) | Accuracy pass: commentary may not invent catchers or shots, Ask names every tied player and refuses unknown names and topics, `since=0` gives the latest balls, reconnecting fans also get missed chat | 10 new tests; asked the live AI about real ties; cut the connection in a real browser and compared |
| 23 Dec | Claude Code (Claude Opus 5.6) | Error pages, privacy policy, terms, account deletion | 1 new test; checked every statement against the code; axe check on phone and desktop sizes |
| 24 Dec | Claude Code (Claude Opus 5.6) | Stricter filter and prompt for commentary lines, AI budget split per feature, app icons, link preview, README tour | All 65 tests; 29 contract checks and a 50-client load test on the live site; offline check |
| 25 Dec | Claude Code (Claude Opus 5.6) | Final check of the live server, no code changes | Restarted the server: the site came back by itself in about 90 seconds with no gap in the ball numbers |

Runtime AI inside the product:

| Feature | Model | Guardrail |
|---|---|---|
| Ball commentary | `LLM_WRITER_MODEL` (default Groq gpt-oss-120b), then `LLM_MODEL` | Reusable lines may not contain numbers or names, only placeholders filled from the ball; live wicket lines get no numbers and pass the same filter (no invented catcher, shot or fielder); template fallback |
| Ask the match | `LLM_MODEL` (default Groq gpt-oss-20b) | Facts-only prompt, `NOT_IN_DATA` escape, number, name and tie checks, deterministic rule fallback, explicit refusals |
| Chat moderation | same | Keyword layer first; LLM verdict as JSON; fails open to the keyword verdict |
| Innings summary (G2) | same | Highlights chosen deterministically; LLM may only reword; grounding check |

---

## What I'd do next

1. Serve replays from an in-memory ring buffer to survive reconnect storms (see ARCHITECTURE §5).
2. Shard chat rooms and move predictions and the leaderboard to Redis for 100k-fan bursts.
3. Add a second live match fed by a real data provider behind the same ball contract.
