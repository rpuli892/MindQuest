# Adhwith's Brain Quest

Adhwith's Brain Quest is a responsive learning web app for children. Players practise math, logic, visual reasoning, puzzles, and memory through short interactive questions. A home dashboard tracks progress and offers an adventure map; a parent area provides reports, question-bank management, and data backup.

The app runs in a browser on desktop, tablet, and phone. It can save data locally without a Supabase account. When configured, Supabase adds parent sign-in and cloud synchronization across devices.

## What is in the app

- **Home dashboard:** player level, XP, daily and weekly challenge progress, streak, achievements, and the Adventure Map.
- **Five learning worlds:** Forest of Numbers (Math), Castle of Logic (Logic), Islands of Imagination (Visual), Mystery Mountain (Puzzle), and Memory Galaxy (Memory). Each world has five checkpoints and a final boss checkpoint.
- **Question interactions:** multiple choice, numeric and text input, true/false, sequence ordering, matching, visual choice, maze navigation, and drag/reorder.
- **My Progress:** accuracy, activity, category performance, and skill mastery.
- **Parent Dashboard:** learning overview, question-bank manager, and JSON backup/restore.
- **Offline-first data:** answers and progress are saved locally first. Pending changes can sync when the app is online and a parent is signed in.

## Learning and reward rules

### Categories and difficulty

Each question belongs to one category and one difficulty:

| Difficulty | Correct answer XP |
| --- | ---: |
| Explorer | 10 |
| Challenger | 15 |
| Master | 20 |
| Genius | 30 |

Incorrect answers do not subtract XP. Answer speed does not earn a bonus; accuracy and reasoning are the focus. Hints and explanations are supplied by each question.

The question engine filters by category, difficulty, and skill, and tries questions without previous attempts first. If the available pool has been used, previously attempted questions may be selected again. For category quests, the engine moves up after three consecutive correct answers and down when at least two of the last three answers are incorrect; otherwise it stays at its baseline. Daily and weekly challenges select from the general question pool.

### Levels and XP

Levels are based on **lifetime XP**:

| Level | Lifetime XP |
| --- | ---: |
| Explorer | 0–99 |
| Challenger | 100–299 |
| Master | 300–699 |
| Genius | 700+ |

Additional rewards are:

| Reward | XP | Rule |
| --- | ---: | --- |
| Daily challenge | 25 | Finish the full five-question daily challenge. |
| Weekly challenge | 75 | Finish the selected weekly set; a set must contain at least five questions. |
| First category completion | 30 | First completed quest for each learning category. |
| Regular checkpoint | 20 | Complete a map checkpoint. |
| Boss checkpoint | 75 | Complete a world's final checkpoint. |

Achievement bonuses are listed below. Incorrect answers have no XP penalty. Reward events use unique sources so retries and replayed requests do not award the same reward twice. Answer XP is awarded once per bank/question, even if it is answered correctly again later.

### Achievements

| Achievement | Unlock condition | Bonus XP |
| --- | --- | ---: |
| First Star | First correct answer | 0 |
| Brain Power | 25 correct answers | 25 |
| Speed Thinker | 10 correct answers; no speed bonus is involved | 20 |
| Puzzle Master | 10 correct Puzzle answers | 30 |
| Never Give Up | Three incorrect answers followed by a correct answer | 20 |
| Quest Champion | 10 completed quest sessions | 50 |
| Math Explorer | 10 correct Math answers | 25 |
| Logic Legend | 10 correct Logic answers | 25 |
| Visual Genius | 10 correct Visual answers | 25 |
| Consistent Learner | Learning activity on five different days | 30 |

Appreciation messages are shown for actual events such as a new level, achievement, first correct answer, improvement, or completed challenge.

### Mastery and Adventure Map

Mastery is separate from level and checkpoint completion. A category or subcategory is mastered after at least **five attempts**, across at least **two sessions**, with **80% or better accuracy** and at least one question at Challenger difficulty or higher.

Checkpoints are completed by finishing a quest in that world's category, in map order. A child may complete checkpoints before mastering the skill. New worlds unlock by mastery of the previous world's category, not by XP alone. The final checkpoint in each world is its boss challenge.

### Daily and weekly challenge progress

- A daily challenge selects up to five questions from the available pool. Its bonus is awarded only when the full five-question set is completed.
- A weekly challenge selects up to 20 questions from the available pool. The 75 XP bonus requires completing the selected set, which must contain at least five questions.
- Daily/weekly progress counts submitted answers, whether correct or incorrect. A daily completion bonus requires five submitted questions; a weekly bonus requires completing its selected set.
- A streak day is earned by submitting at least one answer that day. Daily and streak date keys use UTC; weekly progress is grouped into ISO weeks.
- A question can be recorded once per quest session. You can try it again in a later session, but its answer XP is still awarded only once per bank/question.

## Run on a desktop computer

Requirements: Node.js 20.19 or newer (or 22.12 or newer) and npm.

In PowerShell, open the repository folder in VS Code, open **Terminal → New Terminal**, then run:

```powershell
npm.cmd ci
npm.cmd run dev
```

Open the local URL Vite prints, normally `http://localhost:5173`. To stop the server, focus its terminal and press **Ctrl+C**. Restart it after changing `.env.local` so Vite reloads the environment.

To build and preview the production version:

```powershell
npm.cmd run build
npm.cmd run preview
```

## Run on a phone or tablet on your Wi-Fi

The development server runs on your computer; `localhost` on a phone points to the phone itself. To access the computer's server from another device:

1. Connect the phone/tablet and computer to the same private Wi-Fi network.
2. Stop the current Vite server with **Ctrl+C**.
3. Start Vite so it listens on the local network:

   ```powershell
   npm.cmd run dev -- --host 0.0.0.0
   ```

4. On Windows, run `ipconfig` and find the computer's IPv4 address for its Wi-Fi adapter (for example, `192.168.1.25`).
5. On the phone/tablet, open `http://<computer-ip>:5173`, replacing the example with that IPv4 address. If Windows Firewall asks, allow Node/Vite on **Private networks** only.

The responsive browser interface works at phone and tablet widths. The phone/tablet browser has its own local storage; sign in to the same Supabase parent account to synchronize eligible data between devices. This is a web app, not a separately packaged iOS or Android application.

For access outside your home network, deploy the site over HTTPS instead of exposing the development server to the internet.

## Question banks

Open **Parent Dashboard → Question banks** to upload, preview, import, replace, delete, or export a bank. Importing a bank makes it available immediately and does not require an app redeployment.

The accepted versioned format is defined in [`src/data/question-bank.schema.json`](./src/data/question-bank.schema.json). A sample is available at [`src/data/banks/sample-brain-boost.json`](./src/data/banks/sample-brain-boost.json). Each bank includes `schemaVersion`, `bankId`, title/description, category, difficulty, and questions. Each question includes an ID, type, category, subcategory, difficulty, skill, estimated time, prompt, correct answer, hint, explanation, and XP.

Validation checks required fields, unique question and bank IDs, duplicate prompt text, valid difficulty and question types, answer completeness, matching choice options, type-specific data, and asset references. Review the preview and confirm before saving. Export normally preserves the original uploaded JSON when available.

Question-type notes:

- Choice questions use `options`; the correct answer must match an option.
- Sequence and drag/reorder questions use an array `correctAnswer`; sequence questions also provide `sequence`, and drag/reorder questions provide `items`.
- Matching questions provide `pairs` of `left`/`right` values and an answer array in left-item order.
- Maze grids are arrays of strings; `#` denotes a wall and other cells are walkable. `start` and `goal` use zero-based row/column coordinates. The answer is the goal coordinate as `"row,column"`.
- Visual-choice questions may include an `asset` path or web URL.

The React-independent question engine is in [`src/data/questionEngine.ts`](./src/data/questionEngine.ts). Question rendering and interaction controls are in `src/App.tsx`.

## Data, offline use, and backups

### Local-only mode

Without Supabase settings, data stays in the current browser profile:

- IndexedDB database `brain-quest`: imported banks, question attempts/history, sessions, progress, checkpoint progress, reward events, and pending bank deletions.
- LocalStorage: lightweight settings and an immediately available progress snapshot.

Browser storage is per device and browser origin. Clearing it can remove local-only data. The local parent PIN defaults to `1234`; it is a convenience gate, **not secure authentication**. Set `VITE_LOCAL_PARENT_PIN` in `.env.local` to change it.

### Cloud mode

With Supabase configured, parent sign-in protects family data with Row Level Security. Imported source bank JSON is stored in a private Storage bucket; searchable question records and player data are stored in PostgreSQL. Local work is queued when offline or when sync fails and retried when connectivity returns or the app next syncs. The header shows sync status.

Cloud sync uses unique reward sources and idempotent attempt/session writes. Use the same parent account on each device. Cloud setup is optional; no service-role or secret key belongs in frontend code.

### Backup and restore

From the parent Question Banks page, use **Export backup** to download a JSON backup and keep it somewhere safe. Use **Restore backup** to restore local data on the current browser; restoring replaces its local banks and progress after confirmation. It does not delete cloud data. The local JSON backup is not a substitute for a full Supabase database and Storage backup.

## Configure Supabase

1. Create a Supabase project and copy its **Project URL** and **publishable key** (or legacy anon key). Use the project root URL, such as `https://<project-ref>.supabase.co`, without `/rest/v1`.
2. In Supabase **SQL Editor**, run [`supabase/migrations/202612300001_brain_quest_cloud.sql`](./supabase/migrations/202612300001_brain_quest_cloud.sql) once. It creates the tables, RLS policies, guarded RPC functions, seed world/achievement definitions, and private `question-banks` Storage bucket.
3. In **Authentication → Users**, create or invite the parent account. The app does not provide self-service sign-up; disable public sign-ups if appropriate.
4. Add the local app URL (normally `http://localhost:5173`) to the Supabase Auth URL configuration for local testing. Set the Site URL and allowed redirects to the deployed URL when deploying.
5. Create `.env.local` in the repository root:

   ```dotenv
   VITE_SUPABASE_URL=https://your-project-ref.supabase.co
   VITE_SUPABASE_ANON_KEY=your-publishable-or-anon-key
   ```

   `.env.local` is ignored by Git. `.env.example` contains placeholders only. Never put a Supabase secret/service-role key in either file or in browser code.

6. Restart Vite, open **Parent Dashboard**, and sign in with the parent account. The app begins syncing local data.

The migration is SQL source-controlled in this repository, but it is not automatically applied by Vite or GitHub Actions. Apply it to a development project first and verify Auth, RLS, Storage, and sync before production use.

## Run checks

```powershell
npm.cmd run validate:banks
npm.cmd test
npm.cmd run build
```

CI runs TypeScript checks, question-bank validation, unit tests, and a production build on pull requests and pushes to `main`. A separate workflow deploys to GitHub Pages only after successful CI.

## Deploy to GitHub Pages

1. The deploy workflow attempts to enable Pages using its repository token. If repository policy prevents that, enable **Settings → Pages → Build and deployment → GitHub Actions** manually.
2. For cloud mode, add repository **Variables** named `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. These are public browser settings protected by RLS; do not add a service-role key.
3. Configure the Supabase Auth Site URL and allowed redirects for the deployed Pages URL.
4. Merge to `main`. The deploy workflow runs after CI succeeds.

The Vite base path is currently `/MindQuest/`; if the GitHub repository name differs, update `vite.config.ts` and the Pages URL configuration to match.

## Project layout

| Path | Purpose |
| --- | --- |
| `src/App.tsx` | Dashboard, map, quest interactions, parent pages, and bank manager |
| `src/data/questionEngine.ts` | Question filtering, selection, answer checking, adaptive difficulty, and XP |
| `src/data/progression.ts` | Levels, XP and achievement rules, appreciation, and mastery |
| `src/data/worlds.ts` | Five worlds and their checkpoint definitions |
| `src/data/indexedDb.ts` | Offline banks, history, progress, sessions, rewards, and backup |
| `src/data/cloud.ts` | Optional Supabase authentication and synchronization |
| `src/data/question-bank.schema.json` | Versioned question-bank JSON Schema |
| `supabase/migrations/` | PostgreSQL schema, RLS, Storage setup, and seed data |
| `.github/workflows/` | CI validation and GitHub Pages deployment |
