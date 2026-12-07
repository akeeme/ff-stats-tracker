# Rhinos Stats Tracker

**Live site: [stats.keemlab.com](https://stats.keemlab.com)**

A mobile-first stats site for the Rhinos flag football team. It has every game, every box score and every player's career numbers, season by season. After we watch the film, an admin logs the stats and the site does the rest: leaders, standings, auto hashtags and player profiles.

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/home.png" width="200" alt="Home: latest game and top performances"><br><sub>Home</sub></td>
    <td align="center"><img src="docs/screenshots/season.png" width="200" alt="Season view: games and standings"><br><sub>Season + standings</sub></td>
    <td align="center"><img src="docs/screenshots/box-score.png" width="200" alt="Game box score"><br><sub>Box score</sub></td>
    <td align="center"><img src="docs/screenshots/player-profile.png" width="200" alt="Player profile with career stats"><br><sub>Player profile</sub></td>
  </tr>
</table>

## Features

- **Home**: latest game, the week's top performances, season record.
- **Games**: season tabs, results, league standings, and a full box score for each game (passing, receiving, rushing, defense). Drop-in players are flagged.
- **Player profiles**: career and per-season stats, a signature stat with its all-time rank, badges (champion seasons, OG Rhino), game log, and an avatar photo.
- **Leaders**: career and per-season leaderboards.
- **Stat hashtags**: tags are generated from each stat line (`#flagsnatcher`, `#dualthreat`, `#qbhunter`, …). The rules live in one file, [`frontend/src/lib/hashtags.ts`](frontend/src/lib/hashtags.ts).
- **Reactions and MVP vote**: anyone can react to performances, games and profiles and vote for a game MVP. These are rate-limited and need no account.
- **Admin**: logging in with a key unlocks stat entry, games, players, seasons, teams and the reaction set, so a game can be logged after watching the film.

## Tech stack

| Layer | Stack |
|---|---|
| Frontend | Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS 3, TanStack Query 5 |
| API | Go 1.21, Fiber v2, pgx v5 |
| Database | PostgreSQL (any Postgres, Supabase included). The schema is migrated when the API starts |
| Avatars | S3-compatible object storage (MinIO). Uploads are cropped to 512px JPEG |
| Deploy | Docker (one image for the API, one for the frontend) |

The browser only talks to the frontend. Next.js proxies `/api/*` to the Go API, so admin and device cookies stay first-party.

## Local development

Prerequisites: Go 1.21+, Node 22+ (the frontend tests use native TypeScript stripping) and a PostgreSQL database.

**API** (repo root):

```bash
cp .env.example .env   # fill in your values
go run .               # http://localhost:8080
```

| Variable | Purpose |
|---|---|
| `DATABASE_URL` *or* `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `DB_SSLMODE` | Postgres connection |
| `DB_SCHEMA` | Postgres schema (default `statstracker`) |
| `PORT` | API port (default `8080`) |
| `ADMIN_SECRET_KEY` | Admin login key. When it is unset, all write routes are refused |
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `AVATAR_URL_PREFIX` | Avatar storage (optional) |
| `COOKIE_INSECURE` | Set to `1` to allow cookies over plain http in local dev |

**Frontend**:

```bash
cd frontend
cp .env.example .env.local   # NEXT_PUBLIC_API_URL=http://localhost:8080/api
npm install
npm run dev                  # http://localhost:3000
```

`API_ORIGIN` (optional) overrides the proxy target on the server side.

**Checks** (these are also run by CI):

```bash
go vet ./... && go test ./...
cd frontend && npm run lint && npm run typecheck && npm test
```

## Project structure

```
.
├── main.go                 # API entry point
├── internal/
│   ├── avatar/             # image resize + S3 upload
│   ├── config/             # env config
│   ├── database/           # connection + migrations
│   ├── handlers/           # teams, players, games, stats, seasons, reactions, social
│   ├── middleware/         # admin auth, errors
│   └── models/
├── frontend/
│   └── src/
│       ├── app/            # pages: home, games, players, leaders, roster, admin
│       ├── components/
│       ├── hooks/
│       └── lib/            # API client, stat derivations, hashtag rules
├── db files/               # SQL schema + one-off migrations
├── docs/                   # setup and deployment notes, screenshots
├── Dockerfile              # API image
├── frontend/Dockerfile     # frontend image
└── docker-compose.yml
```

## Deployment

Both services ship as Docker images: `Dockerfile` for the API and `frontend/Dockerfile` for the frontend. `docker-compose.yml` runs them together for a local test. Production runs the same images on Coolify. It builds from `main` and passes the env vars above at deploy time. More notes are in [`docs/`](docs/).
