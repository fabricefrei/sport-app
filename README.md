# Sport App

A self-hosted training planner for everything you do: gym, endurance and stretching in one place, with one plan. An AI coach plans the training, adapts it to how you are progressing, and rewrites today's session when you are tired, strong or short on time. The AI is swappable (Claude through its API, or a self-hosted model), and a manual mode without any AI is planned for later.

It runs on a home NAS with Docker Compose and is reached privately over Tailscale. Garmin data is imported automatically, planned runs, rides and strength workouts are pushed to Garmin devices, and gym and stretching sessions are logged directly in the app.

> Status: the design was approved on 2026-12-12 and the app is built end to end: a new user starts empty, sets a goal and training days, sees what the coach understood and the weekly structure it suggests with reasons (correct it in the chat or apply it), then gets a program for several weeks (goals for the period, the split and every workout down to the exercise; Plan › Your program shows the why); every week is filled from it without asking the AI again, only weights move, and the coach makes adjustments (a trip, feeling weak) and reviews the program at the end of its period. The user logs gym sessions, marks endurance and stretching done, uploads or imports recordings and sees progress. AI features (writing and reviewing the program, same-day check-in, coach chat with confirm-first proposals, next weights and coach note) need an API key in `.env` (`ANTHROPIC_API_KEY`) or a self-hosted server in Settings. Garmin import uses the official Personal API (read only; the worker imports every 30 minutes once a key is pasted in Settings › Connections). The MCP server is built too: an AI app you run yourself plans with the same tools as the coach (see [Plan with me (MCP)](#plan-with-me-mcp)). Not tested against a live AI provider or live Garmin yet; pushing workouts to Garmin devices is postponed; the manual-mode plan builder is not built. See [Screens](#screens) for the approved design.

## Why

- Training is spread over several apps, and none of them holds a complete plan across strength, endurance and mobility.
- There is plenty of training knowledge, but no plan that turns "I can train 5 times a week" into concrete sessions and keeps adjusting them.
- A desk job means the plan has to fit real availability, and change when that changes.

## What it does

| Area | Behaviour |
| --- | --- |
| Profile and goal | Goal, weekly time and preferred days are stated in plain language and can be changed at any time, either in the profile form or simply by telling the AI coach (in the app's coach chat, or from an MCP client such as Claude Desktop). The coach shows what it understood (goal, priorities, sessions per week, focus areas) and applies it only after you confirm. Every change re-plans, so a current plan always exists. |
| Program | After the coach and you agree the weekly structure, the coach writes a program for several weeks (usually 4-8): goals for the period with how each is measured, why, the split, and every workout down to the exercise. Plan › Your program shows all of it. Every week of the period is filled from it by the app, without an AI call: the plan stays the same and only the weights move (set by the coach after each session). The coach's job is then adjustments (a trip, a short week, feeling weak). With less time in a week it fits the work into the days that remain instead of deleting the lost days, and the card names what is left out and why; changing the program itself is a card you apply. At the end of the period the coach reviews how it went and suggests the next program; until you apply it, the old one keeps going. A one-week change the coach suggests shows before and after and can be undone right after Apply; while a program is being written, the app shows the steps. |
| Weekly plan | Each day gets a session: gym (exercises, sets, reps, target weight), endurance (type, duration, heart-rate zone or power), or stretching (routine with exercises and hold times). The AI picks the gym split from the time available. |
| Your own activities | Sports and classes the app does not plan but should count: a dance class every Monday, volleyball every Tuesday, a hike this Sunday. Added once or as weekly, by writing one line ("yoga on Fridays 18:00, 60 min"; the app asks for what is missing), the coach chat or MCP ("volleyball every Tuesday 19:30, 90 min"). Each has a type, duration and how hard it is, and the AI estimates what it loads (legs, upper body, cardio, jumping). The plan treats them as fixed and builds around them: no hard leg day before a long hike, intervals not on volleyball day, and their load counts toward the weekly goal. If Garmin records them, the activity is matched to the entry. What the recordings show every week anyway (the same sport on the same weekday, at least three times in eight weeks) is suggested and kept with one tap. |
| Exercise explanations | Every exercise links to a library entry: what it trains, how to do it, common mistakes, easier and harder variants. The AI writes missing explanations once and they are stored; in manual mode you can write your own. |
| Exercise pictures | A prerendered video per exercise (one repetition looped, worked muscles in red and orange, male or female), where one exists, plus a muscle map; without a video the muscle map alone. See [Exercise visuals](#exercise-visuals). |
| Gym logging | Weight and reps per set, logged on the phone in the gym. Effort (reps in reserve) is not tracked: training hard is a given. Each exercise is a collapsed card with a small muscle map; open it to log its sets. |
| Without a connection | The app opens with what it last showed, also when the NAS or Tailscale is off: a line says from when it is. The sessions of this week and next week are ready to train from. Sets, finishing a session, ticking off a workout, body weight, swaps and changes to a session are kept on the phone and sent once the NAS answers again; what was trained counts, also when the plan changed meanwhile. The coach, check-ins, the program and the settings need the connection. The copy lies on the phone in the app's own storage and is deleted on signing out. |
| Supersets | Two or three exercises done in turns, with the rest only after each round. Made in a workout before its start, in the program editor or while the session runs ("Superset" in an open exercise): the app suggests partners that work other muscles and says how many minutes it saves, with Undo. A line joins them in every list. In the running session they share one card with a switch on top: ticking a set brings the partner at once. Each keeps its own sets, weights and progress. The coach can plan them too when time is short. |
| Running session | Sets are kept on the phone when there is no reception and sent once it is back. A started session keeps running when you leave the screen: a Resume strip sits above the tab bar (on the Coach screen, a Resume pill in the header). Stop discards the session without recording anything. Finish asks once more while sets are open. Finishing a gym session opens a summary: time, sets and volume, "How hard did it feel?", a body map coloured by how hard each muscle really worked, highlights and the coach's note. |
| Adaptive progression | No fixed rule. The AI sets next-session weights from logged sets, recent trends and active focus notes ("focus on legs", "neck hurts on the bike"), and says why in one line. The app only caps extreme jumps. In manual mode you set them, with last time and the trend shown. |
| Focus notes and complaints | Each becomes an active note on the profile that shapes volume, exercise choice and progression until it is dropped. |
| Gyms and equipment | Each gym starts with full equipment. One "Swap exercise" action covers both cases: pick what you do instead (the log records what was actually done), and tick "this gym doesn't have it" to remove the item for that gym from then on. Me › Gyms lists everything a gym can have with a tick for what is there, and its name and note can be changed. The plan counts as out of date only when an open workout uses something the gym lacks, or has it again after an exercise was replaced for it. When the goal, days, notes or activities change while a program runs, Plan leads to the coach, or you say that it still fits. |
| Change of plan today | "Feeling weak", "feeling strong", "my legs are sore": told to the coach, the AI rewrites today's session and rebalances the rest of the week. |
| Sample plans | 21 well-founded plans for common situations (strength once to four times a week, first steps on machines, for runners and cyclists, at home, neck and back, from 65; endurance from once a week to a half marathon or a long tour) in `data/seed/sample_plans.json`: each a frame with sensible ranges, the reasons, the evidence with its strength and sources, and example weeks. The coach builds on them and says why when it leaves a frame. It also gets a summary of your last eight weeks (recordings, logs, your own sports) and which plan would complete them. Programs can change over their weeks (longer runs, a lighter last week). The Swiss recommendation for physical activity is the compass, never a condition. Everyone can read them and start one under Plan › Your program › Sample plans, also without the coach: pick the days and the number of weeks, and every week is planned. |
| Progress | The program's goals with where you stand, four tiles (Strength, Endurance, Consistency, Body) and rows for the coach's weekly check and all activities. Each tile opens its own screen: strength score and sets per muscle; VO2max, FTP and endurance trends; done of planned per week and the last workouts; body weight (optional, line over time, entries edited in a sheet). |
| Body weight (optional) | Enter your weight when you like (one entry per day, editable) and follow it as a line on Progress. Pull-ups, chin-ups, dips and push-ups then count their share of it: the kg you log on them is what you add on top (a belt or vest), and the volume and estimated max use body weight plus that. Nothing needs it; without it these exercises count only the added weight. The coach gets the latest weight only, never the history. Kept open for an import (e.g. Garmin) later. |
| What the coach sees | A screen under Me that lists what each planning call sends (summaries such as weekly sets, power and heart-rate summaries, focus notes), what is never sent (name, birthday, location, GPS tracks, second-by-second heart rate and power, the body weight history: only the latest weight goes out), which provider is used, and the last request. |
| Garmin | Activities (including FIT files) and health data are imported; planned workouts are pushed to Garmin Connect, which syncs them to the watch and bike computer. |
| Two planning modes | "Plan for me": the app asks the configured AI. "Plan with me": you talk to an AI in an MCP client (Claude Desktop, Claude Code or any other) and it reads and writes the plan through the app's MCP server. Both use the same tools and rules. |
| Swappable AI | The AI sits behind one provider interface. Built in: Claude through the Anthropic API, and any self-hosted model with an OpenAI-compatible API (Ollama, llama.cpp server, vLLM, LM Studio). Chosen in Settings, per user. |
| Changing the plan by hand | What takes a few taps needs no chat, works with and without the coach and has Undo. "⋯" on a workout, or holding it down: **Move** it to another day, for this week or every week; **Less time**, which shows at once what is left of each exercise or step (same weights, fewer sets; the coach has decided beforehand which exercises matter most for your goals, without the coach small ones go first; intervals stay, the easy part gets shorter; also without a connection); **Lighter**; Ask the coach; Delete. A workout changed or an exercise swapped can count for every week with one tap. "+ Add" at the top of Training and Plan: **Train now** (a workout still open, another one of the program, or an empty gym session, which starts at once and is filled as you go), **Already done** (pick a sport or write one line such as "Hike yesterday, 3 h, easy", in English or German, any length up to a day, up to 60 days back; it then stands in the plan of its day as a done workout, counts in the week, on Progress and for the coach, and goes to Health Connect like every other workout), a fixed activity, **Days off** (holiday, trip, ill: first and last day, nothing or only stretching, with what moves and what is left out before you save). Switching off a training day under Me asks where its training goes, and the program follows at once. |
| Editing past workouts | "Edit" on every finished workout, with Undo: sport, name, day, length, distance and effort of what you logged; sets, exercises, day and length of a gym session; name, sport, length, distance and effort of a recording, which later imports leave as you corrected it. Progress, the week, later weights, the coach and the calories for Health Connect follow. All activities reaches back as far as something was done. |
| Training without fixed days | Settings › Coach › Training days: **Any day**. The week is a list you work through at your own pace: Training shows how much of each kind is done ("Strength 1 of 2") and what is still to do, in the order the program suggests. **Change** sets how often each workout comes this week or a later one; the program itself stays. What you do counts on the day you did it, nothing is missed before the week is over, and your own classes keep their weekday. In both modes a run or ride recorded on another day ticks off the open one of that week. |
| Planning yourself | Plan › Your program › Write it yourself: an editor for the normal week (gym and stretching workouts from the exercise library or your own exercises, endurance workouts as steps with zone and minutes), saved without any AI and planned for every week of the period like a coach's program. A coach's program can be changed there too; its reasons, goals and days off stay. |
| Without coach | Settings › Coach › Planning mode: "Without coach" turns all AI off (nothing is sent to any AI, nothing is deleted). You plan with the editor above, and the worker fills every week from your program. AI features sit on top of plain plan data, and AI-only UI is marked and hidden. |
| Muscle guide | Me › Muscle guide: the 40 muscles right under the skin on a figure (man or woman, as chosen in Settings › Body). Tap one, step through them or pick it from the list: it comes close in red with what it does, where you notice it and a way to the exercises for it. |
| Sports library | Me › Sports library: about 60 sports in groups with an icon, the German name and roughly the active calories of an hour at your weight (search in English or German). Logging, fixed activities, the plan and the calories for Health Connect recognise a sport by this list (`data/seed/sports.json`). A sport it lacks you add yourself (name, what it counts as, how demanding, icon); only you see it, and what you did of it stays when you change or delete it. |
| Several users | Separate accounts, profiles, plans and integrations, so a partner can use it too. |

The planner gives training suggestions, not medical advice. No injuries are assumed unless they are entered as constraints.

Example of a goal stated in your own words, which the AI coach turns into a profile:

> I want to focus on health primarily, my VO2max is lacking. My general strength is fine with 2 years of gym experience; I need to keep it and maybe improve critical areas like core, neck and legs for cycling. I have time after work 4 times a week and on average once on the weekend.

The coach reads this as: priority health and VO2max; strength maintained, with extra work for core, neck and legs; about 5 sessions a week (4 weekday evenings, 1 weekend session). From that it picks the mix, for example 1 hard interval session, 2 easy endurance sessions and 2 full-body gym sessions.

## Exercise visuals

Decided 2026-12-19 and 2026-12-29: an exercise shows its own prerendered video, or the muscle map while it has none. No line drawings, no photos, nothing drawn by an AI.

1. **Videos.** The exercises of the owner's program are rendered once in Blender (one mannequin model, male and female, simple grey equipment): one repetition as a seamless loop with the main muscles red, helpers orange and the rest light grey. `scripts/import_exercise_videos.py <blender folder>` copies them to `frontend/assets/videos/` and writes `data/seed/exercise_videos.json`, which maps each video to the library exercises it shows. The coach prefers exercises that have a video when it writes a program.
2. **Muscle map.** One SVG figure per body (man and woman, front and back), the same as in the muscle guide, with a shape per muscle. The exercise's primary and secondary muscles light up.
3. **Text.** Names, muscles and step-by-step instructions are seeded from [Everkinetic](https://github.com/everkinetic/data) (CC BY-SA 4.0, credited at the end of the Exercise library) and [free-exercise-db](https://github.com/yuhonas/free-exercise-db) (public domain); the AI writes the short "what it does" explanation once. The muscle lists of common lifts (squats, lunges, deadlifts, hip thrusts, presses, rows, pull-ups) are corrected by hand in `data/seed/muscle-overrides.json`, because the sources name only one main muscle and miss helpers (a barbell squat came without the glutes). The muscle map shows main muscles strong and helpers in a lighter shade. Every entry also says what kind of exercise it is (strength, hold, stretch, mobility), how a set is logged (kg and reps, reps with optional added weight, or seconds), which sides, its movement pattern, level, usual dose and alternatives; doubles and odd entries are hidden (`data/seed/exercise-details.json`), and only the common ones are offered: 196 strength exercises and 33 stretches, each covering the whole body. The strength exercises are grouped into 49 movements (a chest press with a barbell, dumbbells, on a machine or as a push-up): swaps offer the same movement first, the library shows one row per movement and Progress puts its variants together, each with its own line. Me › Exercise library lists and filters them, and each person can add their own exercises there (only they see them); one that is missing can also just be requested by name. The first account sees everything the server collected from all accounts (requests, own exercises, what was logged by name in a swap) and exports it, without names of people, as entries for `data/seed`.

## Screens

Approved on 2026-12-12 after design rounds on a clickable prototype. Mobile first: the phone layout is final. A browser on a computer shows the same pages in a layout of its own since 2026-12-27: a sidebar, a main and a side column, today's workout beside the whole week, the plan as a board with a column per day, and the coach along the right edge. Themes are chosen per device in Settings and named after birds: **Lilac-breasted roller** (default, orchid violet, Outfit), **Green woodpecker** (moss green, Inter), **Kingfisher** (petrol blue, Figtree), **Flamingo** (hot pink, Bricolage Grotesque and DM Sans) and **Snowy owl** (black, white and warm grey with muted training colours, Inter). The colours follow the birds' feathers (2026-12-23), and each bird has its own colour for trained muscles, unlike the rest of its page: turquoise, red, orange, blue and amber. A sixth theme, **Flock** (2026-12-25, Figtree), is for those who want calm pages: grey, white and black, with colour only on what belongs to a kind of training, and every kind has its own bird in the picture on Training and in the Today widget (strength flamingo, endurance kingfisher, stretching roller, own activities woodpecker, rest days snowy owl). Themes change only colours and type; Settings shows each one as a small bird in its colours. Every theme also has a dark version of its own (Settings › Look: Light, Dark or Auto). The moving picture on Training comes in two styles (Settings › Look › Training picture, 2026-12-24): **Ink**, a brush figure in an ink landscape (default), and **Colour**, simple shapes in the theme's colours in a landscape per sport, man or woman as in Settings › Body. Redesign of 2026-12-20: soft cards, one gradient hero card per screen, Tabler icons (MIT), four tabs (Today, Plan, Progress, Coach) and the coach as a sheet over any screen. Since 2026-12-21 the tabs are Training, Progress, Plan and Me, in a floating glass bar with icons and names on phones: a light spot glides to the current tab and the pages fade into each other; a finger can slide along the bar, and the page follows it. Cards (2026-12-21): one corner for all, flat on a slightly darker page (only the tab bar and the coach float), a list of the same things in one card, and a card gives way under the finger when tapped. Look and windows (2026-12-22): four text sizes, a colour per kind of training only in its icon tile and in the week's circles, windows as floating cards that swipe or go back to close, and a tapped card that grows into its page. Review against best practice (2026-12-25): one meaning per colour (the bird's main colour for what can be tapped, strength in its muscle colour, endurance and stretching apart also for colour-blind eyes, everything else grey), sections kept apart by distance, large titles on the page, one highlighted card per screen. The same day the pages were laid out anew for every theme: no box inside a box, the week open on the page as seven small tiles (filled = done, pale = planned, a dot = a day without training), larger titles and numbers.

| Screen | Design |
| --- | --- |
| Training | Today and the week on one page: the week as seven circles (program week and the same count as the Plan; tap a day to see it), today as a big card (what is open, what is done, or a rest day, the same as the Today widget) with a picture of its sport that moves for a few seconds (tap to see it again), its title and one button: today's gym or stretching session starts right there, a later one opens the preview, a running one shows Resume with its time. On a day without training the card shows your own activity (a class, football) with its picture and no button. "6 exercises" folds open to the list, the coach's reason and Change. Below it, what is still to do this week and, folded, the first days of next week. A new user lands here without any form to fill: a welcome card says everything can be explored and "Start with the coach" opens the coach (in manual mode the program editor); while the coach plans, the screen says so and fills in by itself. |
| Setup (Your goal and your week) | A form, never forced on a new user: opened from Me (and from Training in manual mode). The goal in your own words, the days you can train with a length each, and optionally the gym. Saving asks the coach for the weekly approach when the coach is on. |
| Plan | This week on top as the highlighted card, below it one card with every other planned week, each as a row of seven circles (filled in the training type's colour = done, coloured icon = planned, faded = missed, empty = rest); a tap opens the week day by day. Earlier weeks fold away at its end. Below it the program in one line (name, week n of N, a bar per week), which opens Your program with the normal week, the goals and the reasons. Own sports are fixed points; "+ Add" at the top puts something else into the week; a finished session says "as planned", "shorter" or "longer"; a moved session leaves one line on its old day. "Plan this week" and "Plan next week now" appear for a week without a plan; a note says when the goal, days or notes changed after the week was planned and offers to plan again. "Re-plan" only shows without a program. Any workout still to do can be moved, shortened or deleted: "⋯" on its page, or hold its row (see Changing the plan by hand). A day off shows a sun. The app asks whether only this one goes or the rest of the week is adapted to it (the coach suggests how; without the coach the app moves what matters most to the days left), with Undo. An own activity is deleted on that one day only. |
| Session preview | Tapping a gym or stretching session (on Plan or Training) opens it first without starting anything: one row per exercise. An open row shows the coach's reason and changes sets, reps or seconds and the weight, and offers "How it's done", Swap (pick from the library with pictures, the closest exercise first) and Remove; "Add exercise" searches the library. Changes are saved right away; planning the week again replaces them. Start at the bottom starts the session. |
| Exercises held for time | In a gym session a plank, a wall sit or a neck hold has Play next to its seconds. A ring in the exercise's card counts: 10 s to get ready, the hold, the other side where there is one, the exercise's own rest and then the next set by itself, with tones at the start, half time and the end. A tap ends a hold early and logs the seconds really held. Under More: tones, next set by itself, count past the target. The tick is still there for who counts without it. |
| Stretching session | One stretch at a time: its video on top (it rests in the stretched position during the hold), below it the seconds left in a large ring, readable from the mat, with the side. It goes on by itself: time to get into position, the hold, the other side, the next stretch, with a tone at each change and a bell when a hold is over (can be switched off). Moves counted in reps wait for a tap. Pause, back, skip and start again below; "Next" folds open to the whole list, the name opens the steps while the clock waits. Everything fits on the screen without scrolling: back and the minutes left with "⋯" (finish early, stop) lie over the picture, and Finish stands under the tick once it is over. |
| Endurance workout on the phone | Start on a run's or ride's page opens a clock for its steps: the time left in a large ring in the colour of the zone, the heart rate to aim for, what comes next. The steps follow by themselves, with three short tones before each change, a rising one for hard and a falling one for easy, a buzz and an English voice (each can be switched off). Pause, back and skip below; "⋯" has Finish early, Stop and "Hard part waits for me" for traffic lights. The screen stays on, leaving the page keeps the clock going, and it works without a connection. At the end the workout is ticked off with the real minutes, and the intervals are compared with a Garmin recording that has no laps of its own. Without zones from Garmin the app asks once for your max heart rate, or estimates it from your age (Settings › Look). |
| Session (gym) | An island at the top: back, a large clock with the sets done, Finish, a thin progress line. With more than one gym, choose above the list where you train today; it counts for this session only. The open exercise shows its muscles (tap the picture to see it large) and its sets as lines, the current one large; tap kg or reps for the number pad (−/+ 2.5 kg or 1 rep, digits). Ticking a set starts a two-minute rest at the bottom (−15 / +15 s) and brings the next set, then the next exercise. The other exercises are rows with a dot per set. "How it's done", Swap (the closest exercise your gym has with its picture, another, or search) and More (coach's reason, sets, remove) sit under the sets; Add exercise and Stop at the end of the list. |
| Session done | Summary after a gym session: time, sets and volume in one line, the muscles worked, "How hard was it?", then folded: which exercises got stronger, the coach's note (when switched on) and every set. Edit workout corrects it afterwards: sets, exercises, day and length. |
| Workout (run, ride) | What the hard part is in one sentence and the shape of the workout; steps and hints fold open. After a recorded workout: how many intervals reached their zone, the heart-rate curve with a rough scale and the intervals marked, three numbers, and folded below: all numbers (time, distance, pace or power, normalized power, max heart rate, load, drift on steady work, climbing), time in zones, and each planned interval against what was done (from the lap button, else found in the power, heart rate or speed; power, pace and heart rate per interval, reached or below the planned zone, heart-rate drop in the minute after), plus a short coach note when that is switched on; when the recording gives a reason, the coach also adjusts the next session of that sport (e.g. 4 × 4 becomes 5 × 4) and says why in its notes. A run on a day with a ride planned counts for it and shows as a run. Before it is done, Change edits the steps: minutes per step, remove a step, and repeats, hard and easy minutes of the intervals. Without a recording it can be marked as done by hand (minutes, optional distance and heart rate) and unmarked again; a recording that arrives later replaces the hand entry. |
| Exercise | The video (or the muscle map) on top, below it a switch between Movement and Muscles (body map with names), then folded rows: how it's done, your progress, common mistakes, easier and harder, alternatives, details. |
| Coach | A large card in front of the dimmed page you are on, with the keyboard open right away and the message box directly above it (scrolling the conversation hides the keyboard and leaves more room to read), opened from "Coach" at the top right of every tab or, if you prefer (Settings › Coach), from a round button next to the tab bar. It says which page it is about, shows the answer and the message box; earlier messages fold away behind "Earlier". Pulling it down or the phone's back closes it, in the Android app also while the keyboard is open; a message not sent yet is still there the next time. Coach answers show lists and bold text. Changes to the profile or the week are shown as cards with Apply: nothing changes before that. Getting started happens here: while nothing is agreed, the coach greets the user and offers two ways in, "Ask me the questions" or "I'll tell you myself"; it asks only what is still missing and saves it all as one profile card, then suggests the weekly approach. |
| Progress | The program's goals as a way from start to target, four tiles with a number and a small curve (Strength, Endurance, Consistency, Body), the coach's weekly check folded, all activities. Behind the tiles: this week's sets on a body map with names and a ring per muscle group with the lifts folded below, VO2max, FTP and workout kind (slide a finger along the line), a capsule per week with the last workouts, body weight. In Activities a swipe to the left deletes an entry, or Delete on its page, both with Undo. |
| Me | What the coach plans from: your goal in one line and the training days to tap on or off (Edit opens Setup), then rows that open in place: your own words with what the coach understood, sports and classes, focus notes and complaints (typed in directly or told to the coach). Gyms (add, remove, equipment), the exercise library, the sports library and Settings lead on. |
| Log in / Sign up | Two tabs on the start screen. A wrong password says so and creates nothing. Sign-up works only while the app has no account (the first start); after that a signed-in person adds others under Settings › Account › Other accounts. |
| Accounts | Under Settings › Account: who can log in. Add a person (name, user name, password), or delete another account with all its data after typing your own password. |
| Settings | A short menu under Me. Backup: when the last backup was made, the copies on this phone (see [Backups](#backups)). Coach: planning mode, training days (fixed, or any day), the coach's note after a workout (off by default, it costs tokens; next weights are set either way), where the coach waits (icon at the top or round button), AI provider and model, What the coach sees (every call, model, cost, what is sent and never sent). Look: light or dark, theme and body figure. Connections: Garmin, Health Connect, MCP keys and your devices. Account: name, user name, password (no email, the app sends no mail), other accounts, and "Start over with an empty app" (deletes the training data after asking for the password; sign-in, AI settings and the Garmin key stay). |

During a workout no tab in the bottom bar is highlighted.

## Users and devices

| User | Devices | Integration |
| --- | --- | --- |
| Main user | Garmin Epix Gen 2 (non-Pro), Garmin Edge 840 | Garmin import and workout push |
| Partner (optional) | Withings ScanWatch 2 | Withings Public API, read-only. Withings cannot receive workouts, so the plan is followed in the app |

## Architecture

```
 Phone / laptop (browser, PWA)          MCP client (e.g. Claude Desktop)
            |                                      |
            | HTTPS over Tailscale                 | MCP (streamable HTTP)
            v                                      v
   +----------------------------------------------------------+
   |  Caddy: serves frontend/, proxies /api and /mcp          |
   +----------------------------------------------------------+
            |                                      |
            v                                      v
   +----------------------------------------------------------+
   |  api container (FastAPI): /api for the app, /mcp for AI  |
   |  apps. One set of services and tools behind both.        |
   +----------------------------------------------------------+
                    |            |             |
                    v            v             v
             PostgreSQL   AI provider    Garmin / Withings
                        (Claude, self-hosted,
                         or off: manual mode)
                    ^
                    |
            +------------------+
            |  Worker (jobs)   |  Garmin sync, weekly planning, reviews
            +------------------+
```

- The app computes the numbers (load, volume, trends, adherence); the AI reasons over clean data and returns structured plans that the app validates before saving.
- The AI only touches data through a defined set of tools. The same tool layer backs the in-app planner and the MCP server, whichever model is behind it.
- AI features sit on top of plain plan data, so a manual mode without AI can be added later without rework.
- Everything runs on the NAS. With the Claude provider, planning requests go to the Anthropic API; with a self-hosted model or in manual mode, nothing leaves your network.

## Languages and tools

| Part | Language / tool | Why |
| --- | --- | --- |
| Frontend | **JavaScript** (ES modules, no framework, no build step), HTML, CSS | Requested. Runs straight from static files, nothing to compile on the NAS, easy to read and change. A framework or bundler can be added later if the app outgrows this. |
| Backend API | **Python 3.13**, FastAPI, Pydantic | The libraries this app depends on are Python first: [python-garminconnect](https://github.com/cyberjunky/python-garminconnect) (workout push), FIT files are read by a small decoder of our own (standard library only), the Anthropic SDK and the official MCP SDK. A Node backend would mean weaker or missing Garmin libraries. |
| Database | PostgreSQL 17, SQLAlchemy 2, Alembic migrations | Relational data (users, plans, sets, activities) with real queries for trends. |
| MCP server | Python, official MCP SDK | Shares the backend's services and tool definitions, so both planning modes behave the same. |
| AI | Provider interface with two adapters: Anthropic Python SDK (default model `claude-sonnet-5-5`, changeable per user in Settings or with `AI_MODEL`) and an OpenAI-compatible client for self-hosted models | Planning, check-ins, reviews, exercise explanations. Optional: manual mode needs neither. |
| Background jobs | Python worker (`app/jobs/worker.py`, a simple loop in its own container) | Once a night a backup ([Backups](#backups)). Every `GARMIN_SYNC_MINUTES`: Garmin import; fills a missing week from the program (this week at once, next week from Sunday 16:00, no AI call), writes the program when there is none, and asks the coach once for a review when the program ends. |
| Web server | Caddy | Serves the static frontend and proxies the API and MCP server from one origin. |
| Deployment | Docker Compose on OpenMediaVault (Intel N100, 16 GB RAM) | Four small containers; well within the hardware. |
| Remote access | Tailscale (`tailscale serve` for HTTPS) | Private access from phone and laptop. HTTPS is needed for the app to install as a PWA. |
| Tests | pytest (backend), Playwright (opens every screen, on GitHub for each pull request) | |
| Linting | ruff (Python), Prettier and ESLint (JavaScript) | |

## Folder structure

```
sport-app/
├── README.md
├── LICENSE                       MIT for the code; texts and fonts keep their own licences
├── CLAUDE.md                     Instructions for Claude Code working in this repo
├── AGENTS.md                     The same for other AI tools, and how to keep dashboard.json current
├── dashboard.json                What the owner's projects dashboard shows about this app (German)
├── docker-compose.yml            Builds the images from this folder (frontend and data are baked in)
├── .dockerignore                 The build context is the repo root; only what the images need
├── .env.example                  Every setting, no real secrets
├── Caddyfile
│
├── android/                      Android app: a native shell that opens the web app from your server (see android/README.md)
├── .github/workflows/android.yml Builds the APK, one release per version
├── .github/workflows/images.yml  Builds and publishes both server images on every change to main
│
├── docs/
│   ├── architecture.md           Components, data flow, data model
│   ├── planning-rules.md         The training rules the AI always reads when planning
│   ├── dashboard/                Cover and screenshots for dashboard.json, with sample data
│   └── decisions/                One short file per architecture decision (ADR)
│
├── frontend/                     Static files, served as-is by Caddy (Dockerfile bakes them into the Caddy image)
│   ├── index.html                App shell only: header, navigation, <main> outlet
│   ├── manifest.webmanifest      PWA manifest
│   ├── service-worker.js         Keeps the app's files on the phone; a start only asks which ones changed (files.txt)
│   ├── pages/                    One HTML fragment per screen, loaded into index.html
│   │   ├── today.html
│   │   ├── setup.html            Goal and training days: first use, and editing later
│   │   ├── plan.html
│   │   ├── preview.html          A gym or stretching session before it starts: look, change, Start
│   │   ├── session.html          Gym and stretching sessions (logging)
│   │   ├── done.html             Summary after a gym session
│   │   ├── workout.html          Run and ride workouts (zones, targets, results)
│   │   ├── run.html              The clock of an endurance workout while it runs
│   │   ├── exercise.html
│   │   ├── activities.html
│   │   ├── progress.html
│   │   ├── coach.html
│   │   ├── profile.html
│   │   ├── gyms.html
│   │   ├── settings.html
│   │   ├── accounts.html
│   │   └── login.html
│   ├── css/
│   │   ├── fonts.css             Bundled fonts (no font services)
│   │   ├── tokens.css            Colours, spacing, type scale (CSS custom properties)
│   │   ├── themes/               One file per extra theme, overrides tokens only (e.g. tide.css); dark.css is the night version of all
│   │   ├── base.css              Reset and element defaults
│   │   ├── layout.css            Shell, navigation, grid
│   │   ├── components.css        Buttons, cards, forms, chips, tables
│   │   └── pages/                One stylesheet per page, same names as pages/
│   ├── js/
│   │   ├── app.js                Entry point: boots the shell and the router
│   │   ├── router.js             Hash router: loads pages/<name>.html + js/pages/<name>.js
│   │   ├── back-stack.js         What the phone's back does: keeps the history as short as the way in
│   │   ├── api.js                The only place that calls the backend (fetch wrapper)
│   │   ├── connection.js         Whether the server answers
│   │   ├── phone-copy.js         The last answers, kept on the phone for a quick start and for being offline
│   │   ├── outbox.js             Changes made without a connection, sent later in their order
│   │   ├── keep-ready.js         Fetches in the background what a day without a connection needs
│   │   ├── ahead.js              Asks for a screen's data before it is opened
│   │   ├── app-version.js        Loads the page again when the server has a newer version; the name shown in Settings
│   │   ├── state.js              Current user, active gym, AI mode, theme
│   │   ├── active-session.js     The running session (kept when you leave the screen)
│   │   ├── interval-clock.js     The steps of an endurance workout as a clock (pure functions, no timers)
│   │   ├── hold-clock.js         The same for an exercise held for time in a gym session
│   │   ├── endurance-run.js      Keeps that clock going on every screen, with tones and voice
│   │   ├── stay-awake.js         Keeps the screen on while a session runs
│   │   ├── phone-widgets.js      What the Android app's home screen widgets show (days, colours, pictures)
│   │   ├── keyboard.js           Visible screen height and whether the phone keyboard is open
│   │   ├── components/           Reusable UI: sheet, back, page-motion, segmented, coach-card, tab-bar, tab-scrub, week, week-board (a week on a wide screen), week-list (the week without fixed days), checkins, toast, muscle-map, exercise-visual, exercise-thumb, mini-session, gym-list, stretch-run (the clock of a stretching session), hold-timer (the ring of an exercise held for time), chime, voice, max-hr, number-pad, rest-timer, swap-sheet, named-map, sport-art (the moving picture on Training; its movements, the words that choose one and the two styles are in sport-art/, sport-art/ink/ and sport-art/flat/), lines, swipe-row, delete-activity, delete-planned, workout-menu, superset (the line that joins exercises done in turns, and the window for a partner), hand-sheet, move-workout, less-time, training-day, days-off, log-activity, train-now, add-to-week, long-press, muscle-zoom, muscle-figure (the figure of the muscle guide), add-activity, focus-notes, plan-job, stepper
│   │   ├── pages/                One module per page, same names as pages/; exports init()
│   │   └── utils/                DOM helpers, formatting (dates, weights, durations), typed numbers (decimal comma, limits), wide (is the screen a computer's), coach text (light Markdown), icons (the sprite, put in the page once)
│   └── assets/
│       ├── fonts/            Inter, Outfit, Figtree, DM Sans, Bricolage Grotesque (SIL Open Font License)
│       ├── icons/                The app icon (app-icon*: rounded, maskable, as PNG for phones); tabler.svg, a sprite of Tabler icons (MIT, TABLER-LICENSE)
│       ├── videos/               Prerendered exercise videos (Blender, own work)
│       ├── muscles/              Figure of the muscle guide: a picture per view and the muscles' outlines (scripts/build_muscle_guide.py)
│       ├── video-stills/         The first frame of each video as a picture (lists, and until the video plays)
│       └── svg/                  The muscle map, front and back, man and woman, one shape per muscle (scripts/build_muscle_map.py)
│
├── backend/
│   ├── pyproject.toml
│   ├── Dockerfile                api and worker image (build context: repo root, includes data/seed)
│   ├── alembic.ini
│   ├── migrations/               Alembic migrations
│   ├── app/
│   │   ├── main.py               FastAPI app factory
│   │   ├── config.py             Settings from environment variables
│   │   ├── db.py                 Engine and session
│   │   ├── models/               SQLAlchemy tables, one file per area
│   │   ├── schemas/              Pydantic request and response models
│   │   ├── api/                  Routers: auth, profile, plan, sessions, exercises, gyms, activities, checkins, progress
│   │   ├── services/             Business logic: metrics, plan validation, progression caps, equipment
│   │   ├── ai/                   Optional: skipped entirely in manual mode (later phase)
│   │   │   ├── planner.py        Provider-neutral tool loop: planning, check-ins, reviews
│   │   │   ├── tools.py          Tool definitions shared by the planner and the MCP server
│   │   │   ├── providers/
│   │   │   │   ├── base.py       The interface every provider implements
│   │   │   │   ├── anthropic.py  Claude through the Anthropic API
│   │   │   │   └── openai_compatible.py  Ollama, llama.cpp, vLLM, LM Studio
│   │   │   └── prompts/          System prompts as text files
│   │   ├── integrations/
│   │   │   ├── garmin_api.py     Garmin Personal API client (read only, stdlib HTTP)
│   │   │   ├── fit.py            FIT decoder (records, laps, sessions; GPS never decoded)
│   │   │   └── workout_metrics.py  Per-workout summaries: zones, NP, TSS, TRIMP, HR drift, intervals
│   │   ├── mcp/
│   │   │   └── server.py         MCP server at /mcp: the coach chat's tools for an AI app, behind an access key
│   │   └── jobs/
│   │       └── worker.py         Background loop: Garmin import for every connected user
│   └── tests/                    pytest; contract/ holds the response shapes, fixtures/ a realistic test week,
│                                 screens/ the check that opens every screen in a browser (screens.mjs lists the steps)
│
├── data/
│   └── seed/                     Exercise library seed (texts from Everkinetic and free-exercise-db) and stretching routines, sample plans, sports
│
└── prototype/                    Clickable design prototype the frontend was built from. Git-ignored, not on GitHub
```

Frontend rules that keep this clean:

- `index.html` is only the shell. Every screen lives in `pages/` as its own HTML file, with a matching `js/pages/` module and `css/pages/` stylesheet of the same name.
- No inline `<script>` or `style=""`. HTML holds structure, CSS holds looks, JS holds behaviour.
- Only `js/api.js` talks to the backend.

## Planned build order

1. **Step 0, no code:** try an existing Garmin MCP server with Claude Desktop to seed the training rules.
2. **MVP:** accounts and profiles from plain language; weekly plan down to the exercise through the AI provider layer (Claude first); exercise library with pictures and muscle maps; gym logging with AI-set next weights and focus notes; same-day check-in; Garmin import (Personal API, FIT upload as fallback); MCP server for "plan with me"; plan calendar with planned vs. done.
3. **Phase 2:** push run, bike and strength workouts to Garmin; 4-weekly progress review with trends; readiness from sleep and HRV; Withings import for the partner.
4. **Phase 3:** manual mode (plan builder and editor, templates, no AI); history import from other apps; PWA polish; MCP access from the phone through Tailscale Funnel.

Out of scope: maps, social features, nutrition.

## Plan with me (MCP)

The app has an MCP server at `<the app's address>/mcp` (inside the api container, no extra container). An AI app you run yourself connects to it and gets the coach chat's tools: read the profile, the program, a week's plan, recent training, the sample plans and the exercise library; propose a profile change, an own activity, the weekly approach, a program or a change to one week. Its instructions explain how the app plans: the program fills every week by itself, so an AI app's job is adjustments and the review at the end of a program, not planning each week from scratch. The server's instructions include the app's curated training guidelines. It is the same code as the in-app coach (`services/coach_ai.chat_tools`), so the same checks, the same minimised summaries and the same confirm-first rule apply: a proposal is saved only after you agreed in the AI app (it calls again with `confirm=true`) or tapped Apply in the Coach screen. In manual mode the server shares nothing.

1. In the app: Settings › Connections › MCP server › **Make access key**. The key is shown once; only its hash is stored. Make one per AI app and remove it there when you no longer need it.
2. Give the AI app the address and the key as the header `Authorization: Bearer <key>`. Claude Code: `claude mcp add --transport http sport-app https://<your address>/mcp --header "Authorization: Bearer <key>"`. Other apps: add a remote (HTTP) MCP server with that address and header.
3. Ask it, for example, "I travel Wednesday to Friday next week, adjust it", or at the end of a program "review my program and suggest the next one".

Notes:

- The AI app must be able to reach the address. Behind Tailscale that means an app on a device in your tailnet, such as Claude Code on your PC. Connectors added on claude.ai or in the phone app connect from Anthropic's servers and cannot reach a tailnet address; that would need Tailscale Funnel and is not set up.
- What the AI app reads goes to that app's AI provider. Every call is listed under Settings › Coach › What the coach sees as "Request from your AI app (MCP)".
- Protocol: MCP over HTTP, stateless, on the official Python SDK (`mcp`); it answers the 2026-07-28 revision and apps that still open with the older handshake. `backend/app/mcp/server.py`, access keys in `services/mcp_tokens.py`, tests in `tests/test_mcp.py`.

## AI modes

| Mode | What plans | Data leaving the NAS |
| --- | --- | --- |
| AI: Claude | Claude through the Anthropic API | The data each planning call needs |
| AI: self-hosted | Your own model through an OpenAI-compatible API | None, if the model runs in your network |
| Manual (later phase) | You. The app gives you the library, templates, your history and trends | None |

Switching mode never deletes anything: plans, logs and notes stay, and an AI can pick up a manually built plan later.

Privacy: each planning call sends only what it needs, as summaries (weekly sets, power and heart-rate summaries, focus notes). Name, birthday, location, GPS tracks and second-by-second recordings are never sent; the "What the coach sees" screen shows exactly what goes out. The provider is a per-user setting, so a privacy-friendly or self-hosted model can be used instead of Claude (any OpenAI-compatible API with tool calling fits the provider layer, for example Proton Lumo or Ollama). Which provider is the default is still open.

## Health Connect (Android, without Garmin)

Any watch or app that writes to Android's Health Connect (Withings, Samsung Health, Google Fit, Fitbit, Zepp, …) can bring its recorded workouts into the app. It needs the [Android app](#android-app) on Android 9 or newer: Settings › Connections › Health Connect › Connect this phone. Before Android 14 Health Connect is an app of its own from the Play Store; if it is missing, that window has a button to get it. The other app must share its workouts with Health Connect too. Read are the kind of sport, time, distance, climbing, heart rate, speed and power of the last 30 days, never the route. The app looks each time it is opened (at most every ten minutes); there is no sync in the background. The data goes from the phone straight to your server. A workout that is already there from Garmin or a second phone app is not added twice. In a browser and on an iPhone this is not available.

The other way works too, with its own switch in the same window (**Share my workouts**, off by default): workouts logged in the app are written into Health Connect with an estimate of the active calories, for apps that count those, such as Visana's myPoints. What goes there is the kind of sport, the title, the time and the calories; every app you allow to read Health Connect can see it. The estimate is what the workout burned on top of resting, from your latest body weight (enter it under Progress › Body), the time and the sport (MET values of the Compendium of Physical Activities, on the low side; a gym session that felt hard counts more, an easy one of any sport less; a day on the slopes counts a third of its time, climbing half; a run or walk with a distance counts by the distance). Nothing should count twice. A finished workout is written at once. The app writes two things, the workout and its active calories, and takes each back only when another app, such as Garmin Connect, has really written the same one there; it looks each time it is open. That a watch recorded the workout is not enough: without its calories in Health Connect, the calories of this app stay, and the other way round the workout stays. After the first workout of a kind (gym, stretching, each sport) the app asks on its summary whether to share it: Always, Only this one, or No. Until then nothing of that kind goes out. From then on the summary carries a small switch that stands as you decided and changes this one workout. The summary also says whether the workout is in Health Connect or why not. The window shows Always share per kind and lists the workouts of the last four weeks, each with its own Share and, when it is not there, the reason. Where another app counts some active calories during a workout nobody recorded, only the missing part is written; an app's running sum over many hours is taken off in full. A workout entered days later goes out for the day it was done, as long as that is within the last four weeks. The last four weeks are kept in step: a deleted workout disappears there as well. In the bonus app choose Health Connect as the only source: with Garmin Connect linked there directly as well, the phone cannot see what is counted twice.

## Garmin access

| Route | Used for | Notes |
| --- | --- | --- |
| [Garmin Personal API](https://developer.garmin.com/gc-developer-program/personal/personal-api/) (official, since Oct 2026) | Reading activities, FIT files, health data | **Built.** Each user creates a personal API key in Garmin Connect on the web ([Settings › Personal API token](https://connect.garmin.com/app/settings/personalApiToken), valid 30 to 365 days, no approval) and pastes it in Settings › Connections. The app checks it with Garmin, keeps it in the `garmin-data` volume (never in the database), and exchanges it for a 24 h token per run. |
| FIT file upload | Fallback import | Manual, always works. |
| python-garminconnect (unofficial) | Pushing planned workouts | Postponed (owner's decision, 2026-12-12: gym workouts don't suit the watch, endurance is done freely). Would need Garmin login tokens on the NAS and can break when Garmin changes its login. |

What the import does (`services/garmin_sync.py`): the first run reaches back `GARMIN_HISTORY_DAYS` (90), later runs start 14 days before the last one, so a recording that reaches Garmin days late (a watch without its phone on a trip) still comes in. For each new activity it stores Garmin's JSON and the original recording (ZIP with the FIT file) under `garmin-data/<user id>/activities/`, then saves one activity row with summary numbers only: duration, distance, average and max heart rate and power, normalized power, TSS (when an FTP is known), TRIMP heart-rate load, time in heart-rate zones (Garmin's zones) and power zones, aerobic decoupling (HR drift), work intervals, efficiency factor, elevation gain, plus Garmin's own training load and training effect. Activities are matched to a planned session of the same kind on the same day. Daily VO2max (general and cycling), sleep duration and score, HRV and resting heart rate go into `metrics`; their raw JSON is kept under `daily/`. The coach gets recent workouts as summary numbers and the VO2max trend; sleep, HRV and resting heart rate stay on the NAS (listed under "never sent"). Errors show on the Connections card; a refused key asks for a new one. To see what Garmin answers for each call the import makes (read only, nothing is saved, the key is never printed), run `docker exec <worker container> python -m app.jobs.worker --check`; the worker log (`docker logs <worker container>`) also shows Garmin's error text.

## Assumptions not yet confirmed

These are working assumptions. Each one can be changed before the code that depends on it is written.

- If workout push comes back: Garmin login tokens are stored on the NAS, in a Docker volume, never in the repository.
- The default AI provider is Claude with an Anthropic API key (pay-per-use), set in `.env`. A self-hosted model can replace it at any time.
- With the Claude provider, the training and health data a planning call needs is sent to the Anthropic API; everything else stays on the NAS.
- A self-hosted model needs its own hardware. The N100 has no GPU, so a model running on the NAS itself will be slow and noticeably weaker at multi-step planning; a GPU machine elsewhere in the tailnet works better.
- "Plan with me" runs from an MCP client (such as Claude Desktop or Claude Code) on a device in the tailnet. Phone access to MCP waits for phase 3 (Tailscale Funnel).
- History from other apps is not imported in the MVP.
- The training rules document starts from general best practice and is refined with your own notes.

## Running it

The frontend needs the backend. For local development without Caddy, let the API serve the frontend on the same origin (dev only):

```bash
cd backend
export DATABASE_URL=postgresql+psycopg://...
.venv/bin/alembic upgrade head
.venv/bin/python -m app.cli create-user alex --name Alex --password ...
SERVE_FRONTEND_DIR=../frontend .venv/bin/uvicorn app.main:app --port 8000   # open http://localhost:8000
```

To see the screens filled (for example for screenshots), fill a dev user with the realistic week the tests use: `DATABASE_URL=... .venv/bin/python -m tests.fixtures.training_week alex` in `backend/`. It replaces that user's data and is never part of the app or its images.

Backend (Python 3.13, PostgreSQL; tests start their own throwaway PostgreSQL 16):

```bash
cd backend
uv venv && uv pip install -e ".[dev]"
.venv/bin/pytest -q                                   # tests
node tests/screens/check.mjs                          # opens every screen in a browser (needs Playwright, see the file)
DATABASE_URL=postgresql+psycopg://... .venv/bin/alembic upgrade head   # migrations
.venv/bin/python -m app.cli create-user alex --name "Alex"             # prompts for password
.venv/bin/uvicorn app.main:app --reload               # API on :8000
```

The full stack:

```bash
cp .env.example .env      # set passwords, APP_USER/APP_PASSWORD and an AI key
docker compose up -d --build   # db, api, worker, caddy on :8080
tailscale serve --bg 443 http://localhost:8080
```

On start the api runs the migrations, then creates `APP_USER` if the app has no account at all yet (a changed `APP_USER` later adds nothing; without it, the start screen offers Sign up once). The user starts empty: the first screen asks for the goal and the training days, and the coach plans from that. "Start over" in Settings (or `docker compose exec api python -m app.cli clear-data <user>`) deletes a user's training data. Later starts leave the data alone. Open http://localhost:8080 on the NAS, or the Tailscale HTTPS address from your phone. With `COOKIE_SECURE=true` (the default) sign-in works over HTTPS and on localhost; set it to `false` only to test over plain HTTP on another address. More users: Settings › Account › Other accounts in the app, or `docker compose exec api python -m app.cli create-user <name> --name "<Name>"`. List and delete accounts: `python -m app.cli list-users`, `python -m app.cli delete-user <name>` (asks to type the name again; deletes the account with all its data).

### Ready-made images, without copying files

On every change to `main`, a GitHub Action (`.github/workflows/images.yml`) builds both images and publishes them as `ghcr.io/fabricefrei/sport-app-api:latest` and `ghcr.io/fabricefrei/sport-app-web:latest`. A NAS then needs only a compose file and a `.env`: in `docker-compose.yml`, replace each `build:` block with the image and let every start look for a newer one:

```yaml
  api:      # and worker
    image: ghcr.io/fabricefrei/sport-app-api:latest
    pull_policy: always
  caddy:
    image: ghcr.io/fabricefrei/sport-app-web:latest
    pull_policy: always
```

An update is then `docker compose up -d` (or Up in a compose GUI). The app on the phone and in the browser takes it over by itself the next time it comes to the front or is pulled down, never during a session; Settings shows the version it runs (date and commit).

### Backups

The worker writes a backup of everything (all accounts) every night from three o'clock on, and the api writes one before an update changes the database. Kept are the last 7 days, 4 weeks and 12 months. The files lie in the `garmin-data` volume under `backups/`; `BACKUP_DIR` names another folder. Each is a ZIP with one CSV file per table, readable without the app. Not in it: `.env`, the Garmin keys (paste them again) and the original Garmin recordings (their numbers and curves are in it). Settings › Backup says when the last one was made and warns when they stop.

**A copy outside the server.** The Android app fetches the newest backup by itself whenever it is opened and there is a new one, and keeps the last 7 days and 12 months inside the app (first account only, because a backup holds everybody's data). No other app can read them there; they go when you remove the app.

**Export** in Settings › Backup saves one as a file: in a browser the newest, in the Android app any of its copies, also without a connection. When the server is gone for good, the app's "Server not reachable" page exports the newest one. The file is not locked: whoever has it can read it.

**Import** in Settings › Backup puts an exported file back, and "Put back" under "On the server" one that lies there. Both replace everything in the app, for every account, and keep what was there as a backup first, so an import can be taken back too. Afterwards everybody signs in again. On a new server: start the app, sign up with any name (the first account may import), then import the file; from then on the accounts from the backup count.

The same on the server, when nobody can sign in:

```bash
docker compose exec api python -m app.cli backups                       # lists them
docker compose exec api python -m app.cli restore sport-2026-12-30-0301.zip

# An exported file
docker compose exec -T api sh -c 'cat > /tmp/copy' < sport-2026-12-30-0301.zip
docker compose exec api python -m app.cli restore /tmp/copy
```

A backup from an older version is brought up to date by itself; one from a newer version needs the app updated first.

### Android app

Besides the web app in the browser, there is an Android app: a shell that opens the same web app from your server, with its own icon, full screen and the theme's colours in the phone's bars. Install https://github.com/fabricefrei/sport-app/releases/latest/download/sport-app.apk on the phone and type your server address on first start; later versions it loads itself and offers them with what is new. It has two home screen widgets: Today (today's training, in the colours of your bird; with Flock in those of the bird of the day's kind of training) and Quick start (start the session or open the coach). How it is built and signed: [android/README.md](android/README.md).

## Licence

The code is MIT licensed, see [LICENSE](LICENSE). The Everkinetic texts stay CC BY-SA 4.0, the muscle outlines in `frontend/assets/muscles/`, `frontend/assets/svg/` and on the figures of the newer exercise videos are adapted from BodyParts3D (© The Database Center for Life Science, CC BY 4.0), free-exercise-db texts are public domain, and the fonts are under the SIL Open Font License.
