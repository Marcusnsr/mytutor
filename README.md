# MyTutor

A desktop app for macOS that tutors you from your own study material. You add your lecture notes and slides, it finds out what you already know, and then it teaches you the rest one step at a time.

Reading slides again before an exam rarely shows you what you don't understand. MyTutor asks questions all the time, keeps track of every concept, and brings things back when you are about to forget them.

![A lesson on Bayes' theorem](docs/lesson.png)

| Dashboard | Concept map |
| --- | --- |
| ![Dashboard](docs/overview.png) | ![Concept map](docs/map.png) |

*The screenshots show the built-in sample subject with example progress.*

## What it does

1. **Add sources**: PDFs, photos of notes or slides, Markdown or text. Files are copied into the app and stay on your Mac.
2. **Build the concept map**: the tutor reads everything and lays out topics, concepts and prerequisites, with page references.
3. **Assess**: an adaptive quiz that finds the edge of what you know and fills in your dashboard.
4. **Learn**: a few questions first, then a plan you approve, then one step at a time: *predict, teach, check*. The tutor cites your sources (`[S1 p.34]` opens the PDF at that page) and draws figures.
5. **Practice**: adaptive problems with a hint ladder; outcomes feed mastery.
6. **Mock exams**: timed, mixed multiple-choice and written answers, graded with partial credit.

The first time you open it, a short **welcome tour** helps you connect an API key, adds a sample subject ("Probability", with a ready-made concept map) and shows you every screen. You can skip it, and replay it later from Settings.

The dashboard shows mastery per topic and concept, what to learn next, what is due for review, and a day-by-day study plan up to your exam date.

## Running it

```bash
npm install
npm run dev          # development
npm run dist         # build a .dmg into dist/ (unsigned)
```

`npx electron-builder --mac --arm64 --dir` builds an unpacked `dist/mac-arm64/MyTutor.app`.

### Connecting to Claude

The tutor runs on Anthropic's Claude models, and you use **your own API key** from the [Anthropic Console](https://console.anthropic.com/settings/keys). You pay per use, and each session shows an estimated cost. The key is checked with Anthropic when you add it, and then stored encrypted with the macOS keychain. There is no server in between: your files stay on your Mac, and only the parts the tutor needs are sent to Anthropic.

You can look around in the sample subject without a key.

### Dictation and read-aloud (free, on-device)

- Dictation uses [whisper.cpp](https://github.com/ggml-org/whisper.cpp) (MIT), **bundled inside the app** for both Apple Silicon (with Metal GPU acceleration) and Intel. Nothing to install: the first time you press the mic, the English speech model (~150 MB) downloads automatically. Audio never leaves the Mac. ⌘D dictates in a session.
- Read-aloud uses the macOS system voices.

### Installing on another Mac

`npm run dist` builds two installers in `dist/`: `MyTutor-<version>-arm64.dmg` (Apple Silicon, M1 and newer) and `MyTutor-<version>-x64.dmg` (Intel). The builds are unsigned, so the first launch needs **System Settings → Privacy & Security → Open Anyway** (or `xattr -dr com.apple.quarantine /Applications/MyTutor.app` if macOS says the app is "damaged").

The bundled whisper binaries live in `resources/bin/{arm64,x64}/`. They were built from whisper.cpp v1.9.5 with `-DBUILD_SHARED_LIBS=OFF -DGGML_NATIVE=OFF -DCMAKE_OSX_DEPLOYMENT_TARGET=12.0`, plus Metal for arm64. The app icon is `build/icon.svg` (exported to `build/icon.icns`).

## How mastery works

The model grades answers; code turns grades into numbers (`src/shared/mastery.ts`):

- **Knowledge**: Bayesian knowledge tracing per concept. Multiple-choice guessing (1/n), your confidence, and the kind of evidence (probe, check, problem, exam) set how far each answer moves the estimate. A confident wrong answer counts as a misconception and pulls harder.
- **Memory**: a stability value in days decays recall between practice and grows with spaced successes. "Mastered" means p ≥ 0.9 with recall ≥ 80%; a concept you knew but haven't touched in a while shows as *due for review*.

## Layout

```
src/main/          Electron main process
  llm/             engines: api.ts (Messages API), claudecode.ts (Agent SDK, for local development only), engine.ts (shared interface)
  tutor/           prompts/*.md, tools.ts (tutor tools), session.ts (turn orchestration)
  ingest.ts        PDF/image/text → pages; concept map building; source search
  exam.ts          mock exam generation + grading
  whisper.ts       local speech-to-text
  store.ts         JSON files under ~/Library/Application Support/MyTutor/data
src/shared/        types + mastery model (used by both processes)
src/renderer/      React UI
```

## Credits and license

The teaching method and much of the prompt doctrine (probe, the two principles, planning, predict/check, practice) are adapted from [LearnHarness](https://github.com/amosblomqvist/learnharness) by Amos Blomqvist, licensed AGPL-3.0. MyTutor is therefore also AGPL-3.0 (see `LICENSE`): if you distribute it, or let others use it, you must offer them the source.
