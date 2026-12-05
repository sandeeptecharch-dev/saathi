# Run Saathi on your own computer

This guide takes about 10 minutes the first time. You do not need any coding experience.

## 1. Install Node.js (one time only)

Saathi needs **Node.js version 18 or newer**.

**Windows**
1. Go to https://nodejs.org and download the **LTS** version (the "Windows Installer .msi").
2. Run the installer and click Next on every screen. Keep the default options.
3. Close any open Command Prompt windows so the new install is picked up.

**Mac**
1. Go to https://nodejs.org and download the **LTS** version (the "macOS Installer .pkg").
2. Open the file and follow the steps.
   (If you use Homebrew, `brew install node` also works.)

**Check it worked.** Open a terminal:
- Windows: press the Windows key, type `cmd`, press Enter.
- Mac: press Cmd + Space, type `Terminal`, press Enter.

Then type:

```
node -v
```

You should see something like `v22.11.0`. Any number 18 or higher is fine.

## 2. Unzip the project

1. Download `saathi-demo.zip`.
2. Unzip it:
   - Windows: right-click the zip, choose **Extract All**, then **Extract**.
   - Mac: double-click the zip.
3. You now have a folder named `saathi-demo`. Move it somewhere easy, such as your Desktop.

## 3. Open a terminal inside the folder

**Windows:** open the `saathi-demo` folder in File Explorer, click in the address bar at the top, type `cmd`, and press Enter.

**Mac:** open Terminal, type `cd ` (with a space after it), drag the `saathi-demo` folder into the Terminal window, and press Enter.

To confirm you are in the right place, type `dir` (Windows) or `ls` (Mac). You should see `package.json`, `README.md`, `src` and `public`.

## 4. Install and start

Type these two commands, pressing Enter after each:

```
npm install
npm start
```

`npm install` downloads what the app needs. It is only needed the first time and takes under a minute.

When the app is running you will see:

```
Saathi demo running at http://localhost:3000
```

**Leave this window open.** Closing it stops the app.

## 5. Open the app

Open your browser (Chrome works best) and go to:

**http://localhost:3000**

You should see the Saathi screen with Ravi Patil's jobs for today. Use the dropdown at the top right to switch technicians.

## 6. Open it on your phone (optional, great for demos)

Your phone and computer must be on the **same Wi-Fi network**.

1. Find your computer's local IP address:
   - Windows: in a new Command Prompt window type `ipconfig`, and look for **IPv4 Address** under your Wi-Fi adapter, for example `192.168.1.23`.
   - Mac: hold Option and click the Wi-Fi icon in the menu bar. The IP address is shown, for example `192.168.1.23`. Or run `ipconfig getifaddr en0` in Terminal.
2. On your phone's browser, open `http://192.168.1.23:3000` (use your own number).
3. If Windows asks whether to allow Node.js through the firewall, click **Allow** (tick "Private networks").

Note: the "Use phone GPS" button needs a secure connection, so it only works when the app is opened on the computer itself at `localhost`. On the phone over Wi-Fi, everything else works and jobs are measured from the technician's service hub.

## 7. Use the mic button

The round mic button at the bottom right lets you talk to Saathi. Tap it, speak, and tap again (or just stop talking, in built-in mode).

**Without any setup** it uses Chrome's speech recognition and understands common commands such as "agla kaam kya hai", "customer kahan hai", "job 1 shuru karo", "kaam ho gaya, 850 liye", "aaj ka hisaab". Use Chrome for this.

**For full Gemini voice** (any language, natural conversation):

1. Go to https://aistudio.google.com/apikey, sign in with your Google account, and click **Create API key**. Copy it.
2. In the `saathi-demo` folder, make a copy of `.env.example` and name it `.env`.
   - Windows: in Command Prompt run `copy .env.example .env`
   - Mac: in Terminal run `cp .env.example .env`
3. Open `.env` in Notepad (Windows: `notepad .env`) or TextEdit (Mac: `open -e .env`), and paste your key after `GEMINI_API_KEY=` so the line looks like `GEMINI_API_KEY=AIza...`. Save.
4. Stop the app (Ctrl + C) and run `npm start` again. The terminal now says **Voice: Gemini**.

Keep the key private: it stays on your computer and is never sent to the phone. Do not share the `.env` file.

Whenever Saathi is about to change a job (accept, start, complete, hold), it asks first. Say "haan" or "yes", or tap **Yes, do it**.

**Mic on your phone:** phones only allow the microphone on secure (https) pages. Start the app with:

```
npm run start:https
```

The terminal shows an address like `https://192.168.1.23:3443`. Open it on your phone (same Wi-Fi). You will see a "connection is not private" warning because the certificate is made on your laptop: tap **Advanced** then **Proceed**. Then allow the microphone when asked.

## 8. Stop and restart

- To stop: click in the terminal window and press **Ctrl + C**.
- To start again later: open a terminal in the folder (step 3) and run `npm start`. No need to run `npm install` again.

Every restart resets the demo data to the start of the day. You can also click **Reset demo data** at the bottom of the app.

## Handy options

| What you want | Windows (Command Prompt) | Mac |
|---|---|---|
| Use a different port | `set PORT=8080 && npm start` | `PORT=8080 npm start` |
| Use the real time of day | `set DEMO_CLOCK=live && npm start` | `DEMO_CLOCK=live npm start` |
| Start the demo at 1:45 pm | `set DEMO_CLOCK=13:45 && npm start` | `DEMO_CLOCK=13:45 npm start` |
| Check every API works | `npm test` | `npm test` |
| Mic on a phone (https) | `npm run start:https` | `npm run start:https` |

By default the app's clock starts at 9:30 am IST, so the demo looks the same whenever you present it.

PowerShell users on Windows: use `$env:PORT=8080; npm start` instead of `set`.

## Troubleshooting

**`'node' is not recognized` or `command not found: node`**
Node.js is not installed or the terminal was opened before installing. Close the terminal, open a new one, and try `node -v` again. If it still fails, reinstall Node.js and restart your computer.

**`npm ERR! enoent ... package.json`**
You are not inside the `saathi-demo` folder. Go back to step 3. On Windows, if unzipping created `saathi-demo\saathi-demo`, open the inner folder.

**`Error: listen EADDRINUSE ... 3000`**
Port 3000 is already used, often by an earlier Saathi window you left open. Either close that window, or start on another port (see "Handy options") and open `http://localhost:8080`.

**`npm install` fails with a network or certificate error**
You may be on an office network that blocks downloads. Try a home or mobile hotspot connection.

**Windows: "running scripts is disabled on this system" (PowerShell)**
Use Command Prompt (`cmd`) instead of PowerShell, or run `npm.cmd start`.

**Phone cannot open the page**
- Check both devices are on the same Wi-Fi (not guest Wi-Fi, which often blocks devices from seeing each other).
- Make sure the URL starts with `http://`, not `https://`, and ends with `:3000`.
- Allow Node.js through the firewall. Windows: search "Allow an app through Windows Firewall" and tick Node.js for Private networks. Mac: System Settings → Network → Firewall → Options, allow node.

**The page loads but shows no jobs**
Look at the terminal for red error text. Press Ctrl + C and run `npm start` again.

**Mic button does nothing or says the microphone needs https**
On the laptop use `http://localhost:3000`. On a phone use `npm run start:https` and the `https://...:3443` address. If you blocked the microphone earlier, tap the lock icon in the address bar and allow it.

**"This browser has no speech recognition"**
Without a Gemini key, the mic uses Chrome's speech recognition. Use Chrome, or add a Gemini key (step 7), which works in every browser. You can also type commands in the box.

**"Gemini error 400 ... API key" or "403"**
The key in `.env` is wrong or was copied with extra characters. Copy it again from AI Studio and restart.

**"Gemini error 404 ... Model not found"**
Your key cannot use the default model. Add a line `GEMINI_MODEL=gemini-3.6-flash` to `.env` (or another model listed in AI Studio) and restart.

**"Gemini is busy" / "Gemini abhi busy hai" (Gemini error 503 or 429)**
Gemini's servers are overloaded (503 "high demand") or your free quota is used up (429). You do not need to do anything: Saathi retries, tries backup models, and if they are all busy it keeps working with simple commands for a minute (the badge shows "Gemini busy · simple commands"), then goes back to Gemini by itself. Just tap the mic again.

If it happens a lot, set a less busy main model in `.env`, for example `GEMINI_MODEL=gemini-3.6-flash`, or change the backup list with `GEMINI_FALLBACK_MODELS=gemini-3.6-flash,gemini-3.1-flash-lite`. Use model names your key can see in AI Studio. Restart after editing `.env`. If it is a daily quota (429 all day), wait until the next day or enable billing on the key.

**"Hear it" makes no sound**
Turn up the volume and make sure the "Read answer aloud" box in the Voice tool console is ticked. Some browsers need one tap on the page before they will speak.

## Try these during a demo

Follow **DEMO_SCRIPT.md** in the project folder. It lists what to say for each feature (customer details, map navigation, call, completion with customer proof, hold, abort with reason, next/current/pending visits) and what will happen on screen.

Tip: add `DEMO_DIAL_NUMBER=<your mobile>` to `.env` so "call customer" rings your own phone.

To try the API in Postman, import the two files in the `postman` folder (steps in `README.md`). For the full API list and curl examples, see `README.md`.
