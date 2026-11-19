# MyTutor

A local-first desktop tutor (macOS) that teaches you from your own material.

1. **Add sources**: PDFs, photos of notes or slides, Markdown or text. Files are copied into the app and stay on your Mac.
2. **Build the concept map**: the tutor reads everything and lays out topics, concepts and prerequisites, with page references.
3. **Assess**: an adaptive quiz that binary-searches the edge of what you know. It seeds your mastery dashboard.
4. **Learn**: probe → plan (a dependency map you approve) → teach one step at a time with *predict → teach → check*, citing your sources (`[S1 p.34]` opens the PDF at that page) and drawing SVG visuals.
5. **Practice**: adaptive problems with a hint ladder; outcomes feed mastery.
6. **Mock exams**: timed, mixed multiple-choice and written answers, graded with partial credit.

The dashboard shows mastery per topic and concept, what to learn next, what is due for review, and a day-by-day study plan up to your exam date.

## Running it

```bash
npm install
npm run dev          # development
npm run dist         # build a .dmg into dist/ (unsigned)
```

`npx electron-builder --mac --arm64 --dir` builds an unpacked `dist/mac-arm64/MyTutor.app`.

### Connecting to Claude

Every user connects **their own** Anthropic account. Nothing runs on the developer's account.

On first launch MyTutor asks for an Anthropic API key: create one at [console.anthropic.com](https://console.anthropic.com/settings/keys), paste it in, and the app verifies it with Anthropic (a free call) before saving it, encrypted, in the macOS keychain. Opus 5.5 tutors by default and Haiku 5.5 does utility work; both can be changed in Settings. Each session shows an estimated cost.

**Developer option: local Claude Code.** Under *Settings → Developer options* you can switch the engine to the Claude Code installed on your Mac, which runs on your own Claude subscription instead of API credits. This is for personal testing only. Anthropic does not allow apps to offer claude.ai / subscription login to their users, so it is off by default and should not be offered to others. With it on, the tutor's built-in tools, CLAUDE.md files, MCP servers and claude.ai connectors are all disabled; it only sees MyTutor's own tools. Claude Code keeps its own copy of each tutor conversation under `~/.claude/projects/` (that is how sessions resume).

### Dictation and read-aloud (free, local)

- Dictation uses [whisper.cpp](https://github.com/ggml-org/whisper.cpp): `brew install whisper-cpp`, then download a model in Settings. Audio never leaves the Mac. Press ⌘D in a session to dictate.
- Read-aloud uses the macOS system voices.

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
