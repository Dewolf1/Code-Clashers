# Clash of Codes

**Win a clan war with code.** Scout an enemy base, solve its programming challenge, and earn up to three stars for your clan. Defend your own bases with test cases that catch the edge cases your opponents missed.

[![CI](https://github.com/Dewolf1/Code-Clashers/actions/workflows/ci.yml/badge.svg)](https://github.com/Dewolf1/Code-Clashers/actions/workflows/ci.yml) · [Quick start](#quick-start) · [Game tour](#game-tour) · [Scoring and spells](#scoring-and-spells) · [Developer guide](#developer-guide) · [Contributing](CONTRIBUTING.md)

![Clash of Codes home screen with a fortress, Try the demo, Practice coding and Join a clan](docs/images/game/home.jpg)

## Quick start

The **Guided Battle Demo** runs entirely in the browser once the frontend is running. You can try a worked solution without an account, database, or compiler. Use Node.js 20.19+ and npm.

```bash
git clone https://github.com/Dewolf1/Code-Clashers.git
cd Code-Clashers/frontend
npm ci
npm run dev
```

Open [localhost:3000](http://localhost:3000) and choose **Try the demo**. Select an enemy base, choose **Scout target**, then **Run sample**. Once the sample passes, choose **Launch training attack** to see the score change on the map.

### Run the full game

For editable challenges, saved progress, and multiplayer, start the API as well. In a second terminal, run these commands from the repository root with Python 3.12+.

```bash
cp -n .env.example backend/.env
python3 -m venv backend/.venv
backend/.venv/bin/python -m pip install -r backend/requirements.txt
cd backend
.venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

Refresh the [home page](http://localhost:3000) or enter the [demo War Room](http://localhost:3000/wars/demo_war). The [API docs](http://localhost:8000/api/docs) are available in debug mode. On later runs, `./run_dev.sh` starts both services from the repository root and binds the API to all interfaces. Use it only on a trusted network.

> [!WARNING]
> The local runner executes programs with the API user's permissions. Keep the debug API private and run only trusted code. Process limits and temporary directories alone cannot isolate hostile submissions. See [code execution](#code-execution) before deploying.

## Game tour

### From the clan lobby to Battle Day

1. **Join a team.** Open [Clans](http://localhost:3000/clans), browse available teams, redeem an invite, or create a clan. Leaders and elders can queue a full roster for 5v5, 10v10, or 15v15. Matchmaking looks for a clan in the same bracket within 200 ELO by default.
2. **Plan on Preparation Day.** Scout enemy challenges, coordinate targets in Clan Comms, and add hidden input and expected-output pairs to friendly bases. The trap generator can suggest boundary cases.
3. **Attack on Battle Day.** Select a base on the territory map and choose **Prepare attack**. Run samples, submit your solution, and return to the map to see the updated score, remaining attacks, and live feed. The home page lets you resume an active war.
4. **Review the result.** Check contributions and rating changes, then open [War History](http://localhost:3000/wars/history). Filter completed wars by clan or result and replay attacks and spells at your own pace.

![Battle Day with two territories, the live score, a selected enemy base, and tactical spells](docs/images/game/war-room.jpg)

### Practice a challenge

Open [Challenges](http://localhost:3000/problems) to search by title, category, or tag. Filter by difficulty and progress, then open [Two Sum Arena](http://localhost:3000/problems/prob_two_sum) to try the editor. Run a sample or enter custom input before submitting. Practice submissions leave your war attack allowance untouched.

![Two Sum Arena showing the problem statement and examples beside the Python editor and test controls](docs/images/game/practice.jpg)

The editor keeps drafts in the current browser. The API stores graded submissions and solved status with your warrior profile. You can pick up a saved challenge after a restart using the same account.

### Play head-to-head or enter a tournament

| [1v1 Coding Duels](http://localhost:3000/duels) | [Tournaments](http://localhost:3000/tournaments) |
| --- | --- |
| ![Duel difficulty, match duration, and friend challenge controls](docs/images/game/duels.jpg) | ![Tournament registration and the Ember Sprint elimination bracket](docs/images/game/cup.jpg) |
| Choose a difficulty and find an opponent or challenge a friend. Both players get the same problem and clock. The first accepted solution wins. | Try a solo sprint against bots or register a clan for a cup. Follow the bracket through the final and collect championship rewards. |

Use the [Social Hub](http://localhost:3000/social) to find players, see who's online, message friends, and send clan invites. Open the [Leaderboard](http://localhost:3000/leaderboard) to switch between player and clan standings. Select a name for rating history, recent wars, and progress to the next rank.

### Earn rewards and customize your warrior

| [Quests and rewards](http://localhost:3000/quests) | [Shop and inventory](http://localhost:3000/shop?view=inventory) |
| --- | --- |
| ![Level progress, coding streak, and daily quest rewards](docs/images/game/quests.jpg) | ![Inventory with Aurora Lynx equipped in the warrior profile preview](docs/images/game/collection.jpg) |
| Keep a coding streak, complete achievements, and claim XP and gold. Daily quests reset at midnight UTC. | Preview avatars, frames, titles, and badges. Unlock items with gold and equip them from your inventory. |

Visit the [Season Pass](http://localhost:3000/season) to track seasonal challenges and claim rewards on the free and premium tracks. XP advances your level. ELO determines your competitive rank.

## Scoring and spells

Each warrior has **two attacks** by default. Only the best attack on each base contributes to the clan total. Stars decide the winner, with destruction percentage breaking ties. Destruction is the percentage of test cases passed.

| Stars | What your solution must do |
| --- | --- |
| ★ | Pass at least 50% of cases, or 60% against Defensive Wall. |
| ★★ | Pass every baseline case and every active hidden trap. |
| ★★★ | Pass every case and finish within 40% of the time limit, or 50% with Rage. |

| Spell | Effect on the selected base |
| --- | --- |
| Recon | Reveal one hidden trap's input and expected output. |
| Time Warp | Add 500 ms to the execution time limit. |
| Defensive Wall | Raise the one-star threshold on a friendly base. |
| Rage | Increase the time budget for three stars by 25%. |
| Freeze | Remove one defending trap from the attack's test cases. |

Players start at 1,200 ELO and clans at 1,000. The default rating floor is 100 and the K-factor is 32. See the [rating service](backend/app/services/elo.py) and [rank thresholds](frontend/src/lib/rank.js).

| Bronze | Silver | Gold | Platinum | Diamond | Champion |
| --- | --- | --- | --- | --- | --- |
| Below 1,200 | 1,200–1,349 | 1,350–1,449 | 1,450–1,549 | 1,550–1,649 | 1,650+ |

## Developer guide

### Accounts and local saves

Open the shield icon in the navigation bar to switch demo warriors or manage sign-in. To try two players at once, use **separate browser profiles** so their sessions stay independent.

Development defaults to demo accounts with `dev_*` tokens. Production builds default to Firebase and ignore stored demo tokens. Without a configured Firestore client, local progress lives in `backend/data/clash_arena.db`. Use the same warrior after a restart.

For Firebase, set `NEXT_PUBLIC_AUTH_MODE=firebase` and configure `NEXT_PUBLIC_FIREBASE_API_KEY`, `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`, `NEXT_PUBLIC_FIREBASE_PROJECT_ID` and `NEXT_PUBLIC_FIREBASE_APP_ID` in `frontend/.env.local` before building. Enable Email/Password and Google in Firebase Auth and authorize your frontend domain. Configure Firebase Admin credentials for the same project on the backend, set `FASTAPI_DEBUG=false` and supply a private, random `FASTAPI_SECRET_KEY`. Never expose Admin credentials to the frontend.

- Set `SQLITE_PATH` in `backend/.env` to choose another file. Use an absolute path to share the same save across launch directories.
- Set `MOCK_MEMORY_ONLY=true` for an ephemeral demo or isolated tests. This skips Firestore and SQLite. Remove the override to reopen your existing save.
- Back up the database while the API is stopped by copying the entire `backend/data/` directory, including any SQLite journal files, to a private location. Restore the directory with the API stopped. For a custom path, copy the database and its adjacent journal files together.
- Keep saves private. They include submitted code, account data and direct messages. Existing memory-only sessions cannot be recovered from disk after shutdown.
- Timers continue in UTC while the API is offline. Reopening the relevant match settles expired deadlines. Online presence requires a new live connection.

### Code execution

The [submission router](backend/app/routers/submissions.py) supports Python, JavaScript, C++17, Java, and Go. Install the toolchain for each language you plan to run locally. Python uses the backend interpreter. The others use `node`, `g++`, `javac` and `java`, or `go`. Go submissions compile once for the full suite, including hidden traps.

- **Graded submissions** try Judge0 first and can fall back to local subprocesses. Run `docker compose up -d` from the repository root for the optional [Judge0 stack](docker-compose.yml). Custom runs and profiling use local tools. For public hosting, isolate execution and disable local fallback before accepting untrusted code.
- **Rate limits** default to 15 submissions and 30 custom runs per minute per IP. The [sliding-window limiter](backend/app/utils/rate_limiter.py) returns HTTP 429 when a limit is reached.
- **Complexity profiling** measures five input sizes from 100 to 5,000 and compares timings with linear and quadratic baselines. Treat the [estimate](backend/app/services/profiler.py) as a diagnostic. [Failed benchmarks can produce misleading results](https://github.com/Dewolf1/Code-Clashers/issues/20).
- **Integrity checks** combine Python AST or multilingual identifier normalization, similarity to reference solutions, comment patterns, and paste and typing telemetry. The [risk score](backend/app/services/anti_cheat.py) is a review signal. Similar solutions alone do not establish misconduct.

### System architecture

```mermaid
flowchart LR
    UI["Next.js · React · Monaco"] -->|HTTP| API["FastAPI"]
    API --> Game["Wars, duels, tournaments and rewards"]
    API --> Judge["Submission runner"]
    Judge --> Remote["Optional Judge0"]
    Judge --> Local["Local toolchains"]
    Game --> DB[("Firestore or SQLite")]
    API --> DB
    API -->|SSE and WebSockets| UI
```

| Where to look | Source |
| --- | --- |
| Pages, game screens and visual styles | [Routes](frontend/src/app) · [Components](frontend/src/components) · [Styles](frontend/src/styles) |
| API contracts and player state | [API client](frontend/src/lib/api.ts) · [Contexts](frontend/src/context) · [Schemas](backend/app/models/schemas.py) |
| Game rules, scoring and progression | [Routers](backend/app/routers) · [War engine](backend/app/services/war_engine.py) · [Services](backend/app/services) |
| Authentication and storage | [Configuration](backend/app/config.py) · [Firebase](backend/app/utils/firebase_admin.py) · [SQLite](backend/app/utils/sqlite_store.py) |

### API reference

The [interactive API reference](http://localhost:8000/api/docs) lists request schemas and responses when the backend is running in debug mode.

| Feature | Selected endpoints |
| --- | --- |
| Account | `GET /api/auth/me` · `POST /api/auth/register` |
| Clan lobby | `GET /api/clans` · `GET /api/wars/lobby` · `POST /api/wars/search` |
| War Room | `GET /api/wars/{war_id}` · `POST /api/wars/{war_id}/defense-traps` · `POST /api/wars/{war_id}/spells` |
| Public events and private clan chat | `GET /api/wars/{war_id}/events` (SSE) · `WS /api/wars/{war_id}/clan-comms` |
| Practice | `GET /api/problems` · `GET /api/submissions/practice` |
| Judge | `POST /api/submissions` · `POST /api/submissions/custom-run` · `POST /api/submissions/profile` |
| Duels and tournaments | `GET /api/duels` · `POST /api/duels` · `GET /api/tournaments` |
| Rankings and recaps | `GET /api/leaderboard/users` · `GET /api/leaderboard/clans` · `GET /api/wars/history` |
| Rewards and cosmetics | `GET /api/quests` · `GET /api/season` · `GET /api/shop` |
| Social Hub | `GET /api/social` · `GET /api/social/players` · `GET /api/social/events` |

### Testing and contributing

Run the following from the repository root. Memory-only mode keeps the backend suite away from your saved game.

```bash
MOCK_MEMORY_ONLY=true PYTHONPATH=backend backend/.venv/bin/python -m unittest discover backend/tests -v
cd frontend
npm test
npm run typecheck
npm run build
```

The [backend tests](backend/tests) cover game rules, API behavior, and restart recovery. The [frontend tests](frontend/tests) cover UI interactions, authentication, training, and replays. The [CI workflow](.github/workflows/ci.yml) runs both suites, TypeScript checks, and the production build.

Looking for a first contribution? Browse [good first issues](https://github.com/Dewolf1/Code-Clashers/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) and read the [contribution guide](CONTRIBUTING.md) before claiming one with `/assign`.
