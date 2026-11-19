# MyTutor

A local-first desktop tutor (macOS) that teaches you from your own material.

1. **Add sources**: PDFs, photos of notes or slides, Markdown or text. Files are copied into the app and stay on your Mac.
2. **Build the concept map**: the tutor reads everything and lays out topics, concepts and prerequisites, with page references.
3. **Assess**: an adaptive quiz that binary-searches the edge of what you know. It seeds your mastery dashboard.
4. **Learn**: probe → plan (a dependency map you approve) → teach one step at a time with *predict → teach → check*, citing your sources (`[S1 p.34]` opens the PDF at that page) and drawing SVG visuals.
5. **Practice**: adaptive problems with a hint ladder; outcomes feed mastery.
6. **Mock exams**: timed, mixed multiple-choice and written answers, graded with partial credit.

On first launch a short **welcome tour** connects your Claude subscription (or an API key), adds a free sample subject ("Probability", with its concept map pre-built) and walks through every screen. Skip it any time; replay it from Settings.

The dashboard shows mastery per topic and concept, what to learn next, what is due for review, and a day-by-day study plan up to your exam date.

## Running it

```bash
npm install
npm run dev          # development
npm run dist         # build a .dmg into dist/ (unsigned)
```

`npx electron-builder --mac --arm64 --dir` builds an unpacked `dist/mac-arm64/MyTutor.app`.

### Connecting to Claude

Every user connects **their own** Claude account; nothing runs on anyone else's. The welcome tour (or *Settings → Claude connection*) offers two ways:

- **Claude subscription (default).** Uses the Claude plan you already pay for (Pro, Max, Team…; the free plan doesn't include Claude Code), so there's no extra cost; usage counts toward your plan's limits. MyTutor drives the [Claude Code](https://code.claude.com/docs/en/setup) installed on your Mac. *Install and sign in* opens Terminal, runs the official installer if needed (`curl -fsSL https://claude.ai/install.sh | bash`) and starts the browser sign-in (`claude auth login`). MyTutor never sees your credentials; it only reads `claude auth status`. For the tutor, Claude Code's built-in tools, CLAUDE.md files, MCP servers and claude.ai connectors are all disabled, so it only sees MyTutor's own tools. Claude Code keeps a copy of each tutor conversation under `~/.claude/projects/` (that is how sessions resume).
- **Anthropic API key.** Pay-as-you-go with a key from [console.anthropic.com](https://console.anthropic.com/settings/keys). It's verified with Anthropic (free) and stored encrypted in the macOS keychain. Each session shows an estimated cost.

> **Before going public:** Anthropic's Agent SDK terms say third-party apps may not offer claude.ai (subscription) login to their users without prior approval. Using it for personal, non-commercial testing among friends is a grey zone; before a public or paid release, get Anthropic's approval or make API keys the default.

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
  llm/             engines: api.ts (Messages API), claudecode.ts (Agent SDK), engine.ts (shared interface)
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
