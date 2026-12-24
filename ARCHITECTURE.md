# Krikbuzz Live: Architecture

This file covers the system diagram, the data model, how each hard requirement is guaranteed, and the trade-offs, including what breaks first at 100,000 fans.

## 1. System overview

```mermaid
flowchart LR
  subgraph Browser["Fan's phone (React PWA)"]
    UI[Score hero · Feed · Scorecard<br/>Predict · Chat · Ask]
    SW[Service worker<br/>offline scorecard + push]
  end

  subgraph Node["Node.js instance (Express + ws)"]
    API[REST API<br/>/api/*]
    HUB[WebSocket hub<br/>/ws?matchId&since]
    SIM[Ball simulator<br/>1 ball / 2.5 s]
    AI[AI layer<br/>commentary · ask · moderation · summary]
    BUS[(Event bus)]
  end

  PG[(Postgres<br/>users · balls · predictions<br/>chat · commentary lines)]
  REDIS[(Redis pub/sub<br/>optional, G1)]
  LLM[[LLM<br/>Groq, then a second provider]]

  UI -- HTTPS --> API
  UI <-- WebSocket --> HUB
  SIM -- "1 transaction per ball" --> PG
  SIM -- publish after COMMIT --> BUS
  API -- chat / over results --> BUS
  BUS -- fan-out --> HUB
  BUS <-. cross-instance .-> REDIS
  HUB -- replay since seq --> PG
  AI --> LLM
  AI --> PG
  API --> PG
```

One deployable process serves the API, the WebSocket hub and the built React app on one origin, so there is no CORS and the same host handles `/ws`. To scale out, run N copies behind a load balancer with `REDIS_URL` set and `RUN_SIMULATOR=true` on exactly one of them (see `docker-compose.yml`).

### Code map

| Folder | Responsibility |
|---|---|
| `shared/cricket.js` | Pure cricket rules: scorecard, overs, run rate, buckets, points, prediction lock. **Used by both server and browser.** |
| `server/src/simulator/engine.js` | Pure ball-by-ball state machine (seeded RNG in tests) |
| `server/src/simulator/runner.js` | One DB transaction per ball, then publish, then async AI |
| `server/src/realtime/` | `bus.js` (local or Redis), `hub.js` (rooms, fan-out, replay) |
| `server/src/services/` | Data access: users, balls, matches, predictions, chat |
| `server/src/ai/` | `llm.js` client, `grounding.js` guardrail, `commentary.js` + `lineBank.js`, `ask.js` + `facts.js`, `moderation.js`, `summary.js` |
| `server/src/routes/` | HTTP contract (auth, matches, push) |
| `server/src/app.js` | Composition root: builds and wires every service |
| `web/src/hooks/useMatch.js` | Client: summary load, WebSocket, reconnect with `since` |

## 2. Data model

```mermaid
erDiagram
  users ||--o{ predictions : makes
  users ||--o{ chat_messages : writes
  matches ||--o{ balls : has
  matches ||--o{ predictions : has
  matches ||--o{ chat_messages : has
  matches ||--o{ innings_summaries : has

  users { serial id PK
          text email UK
          text password_hash
          text name
          text role "fan | admin" }
  matches { text id PK "demo"
            int overs_per_innings
            jsonb sim_state "resume after restart" }
  balls { text match_id PK
          int seq PK "gap-free, per match"
          int game
          int innings "global counter"
          int over_no
          int bat_runs
          int extras
          text extra_type "wide | noball"
          bool is_legal
          bool is_wicket
          text event "over_end | innings_end | game_end"
          int total_runs "running total after this ball"
          int total_wickets
          int legal_balls
          text commentary }
  predictions { serial id PK
                text match_id
                int user_id
                int innings
                int over_no
                text bucket "0-5 | 6-10 | 11+"
                text status "pending | scored | void"
                int points }
  chat_messages { serial id PK
                  text match_id
                  int user_id
                  text text }
  commentary_lines { serial id PK
                     text kind "dot | four | wicket | ..."
                     text text "with placeholders"
                     timestamptz created_at }
  innings_summaries { text match_id PK
                      int innings PK
                      jsonb summary }
```

Why it is shaped this way:

- **`(match_id, seq)` is the primary key**, and seq is gap-free. "Give me everything after seq N" is one index range scan, and the client can detect a gap by arithmetic alone.
- **Each ball stores the running innings total** (`total_runs`, `total_wickets`, `legal_balls`). The scoreboard is correct to the ball without aggregating, and a replayed ball carries the score as it was at that moment.
- **`innings` is a global counter** (1, 2, 3, ...). The demo match loops forever, game N being innings 2N-1 and 2N, so `(innings, over)` never repeats and a prediction can never be scored against the wrong game. Clients that send `innings` 1 or 2 are mapped to the current game (`resolveInnings`).
- **`UNIQUE (match_id, user_id, innings, over_no)`** enforces one prediction per fan per over in the database itself.
- **`sim_state`** is saved in the same transaction as each ball, so a restart resumes the match exactly.

## 3. Key flows

### 3.1 A ball, from simulator to every fan

```mermaid
sequenceDiagram
  participant S as Simulator
  participant DB as Postgres
  participant B as Bus (local/Redis)
  participant H as Hub (each instance)
  participant F as Fans
  participant AI as Commentary worker
  S->>DB: BEGIN; SELECT match FOR UPDATE
  S->>DB: INSERT ball (seq = max+1), UPDATE sim_state
  S->>DB: if over ended: score predictions (same tx)
  S->>DB: COMMIT
  S->>B: publish {type:"ball", seq, ...}
  B->>H: event
  H->>F: one JSON.stringify, same string to every socket
  S->>AI: enqueue(ball)  (never awaited)
  AI->>DB: UPDATE balls SET commentary
  AI->>B: publish {type:"commentary", seq, text}
```

Publishing only **after COMMIT** means no fan can see a ball that a reconnecting fan could not replay.

### 3.2 Reconnect without missing a ball (walkthrough Q1)

```mermaid
sequenceDiagram
  participant C as Client
  participant H as Hub
  participant DB as Postgres
  C->>H: GET /ws?matchId=demo&since=41
  H->>H: 1. join room in BUFFERING mode (live events queued)
  H->>DB: 2. SELECT * FROM balls WHERE seq > 41 ORDER BY seq (paged)
  H->>C: balls 42..57
  Note over H: ball 58 arrives meanwhile → queued
  H->>C: 3. drain queue, skipping seq ≤ 57 → ball 58
  H->>C: replay_complete
  H->>C: 4. live: 59, 60, ...
```

- Joining the room **before** reading the database closes the race where a ball is bowled between "read missed balls" and "start listening".
- Because seq is gap-free, "skip if seq ≤ last sent" removes the overlap exactly. The drain and the switch to live run with no `await` in between, so nothing can interleave.
- The client keeps `lastSeq` and also drops any ball with `seq ≤ lastSeq`. It reconnects with exponential backoff plus jitter (so 100k clients don't reconnect in lockstep), and again immediately on the `online` and `visibilitychange` events.
- The replay carries balls. Chat, AI lines and innings summaries sent meanwhile are fetched right after it (`catchUp` in `useMatch.js`). After more than 2 minutes away, the client loads the current game first instead of replaying finished ones.
- `since=0` is a new fan, not a reconnect: they get the latest 500 balls, because the match never ends.
- A slow consumer (more than 2 MB buffered) is disconnected rather than allowed to grow server memory. Its client reconnects with `since` and loses nothing.
- Tested in `server/test/api.test.js`: balls are bowled during the replay and the client must see exactly `since+1 … last`, in order, with no duplicates.

### 3.3 Prediction locking and scoring

- **One per fan per over:** the `UNIQUE` constraint. Six concurrent identical requests produce exactly one 201 and five 409s (tested).
- **Locked when the over starts:**
  - The prediction transaction takes `SELECT … FROM matches FOR SHARE`. The simulator takes `FOR UPDATE` on the same row before inserting a ball.
  - So "is this over still open?" and "insert the prediction" are atomic with respect to the first ball of that over.
  - Share locks don't conflict with each other, so predictions never block one another. They only wait a few milliseconds for an in-flight ball.
- **Open-over rule** (`isOverOpen` in the shared module): an over is open if none of its balls exist yet and it belongs to the current or the next innings.
- **Scoring:**
  - Happens in the same transaction as the ball that ends the over. `UPDATE … WHERE status = 'pending'` makes it idempotent: 10 points for the exact bucket, 3 for the adjacent one.
  - Overs never bowled (all out, or the target chased) are marked `void`.
- The leaderboard is broadcast with the `over_result` event, so fans never poll for it.

### 3.4 AI that cannot invent stats (walkthrough Q2)

1. **Facts, not raw data.**
   - `facts.js` builds a JSON object of everything true about the current game, using the same `buildScorecard` the UI renders.
   - The model only sees that object (Ask) or a single ball (commentary).
2. **Strict prompt.** The model must use only numbers from the facts and reply `NOT_IN_DATA` when it can't answer. Temperature is 0 for Ask.
3. **Number grounding (the real guardrail).**
   - `grounding.js` extracts every number in the model's output and checks each one exists in the facts.
   - If any number is unknown, the output is **discarded**. So is an answer with a name the facts don't contain.
   - A number or name that appears only in the question may be denied ("nobody has scored 183") but not confirmed.
   - For "who has the most/best" questions, `findLeaders` works out everyone who shares the lead. An answer that leaves out a tied player is discarded too.
4. **Deterministic fallback.** `answerFromRules` answers common questions (top scorer, wickets, run rate, required rate, sixes, a named player...) by reading the facts directly. If the model read the question and said `NOT_IN_DATA`, only exact rules (who leads, what is needed to win) may overrule it.
5. **Refuse otherwise.**
   - Questions about the future or about things outside the match (weather, careers, other tournaments) are refused before the LLM is called.
   - If neither the LLM nor the rules produce a grounded answer, the reply is a refusal.

Every response says where the answer came from (`source: ai | data | refusal`), and the UI shows it as a badge.

**Commentary.** The match bowls about 34,500 balls a day; a free LLM key allows a few hundred calls. So the LLM writes *lines*, not balls:

- Two calls return about ten lines for each of twelve kinds of ball. A line may contain placeholders such as the batter's name, but no digits, so it cannot carry a wrong number. `lineBank.js` rejects any line that breaks this and fills the rest from the ball.
- A wicket while someone is watching gets its own live call. The model is told only who is out, to whom and how; it gets no numbers, and the server adds the score. The same filter rejects anything the data doesn't say, such as who took a catch.
- If neither is available, a template line is used. Generation is asynchronous and never blocks the feed.

The cost: lines repeat over a long session, and an ordinary ball's line knows the ball but not the wider story of the match. With a paid key, one call per ball would be the better choice.

**Quota.** `llm.js` gives each feature a share of `LLM_DAILY_CALLS`, so chat moderation can't starve Ask. Summaries and wicket lines, which the match triggers by itself, are also capped per hour, and a hidden browser tab doesn't count as watching. So a tab left open overnight can't use up the day. Models are tried in order, each with its own circuit breaker that respects `Retry-After`.

Moderation has two layers:
1. A normalised keyword filter (leetspeak, repeated letters, spaced-out letters, English and Hindi/Telugu abuse). It is instant and free.
2. An LLM classifier with a short timeout. It fails open to the keyword verdict, so chat never stalls.

Blocked messages get HTTP 422 and are never stored. The rate limit (sliding window, 5 per 10 s) runs **before** moderation, so spam can't burn LLM quota.

## 4. Trade-offs and decisions

| Decision | Why | Cost |
|---|---|---|
| Monolith serving API + WS + UI | One deploy, one origin, no CORS, easiest to keep up until 31 Jan | UI deploys restart sockets (clients replay, so no data loss) |
| Postgres row locks for prediction lock | Correctness guaranteed by the DB, simple to reason about | The match row is a contention point at very high write rates (see §5) |
| Running totals stored per ball | Scoreboard correct to the ball, cheap replay | A few extra columns per ball |
| Global innings counter for a looping match | `(innings, over)` never repeats, so no cross-game scoring bugs | UI must map innings → "1st/2nd innings of game N" |
| Shared `cricket.js` for client and server | Server and UI can never disagree about a score | Vite must resolve a folder outside `web/` (alias configured) |
| PGlite (Postgres in WASM) for local and tests | Same SQL everywhere, tests need no Docker | Not for multi-instance production (use real Postgres) |
| JWT in `localStorage` + Bearer header | Required by the contract (Bearer auth); immune to CSRF | Readable by XSS. Mitigated by React escaping, CSP via helmet, no `dangerouslySetInnerHTML` |
| Role inside the JWT | No DB lookup per request | A role change applies at the next login (tokens expire in 7 days) |
| Single simulator instance | One writer means seq is trivially ordered | Not highly available. The row lock and PK make a second writer safe, but not useful |
| Balls endpoint pages at 2,000; `since=0` gives the latest 500 | The history grows by about 34,500 balls a day | Full history needs `limit` plus `nextSince` / `hasMore` |
| Summary cache per process, dropped on every ball | DB sees ≤ 1 summary query per ball per instance however many fans load | Memory per match (tiny) |

## 5. What breaks first at 100,000 fans (walkthrough Q3)

In the order they would fail, with the fix for each:

1. **The reconnect storm hits Postgres.**
   - A deploy or network blip makes 100k clients reconnect at once. Each one runs a `seq > since` replay query.
   - Backoff with jitter spreads this out but doesn't remove it.
   - **Fix:** keep a ring buffer of the last ~500 balls in each instance's memory and serve replay from it, going to the DB only for older gaps. Optionally add a read replica.
2. **Chat fan-out.**
   - Each message goes to every fan. If 1% of 100k fans send 1 message per 10 s, that's 100 msgs/s × 100k sockets = 10 M sends/s. Chat dies long before balls do.
   - **Fix:** shard chat into rooms of ~1–5k fans, sample or slow-mode at high volume, and batch messages per 250 ms tick.
3. **Socket count and fan-out CPU per instance.**
   - One Node process comfortably holds roughly 20–50k mostly idle sockets. A ball is one `JSON.stringify` plus N `send`s.
   - **Fix:** run around 4–8 instances behind a load balancer with Redis pub/sub (G1, already implemented). For very large scale, add a managed fan-out tier (e.g. a WebSocket gateway).
4. **Prediction bursts at over boundaries.**
   - Most fans predict within the same ~15 s window, which means thousands of inserts per second, all taking a share lock on one match row plus pool connections.
   - **Fix:** accept predictions into a Redis set (`SADD` doubles as the one-per-over check), lock the over with a Redis flag set by the simulator, and flush to Postgres in batches.
5. **Leaderboard aggregation.**
   - `SUM(points) GROUP BY user` over all predictions, run after every over.
   - **Fix:** a Redis sorted set (`ZINCRBY` when scoring, `ZREVRANGE` to read) or a materialised `user_points` table.
6. **LLM cost and rate limits.**
   - Commentary costs the same whatever the audience size, so it scales fine.
   - Moderation and Ask scale with fans. Keyword-first filtering, rate limits, daily caps and the circuit breaker limit the damage. When a cap is reached, Ask uses its rules and moderation its keyword list.
   - **Fix:** cache Ask answers per `(question, lastSeq)`.

What does **not** break: the simulator (one write per 2.5 s), ball fan-out bandwidth (~600 bytes × 100k = 60 MB per ball across the fleet, fine when split over instances), and the summary endpoint (cached per ball).

## 6. Security checklist

- **Passwords:** bcrypt with cost 10. Unknown emails are compared against a dummy hash, so a wrong email and a wrong password take the same time.
- **JWT:** HS256, with the algorithm pinned and the issuer checked. The secret is required in production (boot fails without it).
- **Roles:** enforced on the server (`requireRole('admin')`). Signup ignores any `role` field. 401 and 403 are kept distinct.
- **Input:** every body is validated with zod. JSON bodies are capped at 16 KB and WebSocket client messages at 4 KB.
- **Push endpoints:** the server sends a request to every stored push endpoint, so only the browsers' own push services are accepted (HTTPS, known hosts). Otherwise a visitor could aim the server at any address (SSRF).
- **Rate limits:** auth (120 per minute per IP, so a load test can sign up many fans from one machine) plus login (10 per minute per email, against password guessing), chat (5 per 10 s per user), Ask (30 per minute per user or IP).
- **Headers:** helmet sets security headers, including a CSP.
- **Secrets:** none in the repo. All configuration comes from the environment (`.env.example` documents it).
