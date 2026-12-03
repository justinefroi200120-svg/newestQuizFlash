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
