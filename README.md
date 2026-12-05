# Saathi demo: field-service API + mobile web app

A working demo backend (Node.js + Express) and a phone-friendly web app for **Saathi**, the voice co-pilot for field technicians. Every action is a clean API that Gemini calls through function calling, and the app has a working **mic button**: speak in Hindi, Marathi, English or Hinglish and Saathi does the job for you.

## Run it

Requires Node.js 18 or newer. **New to Node.js? Follow the step-by-step [RUN_LOCALLY.md](RUN_LOCALLY.md) guide for Windows and Mac.**

```bash
npm install
npm start
```

Open http://localhost:3000 on your laptop. To open it on a phone, connect the phone to the same Wi-Fi and open `http://<your-laptop-ip>:3000`.

Run the automated check of every endpoint:

```bash
npm test
```

`npm test` runs the API checks and the voice checks. The voice checks use a mock Gemini server (including busy, quota and bad-key errors), so no key is needed.

### Demo clock

So the demo looks the same at any hour, the server's clock starts at **9:30 am IST today** and moves forward in real time. Change it with an environment variable:

```bash
DEMO_CLOCK=13:45 npm start   # start at 1:45 pm
DEMO_CLOCK=live npm start    # use the real time
PORT=8080 npm start          # different port
```

Data is in memory and re-seeded on every start. `POST /api/reset` (or the "Reset demo data" link in the app) restores it.

## Field visit features

| # | Feature | Voice (examples) | Touch | API / Gemini function |
|---|---|---|---|---|
| 1 | Current customer, address and service details | "customer details batao", "address kya hai" | Current visit card → Details | `get_current_visit`, `get_request_details` |
| 2 | Map navigation | "customer kahan hai" (in-app map), "map kholo" (Google Maps) | 🧭 Navigate | `get_customer_location`, `start_navigation` |
| 3 | Visit abort with reason | "visit abort karo, customer ghar pe nahi" | Abort visit → pick reason | `abort_visit` (reason codes from `GET /api/abort-reasons`) |
| 4 | Visit complete / hold | "kaam ho gaya, 850 liye, OTP 4821", "hold karo, part chahiye" | Mark completed / Hold / Resume | `complete_request`, `hold_visit`, `resume_visit` |
| 5 | Dial customer | "customer ko call karo" | 📞 Call | `call_customer` (returns a `tel:` link) |
| 6 | Completion with customer proof | "OTP 4 8 2 1", "signature lo", "photo lo" | Customer proof: Code / Photo / Signature | `verify_customer_otp`, `open_proof_capture`, `POST /api/requests/{id}/proofs` |
| 7 | Next / current / pending visits | "agla kaam", "abhi wala kaam", "baaki kaam" | Next/Current card, Pending filter | `get_next_request`, `get_current_visit`, `get_pending_visits` |

**Gemini drives the app.** Every function result carries a `ui` instruction (`open_job`, `show_map`, `navigate`, `dial`, `open_proof`, `show_list`, `show_next`). The app carries it out as if the technician had tapped: it opens the visit, scrolls to the map, launches Google Maps or the dialer, opens the camera/signature pad, or shows the pending list.

**Customer proof is required to complete** (set `REQUIRE_PROOF=false` to turn this off). Proof is the customer's 4-digit SMS code, a photo of the finished work, or the customer's signature. In the demo, each visit's code is shown on the visit screen (and at `GET /api/requests/{id}/demo-otp`); it is never sent to Gemini. Photos and signatures are kept in memory and served at `/api/requests/{id}/proofs/{proofId}`.

If no visit is named, voice commands act on the current visit (in progress, then on the way, then accepted), or else on the next best visit.

Set `DEMO_DIAL_NUMBER` in `.env` so "call customer" dials your own phone during a demo instead of the made-up customer numbers.

See [DEMO_SCRIPT.md](DEMO_SCRIPT.md) for a step-by-step demo, and [PROTOTYPE.md](PROTOTYPE.md) to share a no-install prototype link (`npm run build:prototype`) or deploy the live Gemini version to Cloud Run (`Dockerfile` included).

## Mic button (voice assistant)

Tap the round mic button at the bottom right, speak, and tap again. Saathi answers aloud and the screen updates as if you had tapped the buttons yourself.

It works in two modes, chosen automatically:

| | With a Gemini API key | Without a key |
|---|---|---|
| How speech is understood | The phone records a short WAV clip, the **server** sends it to Gemini with the technician's context and all 21 function declarations, runs the functions Gemini asks for, and returns Gemini's reply | The browser's own speech recognition (Chrome) turns speech into text, and a built-in keyword parser maps it to the same functions |
| Languages | Any language Gemini understands, replies in the language you spoke | English, Hinglish, and common Hindi and Marathi phrases |
| Conversation | Free-form, remembers context ("and where is she?") | Fixed phrases (see examples in the app) |

**Safety:** anything that changes a job (accept, on the way, start, complete, hold) is never done straight away. Saathi asks "Complete job 001 for Meena Deshmukh?" and shows Yes/No buttons. Say "haan" / "yes" / "ho" or tap Yes. Reading data, notes and GPS updates need no confirmation.

**The API key never reaches the phone.** It is read from `GEMINI_API_KEY` (or a `.env` file) by the server only.

### Set up Gemini

1. Get a free key at https://aistudio.google.com/apikey.
2. Copy `.env.example` to `.env` and put the key after `GEMINI_API_KEY=`.
3. `npm start`. The terminal says `Voice: Gemini (gemini-3.8-flash)`, and the voice panel shows a green Gemini badge.

Optional settings in `.env`: `GEMINI_MODEL` (default `gemini-3.8-flash`; use any model your key can access, such as `gemini-3.6-flash`), `GEMINI_FALLBACK_MODELS` (default `gemini-3.6-flash,gemini-3.1-flash-lite`), `GEMINI_RETRIES` (default 1), `GEMINI_THINKING_LEVEL` (default `low` for fast replies).

### When Gemini is busy

Gemini sometimes answers 503 "high demand" or 429 "quota". Saathi handles this on its own so a demo never stops:

1. It retries the same model once after a short pause.
2. Then it tries each model in `GEMINI_FALLBACK_MODELS`, and remembers the one that worked.
3. If every model fails, it answers with the built-in commands instead of an error. A typed or recognised command is still carried out; a voice clip gets a short spoken note ("Gemini abhi busy hai, mic dobara dabaiye") and the app switches to Chrome's speech recognition for one minute, then goes back to Gemini automatically.

The terminal logs each failed attempt, and `GET /api/voice/status` shows `busy` and the model in use.

### Mic on a phone

Browsers only allow the microphone on `https` or `localhost`. To use the mic from a phone on the same Wi-Fi:

```bash
npm run start:https
```

The terminal prints an address like `https://192.168.1.23:3443`. Open it on the phone, accept the certificate warning once (Advanced → Proceed), and allow the microphone.

### Voice API

| Method and path | Body | Purpose |
|---|---|---|
| `GET /api/voice/status` | | `{ mode: "gemini" or "local", model }` |
| `POST /api/voice/turn` | `{ sessionId?, technicianId, lang?, text? , audio?: { mimeType, data(base64) } }` | One spoken turn. Returns `reply`, `actions` run, `pending` (a question waiting for yes/no), `sessionId` |
| `POST /api/voice/confirm` | `{ sessionId, confirmed: true or false }` | The Yes/No buttons |
| `POST /api/voice/reset` | `{ sessionId }` | Forget the conversation |

Code: `src/voice.js` (server) and `public/voice.js` (mic, WAV recording, speech output).

## Seed data

| Technician | City | Jobs today |
|---|---|---|
| T001 Ravi Patil | Mumbai (Andheri hub) | 6: AC, fridge, washing machine, installation |
| T002 Imran Shaikh | Pune (Kothrud hub) | 4: clinic AC, RO purifier, AC, microwave |
| T003 Suresh Yadav | Thane | 2: geyser, AC service |

Each job has a real Mumbai/Pune/Thane address with landmark and lat/lng, priority (critical, high, medium, low), time slot, SLA deadline, warranty type and dispatcher notes.

## How "next job" is picked

`score = priority weight (critical 1000, high 600, medium 300, low 100)`
`+ 400 if SLA breached, + 250 if due within 60 min, + 100 if due within 3 hours`
`+ 50 if already accepted`
`- 15 per km of road distance`

If a job is already on the way or in progress, that job is returned first. The response lists the `reasons`, so the assistant can explain its choice.

Distance is straight-line × 1.35 (city roads), and ETA assumes 18 km/h two-wheeler speed. Each location response has a Google Maps navigation link.

## Status flow

```
assigned → accepted → en_route → in_progress → completed
          any open status ⇄ on_hold (reason required)
```

Only one job per technician can be in progress. Repeating the same status is harmless, which matters for voice. Completing a job that was never started walks it through the steps automatically.

## Voice-friendly by design

- **One argument object per action.** Path, query and body are merged, so `{ requestId, technicianId, ... }` works everywhere.
- **Loose job references.** `requestId` takes the full id (`SR-261204-001`), only the last digits (`1`, `007`), or part of the customer name (`meena`).
- **`speech` in every response.** A short sentence ready to be read aloud, including errors.
- **Clear errors.** `{ error: { code, message } }` with codes such as `INVALID_TRANSITION`, `ANOTHER_JOB_IN_PROGRESS`, `MISSING_PARAM`.

## API

Base URL `http://localhost:3000`. Technician defaults to `T001` where it is optional.

| Gemini function | Method and path | Purpose |
|---|---|---|
| `list_my_requests` | `GET /api/technicians/{technicianId}/requests?status=&includeClosed=&lat=&lng=` | Today's jobs |
| `get_next_request` | `GET /api/technicians/{technicianId}/next-request?lat=&lng=` | Best job to do next |
| `get_request_details` | `GET /api/requests/{requestId}` | Full job details |
| `get_customer_location` | `GET /api/requests/{requestId}/location?lat=&lng=` | Address, distance, ETA, Maps link |
| `accept_request` | `POST /api/requests/{requestId}/accept` | Accept a job |
| `mark_on_the_way` | `POST /api/requests/{requestId}/on-the-way` | Leaving for the customer, returns customer message |
| `start_request` | `POST /api/requests/{requestId}/start` | Start work on site |
| `complete_request` | `POST /api/requests/{requestId}/complete` | Close with `resolutionNotes`, `partsUsed`, `amountCollected`, `customerOtp` |
| `update_request_status` | `POST /api/requests/{requestId}/status` | Any status, e.g. `on_hold` with `note` |
| `add_request_note` | `POST /api/requests/{requestId}/notes` | Save a note |
| `get_day_summary` | `GET /api/technicians/{technicianId}/summary` | Done, open, past SLA, collected |
| `update_my_location` | `PUT /api/technicians/{technicianId}/location` | Set GPS position |

Other endpoints: `GET /api/health`, `GET /api/technicians`, `GET /api/technicians/{id}`, `POST /api/reset`.

### Gemini tool layer

- `GET /api/tools` returns the function declarations (also saved as [`gemini-tools.json`](gemini-tools.json); regenerate with `npm run tools`) plus the endpoint each maps to.
- `POST /api/tools/call` with `{ "name": "...", "args": { ... } }` runs a function exactly as Gemini's `functionCall` would send it, and returns `{ name, response }` ready to send back as the `functionResponse`.

So the later Gemini integration is: send the user's speech with `tools` from `/api/tools`, and for every `functionCall` Gemini returns, POST it to `/api/tools/call`.

The app has a **Voice tool console** section to try these calls and hear the `speech` read aloud by the browser.

## Postman collection

The `postman/` folder has a ready-made collection covering every endpoint, including Gemini-style `/api/tools/call` examples and expected error cases.

1. Start the server with `npm start`.
2. In Postman, click **Import** and drop in both files from `postman/`:
   - `Saathi.postman_collection.json`
   - `Saathi-Local.postman_environment.json`
3. Pick **Saathi Local** in the environment dropdown at the top right.
4. Run the requests folder by folder, or right-click the collection and choose **Run collection**. Every request has tests (65 requests, 130 checks). Folder **4b. Visit features** covers current/pending visits, navigation, call, proof, hold and abort. The **5. Voice assistant** folder shows a full spoken conversation as text.

Variables: `baseUrl` (default `http://localhost:3000`), `technicianId` (T001, T002, T003) and `jobId`. "Next best job" saves its job into `jobId`, so the "Work a job" folder acts on it. Run **0. Setup → Reset demo data** to start over. To regenerate the files after changing the API, run `node postman/build.js`.

## curl examples

```bash
B=http://localhost:3000/api

# Today's jobs for Ravi
curl -s $B/technicians/T001/requests

# What should I do next?
curl -s $B/technicians/T001/next-request

# Next job ranked from a different position (Vile Parle)
curl -s "$B/technicians/T001/next-request?lat=19.1009&lng=72.8494"

# Details, using the customer's name
curl -s $B/requests/meena

# Where is the customer, how far, Maps link
curl -s $B/requests/1/location

# Accept, leave, start
curl -s -X POST $B/requests/1/accept
curl -s -X POST $B/requests/1/on-the-way
curl -s -X POST $B/requests/1/start

# Note and completion
curl -s -X POST $B/requests/1/notes -H 'Content-Type: application/json' \
  -d '{"note":"MCB rating too low, advised 20A"}'
curl -s -X POST $B/requests/1/complete -H 'Content-Type: application/json' \
  -d '{"resolutionNotes":"Replaced capacitor, cleaned filters","partsUsed":["capacitor 45uF"],"amountCollected":850,"customerOtp":"4821"}'

# Put a job on hold
curl -s -X POST $B/requests/3/status -H 'Content-Type: application/json' \
  -d '{"status":"on_hold","note":"Customer not at home"}'

# Update GPS location
curl -s -X PUT $B/technicians/T001/location -H 'Content-Type: application/json' \
  -d '{"lat":19.1197,"lng":72.8826,"label":"Marol"}'

# Day summary
curl -s $B/technicians/T001/summary

# Gemini-style tool call
curl -s -X POST $B/tools/call -H 'Content-Type: application/json' \
  -d '{"name":"get_next_request","args":{"technicianId":"T002"}}'

# Function declarations
curl -s $B/tools
```

## Project layout

```
src/server.js     Express routes and static app
src/service.js    Business logic (one function per action, returns speech)
src/tools.js      Gemini function declarations and tool dispatcher
src/seed.js       Technicians, customers, jobs
public/           Mobile web app (plain HTML/CSS/JS)
test/smoke.js     End-to-end test of every endpoint
test/voice.js     Voice tests, both modes (mock Gemini)
src/voice.js      Voice assistant: Gemini calls, confirmations, built-in parser
public/voice.js   Mic button, WAV recording, speech output
.env.example      Template for GEMINI_API_KEY and options
DEMO_SCRIPT.md    Voice commands for each feature, in demo order
PROTOTYPE.md      Sharing the prototype, Cloud Run deploy, demo-video walkthrough
prototype/        Browser-only build (one HTML file, no server or key)
Dockerfile        Container for Cloud Run
postman/          Postman collection, environment and generator
gemini-tools.json Generated function declarations
```
