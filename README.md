# Adhwith's Brain Quest

Adhwith's Brain Quest is a responsive learning web app for children. Players practise math, logic, visual reasoning, puzzles, and memory through short interactive questions. A home dashboard tracks progress and offers an adventure map; a parent area provides reports, question-bank management, and data backup.

The app runs in a browser on desktop, tablet, and phone. It can save data locally without a Supabase account. In cloud mode, parents/admins sign in with email and password; children sign in with an admin-managed username and PIN. Supabase synchronizes eligible progress across devices and enforces family ownership.

## What is in the app

- **Home dashboard:** player level, XP, daily and weekly challenge progress, streak, achievements, and the Adventure Map.
- **Seven learning worlds:** Forest of Numbers, Castle of Logic, Islands of Imagination, Mystery Mountain, Memory Galaxy, Orbit of Numbers, and Clockwork Lab. Each world has five checkpoints and a final boss checkpoint.
- **Question interactions:** multiple choice, numeric and text input, true/false, sequence ordering, matching, visual choice, maze navigation, and drag/reorder.
- **My Progress:** accuracy, activity, category performance, and skill mastery.
- **Parent Dashboard:** learning overview for linked children, answer review, achievement catalogue, learning-rule explanations, question-bank management, and JSON backup/restore. Parents cannot create test players or reset progress.
- **Family overview:** parent accounts see aggregate attempts, accuracy, lifetime XP, and streak for each profile belonging to their family, then select a child to review individual learning details. These queries use the signed-in parent’s own profile scope.
- **Learning history:** parents can search and filter attempts by result, category, skill, difficulty, and date; sort by time; paginate; compare submitted and correct answers; and mark attempts reviewed. Review markers are device-local. Skipped questions are not currently recorded.
- **Configurable learning rules:** parents can customize level thresholds, weekly challenge length (5–50 questions), adaptive difficulty, and fact/joke/riddle completion treats. Settings are family-scoped, synchronized through Supabase in cloud mode, and included in JSON backups. XP values, daily challenge length, and mastery requirements remain fixed and server-validated.
- **Interest-driven weekly challenge:** players choose a favorite category and the weekly question pool follows that interest.
- **Platform Admin:** parent/child account and relationship management, parent invitations, child username/PIN management, shared-bank administration, bulk bank archive/reactivation, and test-profile tools. Admins can reset only test profiles owned by their own account; the database enforces this. Admin access does not expose other families' learning history. The account list labels Parent and Platform admin accounts; the admin account's default primary profile is an internal workspace, not a child to assign.
- **Role-based sign-in:** separate Parent, Admin, and Child sign-in choices. Child usernames/PINs are verified by a Supabase Edge Function; PIN hashes use salted PBKDF2. Parents may request an email password-reset link.
- **Idle sign-out:** child accounts sign out after 30 minutes without activity; parent/admin accounts after 60 minutes. The timeout is checked when a background tab becomes visible again.
- **App version and diagnostics:** the package version is shown in the header. A bounded, local troubleshooting log can be exported by an admin as JSON or plain text; it excludes PINs, passwords, answers, and question text.
- **Visible sync status:** the header sync panel shows pending local changes, last successful cloud sync, last error, and a retry/status-refresh action. Unacknowledged progress remains on the device until the server confirms the write.
- **Role-specific navigation:** parents land on Family Overview and question-bank tools; admins have platform tools and test-profile links; children have only Home and My Progress.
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

The question engine filters by category, difficulty, and skill, and selects only questions the player has not attempted. It does not recycle questions when a pool is exhausted. Daily challenges require five unused questions. Weekly challenges use 20 questions by default; a parent can adjust the count from 5 to 50. The weekly challenge uses the player's selected interest category. For category quests, the engine moves up after three consecutive correct answers and down after at least two recent incorrect answers by default; parents can configure both thresholds.

### Levels and XP

Levels are based on **lifetime XP** (the thresholds shown are defaults; parent settings can change them). Answer XP and completion rewards are fixed and validated by Supabase:

| Level | Lifetime XP |
| --- | ---: |
| Explorer | 0–99 |
| Challenger | 100–299 |
| Master | 300–699 |
| Genius | 700+ |

Additional rewards are:

| Reward | XP | Rule |
| --- | ---: | --- |
| Daily challenge | 25 | Finish the full daily question set (default: five). |
| Weekly challenge | 75 | Finish the full interest-based weekly question set (default: 20). |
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

Mastery is separate from level and checkpoint completion. A category or subcategory is mastered after at least **five attempts**, across at least **two sessions**, with **80% or better accuracy** and at least one question at Challenger difficulty or higher. This rule is also enforced by the Supabase database so device-local settings cannot bypass world unlock requirements.

Checkpoints are completed by finishing a quest in that world's category, in map order. A child may complete checkpoints before mastering the skill. The next world unlocks only after all six checkpoints in the current world, including its boss, are complete **and** the current world's category meets the mastery requirements. XP alone never unlocks a world.

### Daily and weekly challenge progress

- A daily challenge selects five unused questions from the available pool.
- A weekly challenge selects the configured number of unused questions from the selected interest category (20 by default; configurable from 5 to 50). The selected category locks after the first answer that week; the progress resets with the ISO week.
- Daily/weekly progress counts submitted answers, whether correct or incorrect. Completion bonuses require the full selected question set.
- A streak day is earned by completing a learning session, regardless of correctness. Streaks use the browser's local calendar date; weekly progress is grouped into ISO weeks.
- A question can be recorded once per quest session. Normal play does not show a question again after it has been attempted. Parents can review the selected child's submitted answers, correctness, prompt, explanation, and time.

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

Open **Parent Dashboard → Question banks** to upload, preview, import, replace, delete, or export a family-owned bank. Parent uploads are private to that family and do not require an app redeployment.

Platform admins open **Admin → Question Bank Administration** to publish shared banks for all families, replace a selected family's bank with a new version, archive/reactivate content, and export source JSON. Replacements preserve previous question records so existing attempts remain reviewable. Parents can use shared banks but cannot replace or delete them. Admin roles are assigned manually by the Supabase project owner; the browser cannot grant itself admin access.

The accepted versioned format is defined in [`src/data/question-bank.schema.json`](./src/data/question-bank.schema.json). A development-only example is available at [`src/data/fixtures/sample-brain-boost.json`](./src/data/fixtures/sample-brain-boost.json); fixture questions are not part of normal gameplay. Production play uses parent-imported question banks, so import content before starting a quest. Each bank includes `schemaVersion`, `bankId`, title/description, category, difficulty, and questions. Each question includes an ID, type, category, subcategory, difficulty, skill, estimated time, prompt, correct answer, hint, explanation, and XP.

Validation checks required fields, unique question and bank IDs, duplicate prompt text, valid difficulty and question types, answer completeness, matching choice options, type-specific data, and asset references. Review the preview and confirm before saving. Export normally preserves the original uploaded JSON when available.

Question-type notes:

- Choice questions use `options`; the correct answer must match an option.
- Sequence and drag/reorder questions use an array `correctAnswer`; sequence questions also provide `sequence`, and drag/reorder questions provide `items`.
- Matching questions provide `pairs` of `left`/`right` values and an answer array in left-item order.
- Maze grids are arrays of strings; `#` denotes a wall and other cells are walkable. `start` and `goal` use zero-based row/column coordinates. The answer is the goal coordinate as `"row,column"`.
- Visual-choice questions may include an `asset` path or web URL.

The React-independent question engine is in [`src/data/questionEngine.ts`](./src/data/questionEngine.ts). Question rendering and interaction controls are in `src/App.tsx`.

## Data, offline use, and backups

### Accounts and family separation

Each child profile belongs to exactly one parent. A parent can review only profiles linked to that parent; a child login can access only its own linked profile. The existing Adhwith profile and its progress are preserved when an admin links a child login to it. Locally cached private question banks and pending bank deletions are scoped by family account, so signing into another family on the same browser does not expose or overwrite them.

Only platform admins can create test profiles, and only an admin can reset a test profile owned by that admin account. Reset deletes that test profile's question history, sessions, XP, streaks, achievements, rewards, and map progress, while keeping its profile and question banks. Both the interface and the Supabase reset function enforce this restriction.

Child login credentials are created or changed in **Admin → Parent and child accounts**. Parent invitations are one-time links that an admin shares privately. Parent password recovery uses Supabase Auth email delivery, so configure a production SMTP provider before launch.

### Local-only mode

Without Supabase settings, data stays in the current browser profile:

- IndexedDB database `brain-quest`: family-scoped imported banks and bank deletion queues plus player-scoped question attempts/history, sessions, progress, checkpoint progress, rewards, and pending sync/reset requests. Existing unscoped banks are migrated as local-only data and claimed once by the first family account that signs into that browser; sign in with the intended owner before switching accounts if the browser has older imported banks.
- LocalStorage: lightweight settings, active player selection, last-activity timestamp, and per-player progress snapshots.
- IndexedDB `activity_log`: the latest 300 device-local diagnostic events. It stores event kind, role, timestamp, and app version only.
- LocalStorage caches family-scoped learning settings separately from IndexedDB question/history records. In cloud mode, settings sync through Supabase; in local-only mode, they remain on the browser where configured. Downloadable JSON backups include these settings.

Browser storage is per device and browser origin. Clearing it can remove local-only data. The local parent PIN defaults to `1234`; it is a convenience gate, **not secure authentication**. Set `VITE_LOCAL_PARENT_PIN` in `.env.local` to change it. Local-only mode does not expose test-player creation or progress reset.

### Cloud mode

With Supabase configured, parent/admin email sign-in and child username/PIN sign-in protect family data with Row Level Security. Imported source bank JSON is stored in a private Storage bucket; searchable question records and player data are stored in PostgreSQL. Parent and child access is scoped to the linked family/profile. Admin account operations run in Edge Functions with the service-role key kept server-side; admin account management does not grant cross-family progress access. Shared bank JSON is readable by signed-in families but writable only by platform admins. Local work is queued when offline or when sync fails and retried when connectivity returns or the app next syncs. The header shows sync status and provides a manual retry control.

The browser remains a static app when hosted on GitHub Pages. Idle sign-out ends the authenticated session; it cannot stop a static page from being served or shut down the browser tab.

Cloud sync uses unique reward sources and idempotent attempt/session writes. Use the same account on each device. Cloud setup is optional; no service-role or secret key belongs in frontend code.

New cloud attempts also store the submitted answer, question prompt, and explanation for parent review. Earlier cloud attempts made before that migration do not contain those review details; they remain visible in history, but the missing fields are shown as unavailable.

### Backup and restore

From the parent Question Banks page, use **Export backup** to download a JSON backup and keep it somewhere safe. The backup contains only the signed-in family's local banks and bank-deletion queue, any cached shared banks, and the currently selected child's progress/history. Select and export each child separately if you need a backup for every child. Use **Restore backup** to restore local data on the current browser; restoring replaces only that family's local banks and the selected child's progress after confirmation, while leaving other families' banks and other profiles' local progress intact. Cached shared banks remain marked as cloud-managed and are not uploaded as family-owned copies. Restore does not delete cloud data. The local JSON backup is not a substitute for a full Supabase database and Storage backup.

## Configure Supabase

1. Create a Supabase project and copy its **Project URL** and **publishable key** (or legacy anon key). Use the project root URL, such as `https://<project-ref>.supabase.co`, without `/rest/v1`.
2. In Supabase **SQL Editor**, run the unapplied migrations in [`supabase/migrations/`](./supabase/migrations/) in filename order. Migration 002 adds parent-owned player profiles and full-path unlocking; migration 003 adds platform-admin content management and answer review; migration 004 adds child identities, parent-child isolation, account status checks, and admin-only test resets; migration 005 adds two adventure worlds; migration 006 enables family-scoped learning settings; migration 007 aligns server session validation with configurable weekly challenges and prevents multiple primary profiles per parent; migration 008 fixes the family settings read policy without granting direct access to child-account records; migration 009 accepts five or more validated answers for a completed daily session to recover legacy sessions with extra answers, while daily completion XP remains limited to one reward per source/date. Apply each migration exactly once. Do not delete database records manually.
3. Add local and deployed redirect URLs in Supabase **Authentication → URL Configuration**. Include `http://localhost:5173/reset-password` and the deployed app's `/reset-password` URL. Set the Site URL to the deployed URL when deploying.
4. Create `.env.local` in the repository root:

   ```dotenv
   VITE_SUPABASE_URL=https://your-project-ref.supabase.co
   VITE_SUPABASE_ANON_KEY=your-publishable-or-anon-key
   ```

   `.env.local` is ignored by Git. `.env.example` contains placeholders only. Never put a Supabase secret/service-role key in either file or in browser code.

5. Install the Supabase CLI, run `supabase login`, then `supabase link --project-ref <project-ref>` from the repository. Deploy both server-side functions:

   ```powershell
   supabase functions deploy manage-accounts
   supabase functions deploy child-login
   ```

   `supabase/config.toml` disables JWT verification only for `child-login`, which accepts unauthenticated username/PIN requests; the function applies persistent rate limiting and verifies credentials before issuing a Supabase session. `manage-accounts` requires JWT verification and independently checks the caller's admin role. Supabase Edge Function secrets (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`) must remain server-side. Never add the service-role key to `.env.local`, GitHub variables, or browser code.
6. Restart Vite and sign in through the role-selection screen. The app begins syncing eligible data.

To grant platform-admin access, first create the trusted admin account in Supabase **Authentication → Users**, then run the following in the Supabase SQL Editor after migration 003. Replace the email with the intended account:

```sql
insert into public.platform_admins (user_id)
select id from auth.users where email = 'admin@example.com'
on conflict (user_id) do nothing;
```

Only a trusted project owner should run that SQL. Do not add admin-grant functionality to the client. To keep the admin identity separate from the family’s Adhwith player, rename its unused default profile as an admin workspace:

```sql
update public.player_profiles
set name = 'Admin workspace', updated_at = now()
where parent_id = (select id from auth.users where email = 'admin@example.com')
  and kind = 'primary'
  and name = 'Adhwith';
```

The admin account list hides admin-owned primary profiles from child relationship management and continues to label account roles as **Platform admin** or **Parent**. The admin chooses **Admin** on the sign-in screen. Revoke an admin by deleting that user's row from `public.platform_admins` in the SQL Editor.

After signing in as an admin, use **Admin → Parent and child accounts** to create a parent invitation. Then link a child login to the parent's existing Adhwith profile (select the existing profile rather than creating a new one) to preserve its profile ID and progress. Use a new profile only for an additional child. Parent-child reassignment transfers access to that profile and its existing history; confirm the target carefully.

The migrations and Edge Functions are source-controlled in this repository, but are not automatically applied/deployed by Vite or GitHub Actions. Apply migrations in order and deploy both functions before enabling child logins. Verify parent/child isolation, invitation and recovery links, child sign-in lockout, profile linking, idle sign-out, test-only reset, Storage, and sync before production use. The migrations preserve existing cloud history and do not automatically clear it.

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
| `src/App.tsx` | Dashboard, map, role login, parent reports, and admin consoles |
| `src/data/questionEngine.ts` | Question filtering, selection, answer checking, adaptive difficulty, and XP |
| `src/data/progression.ts` | Levels, XP and achievement rules, appreciation, and mastery |
| `src/data/learningSettings.ts` | Validated family learning rules and configurable rewards |
| `src/data/worlds.ts` | Learning worlds and checkpoint definitions |
| `src/data/indexedDb.ts` | Offline banks, history, progress, sessions, rewards, diagnostics, and backup |
| `src/data/cloud.ts` | Optional Supabase authentication, synchronization, and guarded admin content operations |
| `src/data/PlayerProvider.tsx` | Active child profile and isolated player selection |
| `src/data/playerProfiles.ts` | Local player identity and selection storage |
| `src/data/sessionPolicy.ts` | Role-specific idle timeout rules |
| `src/data/appVersion.ts` | Semantic version sourced from `package.json` |
| `src/data/question-bank.schema.json` | Versioned question-bank JSON Schema |
| `supabase/migrations/` | PostgreSQL schema, RLS, Storage setup, and seed data |
| `supabase/functions/manage-accounts/` | Admin-only parent/child account provisioning and relationship changes |
| `supabase/functions/child-login/` | Rate-limited child username/PIN login and session issuance |
| `supabase/migrations/202612310004_role_based_accounts.sql` | Child identity mapping, account ownership, RLS, and admin-only test reset |
| `.github/workflows/` | CI validation and GitHub Pages deployment |
