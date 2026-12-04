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

## 7. Stop and restart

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

**"Hear it" makes no sound**
Turn up the volume and make sure the "Read answer aloud" box in the Voice tool console is ticked. Some browsers need one tap on the page before they will speak.

## Try these during a demo

1. On "Next best job", tap **Go now**, then **Start work**, then **Complete** and fill in what was fixed.
2. Watch the counters at the top update, and the next job change.
3. Tap **Hear it** to hear what the voice assistant will say.
4. Open **Voice tool console** at the bottom, pick `get_next_request`, and tap **Run**. This is exactly the call Gemini will make later.

For the full API list and curl examples, see `README.md`.
