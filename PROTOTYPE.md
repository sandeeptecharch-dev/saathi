# Saathi prototype: how to share it and how to film it

There are two versions. Use both.

| | Browser prototype | Live Gemini version |
|---|---|---|
| What it is | The whole app in one HTML file: sample data, all 7 visit features, voice commands, proof capture | The Node.js app with Gemini function calling, hosted on Google Cloud Run |
| Voice | Phone/Chrome speech recognition and built-in Hindi, Hinglish, English commands, plus tap-to-say phrases | Any language Gemini understands, natural conversation |
| Needs | Nothing. No server, no npm, no API key | A Google Cloud project with billing, and your Gemini key stored as a secret |
| Data | Each visitor has their own copy that resets on reload | Shared by everyone using the link (use "Reset demo data" before filming) |
| Best for | Judges opening a link on their phone | Your demo video and live demo |

## 1. Browser prototype

File: `prototype/saathi-prototype.html` (rebuild it with `npm run build:prototype` after changing the app).

Put it on any https host so the microphone works on phones. Pick one:

- **Netlify Drop (2 minutes):** sign in at https://app.netlify.com/drop, drag the `prototype` folder onto the page, rename `saathi-prototype.html` to `index.html` first. You get an https link.
- **GitHub Pages:** create a public repository, upload the file as `index.html`, then Settings → Pages → Deploy from branch `main`. Link: `https://<your-user>.github.io/<repo>/`.
- **Firebase Hosting:** `npm i -g firebase-tools`, `firebase init hosting` (public folder: `prototype`), copy the file to `prototype/index.html`, `firebase deploy`.

A claude.ai copy is also published (link in the project thread). It is private until you use its Share menu. There, the mic works only for people in your organization; everyone else uses the tap-to-say phrases or types.

Nothing in the prototype contains your API key.

## 2. Live Gemini version on Cloud Run

Run these once from the `saathi-demo` folder, with the Google Cloud CLI installed and signed in (`gcloud auth login`). Replace `MY_PROJECT`.

```bash
gcloud config set project MY_PROJECT
gcloud services enable run.googleapis.com cloudbuild.googleapis.com secretmanager.googleapis.com artifactregistry.googleapis.com

# Store the Gemini key as a secret (it is never put in the image or the code)
printf '%s' 'PASTE_YOUR_GEMINI_KEY' | gcloud secrets create gemini-api-key --data-file=-
PROJECT_NUMBER=$(gcloud projects describe MY_PROJECT --format='value(projectNumber)')
gcloud secrets add-iam-policy-binding gemini-api-key \
  --member="serviceAccount:${PROJECT_NUMBER}-compute@developer.gserviceaccount.com" \
  --role=roles/secretmanager.secretAccessor

# Build and deploy (Mumbai region). One instance keeps the in-memory demo data consistent.
gcloud run deploy saathi --source . --region asia-south1 --allow-unauthenticated \
  --max-instances 1 --set-secrets GEMINI_API_KEY=gemini-api-key:latest \
  --set-env-vars DEMO_DIAL_NUMBER=+91XXXXXXXXXX
```

It prints a `https://saathi-....run.app` link. Open it on your phone, allow the microphone, and the badge shows "Gemini".

Protecting your key on a public link: the key stays on the server, each visitor is limited to 20 voice turns a minute (`VOICE_RATE_LIMIT`), and you should also set a spending cap or quota for the key in Google AI Studio / Cloud Console. Delete the service after judging with `gcloud run services delete saathi --region asia-south1`.

## 3. Demo video walkthrough (about 2.5 minutes)

Film the phone screen (Android: built-in screen recorder with microphone on). Use the Cloud Run link for real Gemini voice; the browser prototype works too. Tap **Reset demo data** first.

| Time | Show | Say / do |
|---|---|---|
| 0:00 | Home screen | "Ravi is an AC technician in Mumbai. He can't type while on a ladder or a bike. Saathi lets him run his day by voice." |
| 0:15 | Mic → **"Agla kaam kya hai?"** | Saathi picks Meena's critical AC job and says why (priority, SLA, distance) |
| 0:30 | **"Job 1 shuru karo"** → **"Haan"** | Card turns to Current visit. Point out it asked before changing anything |
| 0:45 | **"Customer ki details batao"** | Visit opens: address, landmark, phone, appliance, warranty |
| 1:00 | **"Map kholo"** | Google Maps navigation link opens |
| 1:10 | **"Customer ko call karo"** | Dialer opens with the number |
| 1:20 | **"Kaam ho gaya"** → **"Haan"** | Saathi refuses: customer proof needed, proof screen opens |
| 1:30 | **"Signature lo"**, sign with a finger, Save. Or **"OTP 4 8 2 1"** | Proof added |
| 1:45 | **"Kaam ho gaya, capacitor badla, 850 liye"** → **"Haan"** | Completed within SLA, ₹850 in the counter |
| 2:00 | **"Fatima ka visit abort karo, customer ghar pe nahi"** → **"Haan"** | Aborted with reason *Customer not available* |
| 2:10 | **"Baaki kaam kitne hain?"** | Pending list on screen, read aloud |
| 2:20 | Open Voice tool console, run `get_next_request` | "Every voice command is a Gemini function call into the same 21 APIs." |
| 2:30 | End card | "Saathi: built with Gemini function calling, for India's field workforce." |

Tips: speak a little slower than normal, keep the phone 20 cm away, and record in a quiet room. If Gemini is busy, Saathi switches to built-in commands on its own, so keep going.
