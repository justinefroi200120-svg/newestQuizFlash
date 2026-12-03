# FroiQuest — MongoDB
Set Render env MONGODB_URI (private Atlas connection string), MONGODB_DB=quizflash, TEACHER_REGISTRATION_KEY (private random 16+ characters). Authorize Render outbound ranges in Atlas; grant readWrite on quizflash. Build npm install; start npm start; Node 20+. One instance only. Collections and indexes initialized automatically. /teacher for teachers, / for students.
 
Accounts, saved quizzes, expiring hashed login tokens, attempt metadata, student answers and scores persist. Teacher Dashboard > Quiz History lists results with date in Philippine time, status, and per-attempt CSV/PDF exports. A reset creates a new attempt ID; removed students retain a marked record; joining creates zero-score history. Deleting a saved quiz does not erase results. Live timers and connections are in memory; a restart marks unfinished attempts interrupted, and does not restore live rooms. Student review shows latest 500 answers. 

Previous PostgreSQL records are NOT automatically migrated. Keep old database and export existing accounts, quizzes and answers before cutover. Old answer rows lack teacher ownership; do not guess ownership. Rotate previously exposed secrets. Backups, retention and rate limiting should be addressed before school-wide production use.

## Test checklist
Two teachers and students: register, log in, restart and resume; create and save quiz; join, answer, reveal, finish, export; reset and repeat; close, restart, confirm history and teacher isolation; remove student, verify zero scores; simulate database failure; verify interrupted attempts. 

## v4.0.1
Student registration uses a unique student number (3–40 characters, at least one digit, letters/digits/dot/underscore/hyphen). Existing student usernames still work for login. Registration signs the student in automatically; the join form is hidden until authenticated and hidden again after a successful join. New results include the student number; earlier records are not backfilled. Teacher registration remains gated by a private 16+ character Render environment key.

## v4.1.0
FroiQuest branding and responsive student/teacher interface. Teacher workspace has Quiz library, Live rooms and Quiz history tabs, dashboard counts, a visual question builder with advanced JSON import, and live quiz progress. Existing accounts, data, socket events, and route paths are unchanged.

## v4.2 — Two quiz modes
QuizApp (classic) awards 1 point per correct answer. Quiz Speed awards round(50 + 50 × remaining active milliseconds / question duration milliseconds), clamped to 50–100 for on-time correct answers. Incorrect, expired and unanswered questions earn zero. Both have countdown timers; pauses preserve exact remaining time. The saved quiz mode is copied into each attempt and stored with its maximum points. Old quizzes/results without mode remain QuizApp. Speed scores are based on the server's receipt time, not client timestamps. Save the quiz before creating a room. Run npm test for scoring unit tests. Browser/MongoDB end-to-end tests still required.

## v4.3 — QuestPatches
Each 15 correct answers across completed attempts (either mode, excluding removed students) unlocks a free guaranteed random unowned patch. Base tier odds: Common 50%, Uncommon 25%, Rare 15%, Epic 8%, Legendary 2%. If a tier is exhausted, its probability is redistributed proportionally among remaining tiers. The initial catalog has 30 emoji-based placeholder patches. No purchases, duplicates or cash value. Rewards are privately stored in student_walls; optimistic version checks guard concurrent unlocks. Progress is derived from stored answers including older completed attempts and reconciled when signed in or after quiz completion. Interrupted/reset/closed attempts do not count. Custom patch artwork can be added later using stable IDs. Run npm test; live MongoDB/browser testing required.

## v4.3.1 — Student Wall drawer
A signed-in student has a fixed right-side Student Wall tab. Toggle the non-modal drawer with the tab, close button or Escape. Quiz join, start, reset, completion and close no longer control wall visibility. Rewards refresh without forcing the drawer open. Sign-out and lost authentication close and clear the wall. No database schema or reward changes.

## v4.3.2 — Lifetime progress
Supersedes the completed-attempt-only reward rule. Student Wall counts every durably saved correct answer, including attempts reset, closed, interrupted or marked removed; live unrevealed question answers are withheld until revealed or archived. QuizApp and Quiz Speed lifetime points are displayed separately. Each 15 correct answers still unlocks one unique weighted-rarity patch. The current room leaderboard resets for a new attempt, but historical scores and lifetime totals do not. Progress refreshes on reveal, next, completion, reset, close and login. Old saved answers are counted automatically without migration. Run npm test; live browser and MongoDB validation pending.
