# Seat Alert

Tells you when a train has seats in **current booking**: the berths still empty after the chart is made. IRCTC calls them `CURR_AVBL`. There is a window for your PC and an [app for your Android phone](#the-android-app). You book the ticket yourself.

## Set up the PC version once

1. In this folder, run `npm install --ignore-scripts`. It downloads RailKit's package, which looks up the seats.
2. Double-click **Start Seat Alert.bat**.
3. Press **Get a key**, sign up on railkit.in, make a key, paste it in and press **Save key**.
4. For phone alerts without the Android app, tick **Also alert my phone** and follow the two steps shown.
5. Press **Send a test alert**.

## Use the PC version

Fill in the train, the two station codes, the date and the time it leaves *your* station. Tick your classes and press **Start watching**.

- **It starts when the chart is due**: 8 PM the evening before for trains that leave from 5:01 AM to 2 PM, and 10 hours before for the rest. If you board far from the train's first station, the chart is made earlier, so tick **Start checking now**.
- **It tells you once** when a class opens, and again if it fills up and reopens.
- "Ordinary booking" in an alert means that normal tickets are still on sale. RAC and waiting list never count as seats.
- **Keep the window open and the PC on**, plugged in, with the lid open. It keeps the PC awake, but it can't check while the PC is off.
- If three checks in a row fail, it says so. No alert should mean no seats, not a broken check.
- If Windows is on Do Not Disturb, the notification waits quietly in the corner. The window still comes to the front.

## The Android app

The same watch as an app on your phone, with its own notifications. It runs online, so your PC can be off and the app can be closed.

**Put it online (once)**

1. In Seat Alert on this PC, save your RailKit key.
2. Double-click **Put Seat Alert online.bat**. Sign in to your own Vercel account (the free Hobby plan is for personal use, like this) and choose a passcode.
3. Open the address it shows in **Chrome on your phone** and type the passcode.
4. Press **Install app**. If the button isn't there, use Chrome's menu, then **Add to Home screen**.
5. Open Seat Alert from your home screen and press **Turn on alerts**. A test alert should arrive within seconds.

**Use it**

- Type the train number and press **Find**, then pick your stations from the list. Finding a new train uses one RailKit request, and the phone remembers it.
- If RailKit doesn't know the train, press **Type the stations myself**.
- **One watch at a time.** Alerts go to the phone that started it. **Check now** uses one check.
- If alerts come late, let the app run freely: Android Settings, Apps, **Seat Alert** (and **Chrome**), Battery, **Unrestricted**.
- It shares your RailKit limit with the PC version. It tells you how many checks a watch needs, but it doesn't count what you have used this month.

**Look after it**

- **It runs on Vercel, a hosting company**, which holds your RailKit key and passcode. Anyone with the address still needs the passcode. Alerts reach your phone, encrypted, through Google's notification service.
- **To update it, or change the key or passcode**, run the same file again. A watch that is running finishes on the old version. After changing the key, send a test alert from the app.
- **To take it down**, open vercel.com, choose **seat-alert**, then Settings, and delete the project.

**Or deploy from GitHub instead of the .bat file**

1. On vercel.com, choose **Add New**, then **Project**, and import this repository.
2. Set **Root Directory** to `online`.
3. Add two environment variables: `RAILKIT_API_KEY`, and `PASSCODE` with at least 10 characters.
4. Press **Deploy**, open the address in Chrome on your phone, and carry on from step 3 above.

Every push then updates the app. After changing a variable, redeploy. Use this or the .bat file, not both, because they set the project up differently.

## Good to know

- **RailKit's free plan allows 50 checks a month.** That is about one trip with a check every 15 minutes. Paid plans allow more: type your plan's number in the window.
- **RailKit is not part of IRCTC or Indian Railways.** Its numbers can be late or wrong, so check on IRCTC before you travel to the station.
- **Why not IRCTC itself?** It refuses automated visits ("Access Denied"), and ixigo's terms don't allow them.
- RailKit's package is scrambled, so nobody can read what it does. Seat Alert runs it without access to your files or other programs. It does have internet access, and it gets your key and the train you ask about.
- Your key is encrypted for your Windows account. Your trip is in `data`. Don't share that folder.
- This is for your own trips. RailKit's terms don't allow passing its data on to others.

## For developers

- `python -m unittest discover tests` runs the checks, with stand-ins for RailKit and the phone service.
- `online/` is the Android app, an installable web page: `workflows/watch.js` is the watch, `public/trip.js` the rules (the same as in `watch.py`), `public/sw.js` what shows the alerts on the phone, `server/` what the page talks to, and `put_online.py` puts it on Vercel. In that folder, `npm ci --ignore-scripts` and then `npm test` run its checks, also with stand-ins.
- `watch.py` decides when to check and when to tell you, `check.mjs` asks RailKit, `notify.py` shows the alerts, and `app.py` is the window.
- On another PC: Python with `pip install pywin32`, and Node.js 24 or newer.
