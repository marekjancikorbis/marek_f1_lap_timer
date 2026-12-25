<div align="center">

<a href="https://marek-f1-lap-timer.web.app"><img src="docs/readme/hero.webp" alt="Purple Sector on three phones: the home screen, a live drive 1.37 seconds ahead with a purple second sector, and the speed graphs of a lap" width="100%"></a>

<br><br>

[![Open the app](https://img.shields.io/badge/Open_the_app-9d5cff?style=for-the-badge&logo=googlechrome&logoColor=white)](https://marek-f1-lap-timer.web.app)
[![Download for Android](https://img.shields.io/badge/Download_for_Android-1fd27a?style=for-the-badge&logo=android&logoColor=white)](https://github.com/marekjancikorbis/marek_f1_lap_timer/releases/latest/download/purple-sector.apk)
[![MIT license](https://img.shields.io/badge/License-MIT-ffbe1a?style=for-the-badge)](LICENSE)

**A GPS lap timer that turns any closed road into a circuit.**<br>
Sector times in Formula 1 colours, a live gap to the lap you are chasing, and friends to beat.

[Tour](#the-tour) · [Colours](#purple-green-yellow) · [Accuracy](#how-a-phone-times-a-lap) · [Architecture](#no-backend) · [Run it](#run-it-yourself) · [License](#license)

</div>

<br>

<p align="center"><img src="docs/readme/lap.svg" alt="Animation: a car drives the Ecce Homo hill-climb. Sector 1 turns green at −0.29, sector 2 purple at −1.37 and sector 3 green at −1.56, a 2:13 lap" width="100%"></p>

<p align="center"><sub>One lap of the Ecce Homo hill-climb in Šternberk, 3.42 km, played at 13× speed.</sub></p>

## The idea

Most lap timers know a fixed list of circuits. Purple Sector times **whatever you draw on the map**: a hill-climb, a closed rally stage, a kart track, the circuit at your next track day. Put the phone in its mount and drive.

| | |
|---|---|
| **Draw it** | Tap points on the map and they snap to the road. One way or a loop, standing or rolling start. |
| **Chase it** | Race your best lap, a friend's lap, the route record or your own best sectors combined. |
| **Read it at a glance** | One huge number in one colour. Turn the phone sideways and the gap fills the screen. |
| **Trust it** | Sector times are accurate to about 0.07 s in simulated drives with 1 Hz phone GPS. |
| **Lose signal** | The drive keeps running offline, and results sync when the signal returns. |

## The tour

<p align="center"><img src="docs/readme/routes.webp" alt="Any road is a circuit: the Explore map, a route leaderboard, picking a rival before the drive, and the list of your laps" width="100%"></p>

<p align="center"><img src="docs/readme/drive.webp" alt="Lights out, eyes up: the start countdown, a green gap of −0.29, a purple gap of −1.37, and the result with three sector times" width="100%"></p>

<p align="center"><img src="docs/readme/analyse.webp" alt="Find the lost tenths: sector gaps, speed and gap graphs, the map replay, and a comparison of two laps" width="100%"></p>

<p align="center"><img src="docs/readme/social.webp" alt="Post it, get beaten, go back: the home screen, a feed with likes and comments, a driver profile, and notifications" width="100%"></p>

<sub>Real screens from version 1.2.0, in the Mono theme. The drivers, laps and times are sample data, and the drive uses the app's built-in simulator. Maps © Mapbox, © OpenStreetMap.</sub>

## Purple, green, yellow

| | On a public route | On a private route |
|---|---|---|
| 🟪 **Purple** | Faster than the route record *and* your own best | Faster than your own best in that sector |
| 🟩 **Green** | Faster than your own best | Faster than the lap you are racing |
| 🟨 **Yellow** | Slower | Slower |

Every colour also comes with a label, a sign or a position, so it is never the only signal.

<p align="center"><img src="docs/readme/sectors.webp" alt="The Ecce Homo route drawn in its three sector colours, with a 2:13.62 lap: sector 1 purple, sector 2 green, sector 3 yellow" width="100%"></p>

### Seven themes, one meaning

Pick the look you like. The sector colours stay the same in all of them, because purple has to mean purple.

<p align="center"><img src="docs/readme/themes.webp" alt="The home screen in seven themes: Mono, Navy and red, Teal and mint, Lavender and lime, Red and yellow, Indigo, and Green" width="100%"></p>

## How a phone times a lap

Phone GPS reports about once a second. At 100 km/h that is **one position every 28 metres**, so waiting for the first position past the line can be almost a second late. Purple Sector works out the moment you crossed it instead:

<p align="center"><img src="docs/readme/gate.svg" alt="Diagram: a sector gate between two GPS positions one second apart. The crossing is worked out as 41.571 s instead of 42.000 s" width="100%"></p>

Over 540 simulated gates, that cuts the typical error from **602 ms to 73 ms**:

<p align="center"><img src="docs/readme/accuracy.webp" alt="Histogram of timing errors over 540 gates: 73 ms RMS with interpolation, 602 ms RMS when taking the first position past the line" width="100%"></p>

The engine is plain TypeScript with no UI, in [`packages/timing`](packages/timing/src). Open a section to go deeper:

<details>
<summary><b>Finding the car on the route, and the maths</b></summary>
<br>

The route polyline is resampled every ~2 m. Each fix is projected onto it to get **s** (distance along the route) and **e** (lateral offset). The search only looks in a window around the last known `s`, so routes that cross themselves and loops where start = finish just work. Stay more than ~30 m off the line for a few seconds and the run is invalidated.

The crossing time at a gate is interpolated on the GPS timestamps:

$$
t_{\text{cross}} = t_{n-1} + \frac{s_{\text{gate}} - s_{n-1}}{s_n - s_{n-1}} \cdot (t_n - t_{n-1})
$$

Then for every sector *k*, against the reference lap you're racing:

```
split_k  = t_cross_k − t_start          elapsed time at the sector end
sector_k = split_k − split_(k−1)
delta_k  = split_k − ref.split_k         negative = ahead
```

</details>

<details>
<summary><b>Accuracy, measured</b></summary>
<br>

`simulateTrackDrive` models corner-limited speed, braking and a 2.5 m drifting GPS error. The real `LapTimer` runs on it, and `test/accuracy.test.ts` checks the results:

| Simulated drive | Gates | RMS error | p95 | Max |
|---|---:|---:|---:|---:|
| Rally stage, 1 Hz GPS | 280 | 73 ms | 146 ms | 244 ms |
| Rally stage, 5 Hz GPS | 280 | 66 ms | 130 ms | 259 ms |
| Circuit, 1 Hz GPS | 260 | 74 ms | 141 ms | 276 ms |
| Circuit, 5 Hz GPS | 260 | 72 ms | 137 ms | 226 ms |

The surprise: **5 Hz is no better than 1 Hz**. The error comes from GPS position, not from interpolation (with perfect GPS it stays under 60 ms), so fancier curve fitting isn't worth building. Only better fixes help, such as an external 10–25 Hz GNSS receiver.

</details>

<details>
<summary><b>Standing starts</b></summary>
<br>

<p align="center"><img src="docs/readme/start-sequence.webp" alt="Start lights from five seconds to GO. The lap clock starts when the car moves" width="100%"></p>

</details>

<details>
<summary><b>Jump starts without false penalties</b></summary>
<br>

A phone sitting still sees its GPS position wander 3–10 m, so comparing raw positions with a 10 m limit would hand out penalties to drivers who never moved. Instead, the engine:

1. **Anchors** the start by averaging fixes during the countdown, and captures the accelerometer baseline (gravity and mount angle).
2. Counts **motion** only when two independent signals agree: sustained forward acceleration above ~0.1 g for over 300 ms (door slams and revs are filtered out) **and** GPS Doppler speed above ~1.5 m/s (Doppler doesn't drift with the position).
3. Measures the distance moved before GO by **integrating Doppler speed**, forward along the route only, so rolling back on a hill is never penalised.
4. Gives **+5 s only above 10 m**, and the benefit of the doubt whenever the signals disagree.

<p align="center"><img src="docs/readme/jump-start.webp" alt="Illustration: during the countdown raw GPS position drifts past 10 m and a door slam spikes the accelerometer, but Doppler speed stays near zero, so there is no penalty; after GO both signals rise together" width="100%"></p>

A jump-started lap is timed from GO, the penalty goes into sector 1 so no split or colour can profit from it, and the run stays valid.

</details>

## No backend

There is **no server code at all**. The phone does the timing, and one file of [security rules](firestore.rules) does what a server normally would: it decides who can publish a route, checks that a posted lap adds up, and stops map usage before it costs money.

```mermaid
flowchart LR
  subgraph Phone["📱 Phone: PWA or Android (Capacitor)"]
    GPS["GPS + accelerometer"] --> Engine["packages/timing<br/>LapTimer"]
    Engine --> HUD["Drive HUD<br/>delta · sectors · lights"]
    Engine --> Store["Run + 10 m profile"]
    UI["React screens<br/>feed · explore · compare"]
  end

  subgraph Firebase["🔥 Firebase (Spark plan, no server code)"]
    Auth["Auth<br/>email · Google"]
    FS[("Firestore<br/>routes · runs · posts · likes · comments")]
    Rules{{"Security rules<br/>roles · lap consistency · usage caps"}}
    Host["Hosting"]
  end

  Mapbox["🗺️ Mapbox<br/>GL JS · Directions · Static"]

  Store -- "offline queue" --> Rules --> FS
  UI <--> FS
  UI --> Auth
  UI --> Mapbox
  Host -. "serves" .-> Phone
```

<details>
<summary><b>Tech stack</b></summary>
<br>

| Layer | What |
|---|---|
| App | React 18, TypeScript, Vite, React Router, `vite-plugin-pwa` |
| Timing | `packages/timing`: pure TypeScript, tested with Vitest, GPS fixtures and a drive simulator |
| Maps | Mapbox GL JS (dark style), Mapbox Directions for road snapping, Static Images for cards |
| Backend | Firebase Auth, Firestore with security rules, Firebase Hosting |
| Android | Capacitor 7: background geolocation, keep-awake, native Google sign-in, share sheet, local notifications |
| On-device ML | TensorFlow.js + NSFW.js checks profile photos on the phone before upload |
| Type | Archivo (variable), bundled |
| CI/CD | GitHub Actions: tests, rules tests, deploy to Hosting, signed APK as a GitHub release |

</details>

<details>
<summary><b>Project layout</b></summary>
<br>

```
apps/web/                 the app: screens, map, drive HUD
├─ src/screens/           Feed, Explore, Drive, PreDrive, RouteBuilder, Compare, LapDetail, …
├─ src/drive/             drive controller, sounds, GPS logs
├─ src/lib/               data access, Firebase, Mapbox, themes, usage caps
├─ src/styles/            tiles.css (the design system), themes.css (generated)
├─ design/                mockups of every screen, MOTION.md
└─ android/               Capacitor's Android project (built in CI)
packages/timing/          the timing engine + tests + simulator
firestore.rules           the whole "backend"
tests/rules.test.ts       security rules tests (Firestore emulator)
scripts/                  seed scripts for local perf testing
.github/workflows/        deploy.yml (Hosting), android.yml (APK release)
```

</details>

<details>
<summary><b>Security and privacy</b></summary>
<br>

- **Private by default.** Routes are private until published, laps are private until posted.
- **Raw GPS traces never leave their owner.** Comparisons with other people use only the distance-indexed profiles (time and speed every 10 m).
- **Roles are enforced by the server**, not the UI: driver → creator (granted by an admin) → admin (granted by the owner) → owner. Every grant writes an audit entry. A creator can publish 1 route, an admin 5.
- **Hidden means hidden.** Likes and comments on a hidden lap can only be read by its driver and admins.
- **Warnings where it matters**: publishing a route warns that its start and end become public (routes that start at home).
- **Mapbox costs are capped** just under the free tier (45k map loads, 90k Directions requests, 45k static maps a month). At the cap the app shows *Monthly limit reached, back on 1 Dec* instead of a bill.

</details>

<details>
<summary><b>Performance, before and after</b></summary>
<br>

Measured on a seeded driver with 200 laps, phone emulation with 4× CPU slowdown on "Fast 4G" ([`PERFORMANCE_PLAN.md`](PERFORMANCE_PLAN.md)):

| | Before | After |
|---|---:|---:|
| Data per Feed / Drive / Times open | ~13 MB | **~0.1 MB** |
| Firestore reads per open | 200 | **1** |
| *My times*, first open | 11.4 s | **1.1 s** |
| *My times*, open again | 44 s | **53 ms** |
| *Drive* tab | 40 s | **1.1 s** |
| Main JS chunk | 813 KB | **36 KB** + vendor chunks |
| Service worker precache | 3.18 MB | **1.27 MB** |

</details>

## Run it yourself

You need Node 22. The security rules tests and the local emulators also need Java 11 or newer.

```bash
npm install
npm run dev            # the app on http://localhost:5173
npm test               # 44 timing engine tests
npm run test:rules     # 57 security rules tests
npm run build          # production build
```

**No car needed.** Turn on *Simulate the drive* before you start, and a made-up drive runs through the real timing engine at your desk.

<details>
<summary><b>Use local emulators instead of the live project</b></summary>
<br>

```bash
npx firebase emulators:start --only auth,firestore --project marek-f1-lap-timer
VITE_EMULATORS=1 npm run dev
node scripts/seed-perf.mjs 200   # optional: a driver with 200 laps
```

</details>

<details>
<summary><b>Deploying and releasing</b></summary>
<br>

| | How |
|---|---|
| **Web** | Every push to `main` runs the engine tests and rules tests, builds, deploys the Firestore rules, then Firebase Hosting ([`deploy.yml`](.github/workflows/deploy.yml)). By hand: `npx firebase deploy --only hosting` (plus `firestore:rules` / `firestore:indexes` when they change). |
| **Android** | When the app changes, CI builds a **signed APK** and publishes it as the latest GitHub release ([`android.yml`](.github/workflows/android.yml)). The PWA's *Get the Android app* button links straight to it. |
| **Capacitor plugins** | After adding one: `npx cap sync android` in `apps/web` and commit the changed Gradle files. |

Secrets used by CI: `FIREBASE_SERVICE_ACCOUNT`, `ANDROID_KEYSTORE`, `ANDROID_KEYSTORE_PASSWORD`. The Android signing key must never change, or phones refuse the update and Google sign-in stops working.

</details>

## What's next

- **In-person racing**: two cars on the same route with a live gap to each other, a shared countdown for side-by-side starts, over Firebase Realtime Database ([`RACING_PLAN.md`](RACING_PLAN.md))
- A live ghost delta between sectors
- External 10–25 Hz GNSS receivers over Bluetooth (Android)
- Video overlay export: time and delta burned into dashcam footage
- Car profiles and classes
- An iOS app (Capacitor is ready for it)

## Docs

| File | What's in it |
|---|---|
| [`PLAN.md`](PLAN.md) | What the app does and why. Timing rules in section 4; **section 9, Decisions made**, wins over anything older |
| [`apps/web/PRODUCT.md`](apps/web/PRODUCT.md) | Users, the in-car vs paddock moments, product principles |
| [`apps/web/DESIGN.md`](apps/web/DESIGN.md) | Visual design rules and tokens |
| [`apps/web/design/MOTION.md`](apps/web/design/MOTION.md) | The motion spec: springs, durations, reduced motion, what the drive screen may never do |
| [`PERFORMANCE_PLAN.md`](PERFORMANCE_PLAN.md) | Performance work, done and measured |
| [`RACING_PLAN.md`](RACING_PLAN.md) | Planned live racing between two cars |

> [!WARNING]
> **Track days and closed roads only.** Purple Sector is built for circuits, hill-climbs, karting and closed rally stages. Don't time yourself on public roads.

## License

Purple Sector is free to use, change and build on under the [MIT License](LICENSE):

```text
MIT License

Copyright (c) 2026 Marek Jančík

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

The tools in `.claude/skills` are by other authors and keep their own licenses. Map data belongs to Mapbox and OpenStreetMap contributors.

<div align="center">
<br>
<img src="apps/web/public/icon.svg" width="64" alt="">
<br><br>
<sub><b>Purple Sector</b> · purple means fastest ever</sub>
</div>
