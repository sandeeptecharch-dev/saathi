# Saathi demo: field-service API + mobile web app

A working demo backend (Node.js + Express) and a phone-friendly web app for **Saathi**, the voice co-pilot for field technicians. Every action is a clean API that Gemini can later call through function calling. Gemini is **not** wired in yet.

## Run it

Requires Node.js 18 or newer.

```bash
npm install
npm start
```

Open http://localhost:3000 on your laptop. To open it on a phone, connect the phone to the same Wi-Fi and open `http://<your-laptop-ip>:3000`.

Run the automated check of every endpoint:

```bash
npm test
```

### Demo clock

So the demo looks the same at any hour, the server's clock starts at **9:30 am IST today** and moves forward in real time. Change it with an environment variable:

```bash
DEMO_CLOCK=13:45 npm start   # start at 1:45 pm
DEMO_CLOCK=live npm start    # use the real time
PORT=8080 npm start          # different port
```

Data is in memory and re-seeded on every start. `POST /api/reset` (or the "Reset demo data" link in the app) restores it.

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
gemini-tools.json Generated function declarations
```
