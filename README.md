# Wordy Champions

PvP Wordle for 2 to 8 players. Everyone gets the same five-letter word each
round and races to solve it in up to six guesses. Fewest guesses wins the
round, fastest breaks the tie, and points add up over six rounds. Two
deployables: a Vite and React client on Vercel, and a Cloudflare Worker that
runs one Durable Object per match on the shared
[`@ayosage/match-core`](https://github.com/Ayosage/match-core) engine. The game
is finished and live; two items from the post-launch audit are still open, an
`<h1>` in the served HTML and a Content-Security-Policy on the client.

## Where it runs

| Component | Host | URL | Manage |
|---|---|---|---|
| Client | Vercel | https://wordy-client.vercel.app | Project `wordy-client`, team `ayo-b-dev`, root directory `apps/client`, build settings in `apps/client/vercel.json` |
| Worker | Cloudflare Workers | https://wordy.aexbrandon.workers.dev/healthz | Script `wordy`, config `apps/worker/wrangler.jsonc`, `wrangler` from `apps/worker` |
| Match state | Durable Objects | | Class `WordyMatch`, binding `MATCH`. No separate database. |
| CI | GitHub Actions | https://github.com/Ayosage/wordy-champions/actions | `.github/workflows/ci.yml`, `.github/workflows/deploy-worker.yml` |
| Secrets | Cloudflare | | `LAUNCH_TOKEN` only, set with `wrangler secret put LAUNCH_TOKEN` from `apps/worker`. The production value is in `~/.config/meridian-steward/WORDY_LAUNCH_TOKEN` on Brandon's machine and must match Steward's `WORDY_LAUNCH_TOKEN`. Locally it lives in `apps/worker/.dev.vars`. |
| Source | GitHub | https://github.com/Ayosage/wordy-champions | Public. Default branch `main`, stable integration branch `dev`. |

A push to `main` triggers both deploys. Vercel rebuilds the client from the
same push and also builds a preview for every other branch. Everything here is
on a free tier.

## Repo map

- `packages/rules`: pure TypeScript. Word lists, tile marking, scoring, the
  round state machine, and a solver used only by test bots.
- `apps/worker`: the Cloudflare Worker. Abuse guards in front, match-core's
  routes behind, and the `WordyMatch` Durable Object.
- `apps/client`: Vite and React with zustand. Lobby, waiting room, round,
  scoreboard.
- `docs/`: local planning docs, gitignored. Start with `docs/PROJECT.md`.
- `@ayosage/match-core`: the match engine, installed from GitHub and pinned at
  `v0.1.4` in both apps. https://github.com/Ayosage/match-core

## Prerequisites

Node 22 or newer and pnpm 10. No account is needed for local work.

    node --version    # v22.21.0 here
    pnpm --version    # 10.12.1, from packageManager

Cloudflare and Vercel credentials are only needed to deploy. See Deploy.

## First run

1. Install dependencies.

       pnpm install

   Reports `Scope: all 4 workspace projects`.

2. Create the Worker's local env file.

       cp apps/worker/.dev.vars.example apps/worker/.dev.vars

   Leave both values as they are. `TEST_KNOBS=1` unlocks `?rounds=`, `?seed=`
   and `?bots=` so one person can play a whole match alone. `LAUNCH_TOKEN` only
   matters to Discord launches.

   Do not create `apps/client/.env`. Its example points at the deployed Worker,
   and the local default is already `http://localhost:8787`.

3. Start the Worker in one terminal.

       pnpm --filter worker dev

   Ready when it prints `Ready on http://localhost:8787`. If the port is taken,
   see Troubleshooting.

4. Start the client in another terminal.

       pnpm --filter client dev

   Ready when it prints `VITE v5.4.21 ready`.

5. Open http://localhost:5173/?bots=1, pick 2 players and 1 bot, press Create
   match, then press Start in the waiting room. You get a four-letter room code,
   a board, and a bot that guesses alongside you.

## Everyday commands

| Command | What it does | When |
|---|---|---|
| `pnpm test` | Every package, one at a time. 65 tests: 20 rules, 13 worker, 32 client. | Before every push |
| `pnpm lint` | `tsc --noEmit` in all three packages | Before every push |
| `pnpm --filter worker dev` | Worker on http://localhost:8787 | Local dev |
| `pnpm --filter client dev` | Client on http://localhost:5173 | Local dev |
| `pnpm dev` | Both dev servers at once, through turbo | Local dev |
| `pnpm --filter client test:e2e` | Playwright, `apps/client/e2e/wordy.spec.ts`. Starts its own servers on 8787 and 5173 and refuses to reuse yours. | After touching the join, round or scoreboard flow |
| `pnpm --filter client build` | Typecheck, then the production bundle | Before trusting a client change |
| `pnpm --filter client og` | Regenerates `apps/client/public/og.png` | Only when the social card changes |
| `pnpm --filter @wordy/rules words` | Regenerates `packages/rules/src/words.ts`. Generated output; never hand-edit that file. | Only when the word lists change |
| `pnpm --filter worker deploy` | Bare `wrangler deploy`, with none of the `--var` flags production needs | Emergency only. See Deploy. |

Everything above except `pnpm dev`, `test:e2e`, `og` and `words` was run while
writing this README. `docs/PROJECT.md` records what each one printed.

## How it works

A room is a Durable Object. Creating one and joining one are separate paths,
and both end at the same object.

1. Someone presses Create match in `apps/client/src/ui/Lobby.tsx`. The client
   POSTs to `/matches/open` on the Worker
   (`apps/client/src/net/wordy.ts`, `createWordyMatch`).
2. `apps/worker/src/index.ts` guards the request first: a rate limit keyed by
   client IP, then a 16 KB body cap that streams rather than trusting
   `content-length` (`apps/worker/src/guards.ts`). Then match-core creates the
   object and returns a four-letter code and a join URL.
3. `apps/worker/src/match.ts` is the object. It records at creation whether bots
   were asked for, and arms a half-hour expiry so a room nobody joins does not
   sit there forever.
4. The client opens a WebSocket to `/matches/:code/ws`, sends `hello`, and gets
   `welcome` with a seat and a resume token. Everything after that is envelopes:
   `lobby`, `snapshot`, `error`, `ended` in, `intent`, `configure` and `start`
   out. The message pump is `handleMessage` in `apps/client/src/net/wordy.ts`.
5. The host presses Start. The object shrinks the table to the people present,
   refuses a lone host, and then lets match-core start the match. Nothing
   auto-starts.
6. A guess becomes `{ t: 'intent', intent: { type: 'guess', word } }`. The
   object applies it through `apps/worker/src/adapter.ts` into
   `packages/rules/src/match.ts`, which marks the tiles and scores the round.
   Each seat gets a redacted view: the answer never leaves the server, and other
   players' letters never travel, only their tile colours.
7. Every snapshot lands in the zustand store (`apps/client/src/store.ts`), which
   `apps/client/src/App.tsx` turns into the Lobby, the WaitingRoom or the Round.

Discord launches take the other door. Steward POSTs `/matches` with a bearer
token, gets a join URL back, and posts it. That route is not rate limited,
because one server creates every room it launches.

## Making a change

Branch off `dev`, never off another feature branch. Merge feature branches into
`dev` locally, push `dev`, and open the pull request from `dev` to `main`.

Tests go next to the code they cover. Rules logic gets a vitest file in
`packages/rules/test`. Worker behaviour gets one in `apps/worker/test`, which
runs inside real workerd through `@cloudflare/vitest-pool-workers`. Client
behaviour gets one in `apps/client/test`, jsdom plus Testing Library. Flows that
need a browser go in `apps/client/e2e`.

CI runs on every pull request: install, `pnpm test`, `pnpm lint`,
`pnpm --filter client build`, and a `wrangler deploy --dry-run` that proves the
Worker still bundles. All of it must pass to merge. The Playwright suite is not
in CI, so run it yourself when you touch a flow.

A worked example, changing what a round is worth:

1. Edit `guessPoints` in `packages/rules/src/scoring.ts`.
2. Update `packages/rules/test/scoring.test.ts` to the new numbers.
3. Run `pnpm test` and `pnpm lint`.
4. Check the scoreboard still reads correctly:
   `apps/client/src/ui/scoreboardLogic.ts` and its test.
5. Commit on a branch off `dev`, push, open the pull request.

## Deploy

Merging to `main` deploys. `deploy-worker.yml` runs `wrangler deploy` with two
required overrides, `--var APP_VERSION:<short sha>` and
`--var CLIENT_ORIGIN:https://wordy-client.vercel.app`. Vercel builds the client
from the same push. Nothing is deployed from a laptop.

Verify with `curl -s https://wordy.aexbrandon.workers.dev/healthz`. It should
report the short sha you just merged. The edge serves the previous version for a
few seconds after a deploy, so the workflow polls for up to a minute. Wait
rather than redeploy.

Roll back the Worker with `wrangler rollback` from `apps/worker`, or by
reverting the commit on `main` and letting the workflow run. Roll back the
client by promoting the previous production deployment in the Vercel dashboard.

Running `pnpm --filter worker deploy` by hand drops both `--var` flags, so
`CLIENT_ORIGIN` falls back to `http://localhost:5173` and production CORS
refuses the real client. If you must deploy by hand, pass both flags exactly as
the workflow does.

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `Address already in use (127.0.0.1:8787)` | Another `wrangler dev` holds the port, often a stale one from an earlier session | Find it with `ps -Ao pid,command \| grep "workerd serve"` and kill it, or run elsewhere: `pnpm --filter worker exec wrangler dev --port 8788`, then `PORT=8788 pnpm --filter client dev`. `lsof` does not reliably show these listeners, so trust the error. |
| The dev client calls the deployed Worker | `apps/client/.env` exists and sets `VITE_SERVER_URL` to production | Delete `apps/client/.env`. The fallback is already `http://localhost:8787`. |
| `pnpm --filter client test:e2e` fails on a busy port | Playwright starts its own servers on 8787 and 5173 and will not reuse yours | Move both: `PORT=8798 CLIENT_PORT=5198 pnpm --filter client test:e2e` |
| Start does nothing and an error toast says Wordy needs 2 players | A lone host is refused, and bots are only seated in a room created under `TEST_KNOBS=1` | Add `?bots=1` to the URL and set `TEST_KNOBS=1` in `apps/worker/.dev.vars`, or open a second browser |
| `/healthz` still reports the old sha after a deploy | The Cloudflare edge lags a few seconds | Wait up to a minute. The workflow's verify step polls for you. |
| A burst of parallel requests gets no `429` | Cloudflare counts the rate-limit bindings per location, cached per machine, updated asynchronously | Test sequentially on one keep-alive connection. The limiters do refuse. |
| `wrangler dev` does not throttle at all | The rate-limit bindings are absent under a plain `wrangler dev` and under vitest | Expected. The guards fall through when a limiter is missing. |
| CORS refuses the client after a manual deploy | `wrangler deploy` without `--var CLIENT_ORIGIN` falls back to `http://localhost:5173` | Redeploy through the workflow, or pass both `--var` flags |

## Where to look

| To change | Open |
|---|---|
| Scoring | `packages/rules/src/scoring.ts` |
| Round timing, guess limit, round count | `packages/rules/src/match.ts` |
| Tile colours' logic | `packages/rules/src/marks.ts` |
| The word lists | `packages/rules/scripts/build-words.mjs`, then run the `words` script |
| Rate limits and the body cap | `apps/worker/wrangler.jsonc` (`ratelimits`) and `apps/worker/src/guards.ts` |
| Route guards and CORS | `apps/worker/src/index.ts` |
| Bot rules, Start, room expiry | `apps/worker/src/match.ts` |
| How the engine sees the game | `apps/worker/src/adapter.ts` |
| Lobby, create and join | `apps/client/src/ui/Lobby.tsx` |
| The board, keyboard and reveal | `apps/client/src/ui/Board.tsx`, `Keyboard.tsx`, `reveal.ts` |
| The scoreboard | `apps/client/src/ui/Scoreboard.tsx`, `scoreboardLogic.ts` |
| Colours, type and spacing | `apps/client/src/ui/tokens.css`, `apps/client/src/ui/app.css` |
| Client state and socket handling | `apps/client/src/store.ts`, `apps/client/src/net/wordy.ts` |
| Page title, meta and the social card | `apps/client/index.html`, `apps/client/scripts/og.mjs` |
| Security headers and caching on the client | `apps/client/vercel.json` |
| What CI runs | `.github/workflows/ci.yml` |
| How the Worker deploys | `.github/workflows/deploy-worker.yml` |
| Anything above in more depth | `docs/PROJECT.md` (local only, gitignored), then `docs/` |
