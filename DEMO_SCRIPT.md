# Saathi voice demo script

About 6 minutes. Every step works by voice (mic button) and by touch.

## Before you start

1. `npm start` (or `npm run start:https` to use the mic from a phone). Open the app, technician **Ravi Patil · Mumbai**.
2. Click **Reset demo data** at the bottom so the day starts fresh at 9:30 am.
3. Optional: put `DEMO_DIAL_NUMBER=<your mobile>` in `.env` so "call customer" rings your own phone.
4. Tap the round mic, speak, tap again. Saathi answers aloud and the screen changes on its own.
   Anything that changes a visit asks first: answer **"haan"** or tap **Yes, do it**.

With a Gemini key you can say these any way you like, in Hindi, Marathi, English or Hinglish. Without a key, use phrases close to the ones below (Chrome only).

## The script

| # | Feature | Say | What the audience sees |
|---|---|---|---|
| 7 | Next visit | **"Agla kaam kya hai?"** | Saathi names Meena Deshmukh (critical AC job, 2.2 km) and explains why it is first |
| 7 | Start it | **"Job 1 shuru karo"** → **"haan"** | Card turns to *Current visit · In progress* |
| 1 | Current customer and service details | **"Customer ki details batao"** | Job screen opens: name, phone, address, landmark, map, appliance, issue, warranty, dispatcher note |
| 2 | Map navigation | **"Customer kahan hai?"** then **"Map kholo"** | In-app map, then Google Maps turn-by-turn opens (or a button to open it) |
| 5 | Dial number | **"Customer ko call karo"** | Phone dialer opens with the customer's number |
| 6 | Completion needs proof | **"Kaam ho gaya, capacitor badla"** → **"haan"** | Saathi refuses politely and opens the *Customer proof* section |
| 6 | Proof: signature | **"Signature lo"** | Signature pad opens; let the customer sign, tap **Save signature** |
| 6 | Proof: photo (touch) | Tap **📷 Photo → Take photo of finished work** | Camera opens; the photo appears as a proof thumbnail |
| 6 | Proof: customer code | **"OTP 4 8 2 1"** (the code is shown on screen as "Demo: the customer's SMS code") | "Customer code verified" |
| 4 | Visit complete | **"Kaam ho gaya, capacitor badla, 850 liye"** → **"haan"** | Completed within SLA, ₹850 added to the counter |
| 4 | Visit hold | **"Job 2 hold karo, part chahiye"** → **"haan"** | Arjun's visit goes on hold with the reason |
| 3 | Visit abort with reason | **"Fatima ka visit abort karo, customer ghar pe nahi"** → **"haan"** | Visit closed as *Aborted · Customer not available* |
| 7 | Pending visits | **"Baaki kaam kitne hain?"** | List switches to *Pending*, Saathi reads the first three |
| 7 | Current visit | **"Job 2 phir se shuru karo"** → **"haan"**, then **"Abhi wala kaam"** | Arjun's visit is resumed and shown as the current visit |
| - | Wrap up | **"Aaj ka hisaab"** | "1 of 6 jobs completed, 4 open, 1 aborted. Collected 850 rupees." |

### Marathi and English versions

- "पुढचं काम कोणतं?" / "What's my next visit?"
- "ग्राहकाची माहिती सांगा" / "Customer details please"
- "नकाशा उघडा" / "Start navigation"
- "ग्राहकाला फोन लावा" / "Call the customer"
- "काम झाले, OTP 4821" / "Job done, code 4821"
- "व्हिजिट रद्द करा, ग्राहक घरी नाही" / "Abort this visit, wrong address"
- "बाकी कामं किती?" / "Show pending visits"

(Built-in mode understands the English and Hinglish phrases best; Marathi works best with a Gemini key.)

## Abort reasons Saathi understands

Customer not available · customer refused · wrong address · spare part not available · site unsafe · customer asked to reschedule · other (your words are saved as details).

## If something goes wrong

- **"Gemini is busy"**: carry on, Saathi switches to simple commands for a minute and back by itself.
- **The dialer or Maps did not open**: tap the button Saathi put in the voice panel. Browsers sometimes block opening apps without a tap.
- **Want to start over**: "Reset demo data" at the bottom of the page.
