# Devlog plan: Sentiora films its own construction

Status: **episodes 1 and 2 made** (`marketing/devlog/`), with a space for the owner's camera.

## The idea

A daily video update that looks like watching the build live, but is a short edited recap.
The joke that carries the series: **the terminal is filming itself being built, and its mascot is the
narrator.** The mascot is already a deliverable of #7, so the show and the product share the work.

Each building day produces a folder the owner can drop into a video editor. The owner records the
voice or face track; everything on the screen comes from the kit.

## What a day delivers

| File | What it is |
| --- | --- |
| `clip-01.mp4` … | 2 to 4 terminal clips, 10 to 25 seconds each, 1920x1080 |
| `clip-01-vertical.mp4` | The best clip again at 1080x1920, for shorts |
| `card-*.png` | Title card, scoreboard card, "bug of the day" card |
| `script.md` | A 60 to 90 second talking script, with a cue for each clip |
| `day.md` | The factual log: what changed, commits, test results, what failed |

## The format of an episode

Owner's direction after the first cut: **a normal presentation with the code at the side**. About a
minute, one idea per slide:

- **Left:** the real code or diff, with the lines being discussed highlighted.
- **Right:** what it does, as footage of the app or real command output.
- **Below:** one sentence, with the mascot small beside it. It turns from grey to color when the fix lands.

- **Camera:** the same empty box on every slide, for the owner's camera.

The order is the problem, the cause, why it was missed, the fix, the proof, and what's next.

### Running jokes (light touch, mostly in the voice track)

- **Mascot captions** react to real events: a failure ("I meant to do that"), a long test run (it
  falls asleep), a green suite (undeserved celebration).
- **Wanted posters** for bugs, with the crime, the hiding place and the sentence.
- **Nature documentary** narration for long waits: "Here we see the agent, reading the same file again."
- **"Days since the last PTY incident"** counter. It will reset often.

## Rules

1. **The jokes are invented; the facts are not.** Test counts, errors and commits come from the real
   run. Anything re-enacted for the camera is labelled as a re-enactment in the video.
2. **Failures stay in.** They're the entertaining part, and `AGENTS.md` already requires
   original failures to be preserved.
3. **Nothing leaves the machine unreviewed.** Clips are rendered from recordings of chosen sessions,
   never a capture of the whole desktop. A redaction pass covers tokens, email addresses, the home
   path and host names. It can miss things, so the owner watches each clip before posting it.
4. **Raw recordings and videos stay out of git.** They go in `artifacts/devlog/`, already ignored.
   Only `day.md`, `script.md` and selected small images are committed.
5. **The show never blocks the build.** On a thin day the output is one card and three lines.

## How it works

```
film the real app -> redact -> encode -> edit in Remotion -> day folder
```

- **Film:** a script drives the real desktop app in Chrome and saves its frames with their timing.
- **Edit:** Remotion adds the mascot, captions and cards, and renders both sizes from one source.
- **Redact:** scenes use a neutral prompt and folder, and the real path is replaced while filming.

### A gap for later

Recordings on disk keep every byte but **not when each byte arrived**, nor the terminal size. The
in-memory recording has both, but is capped at 1 MiB by default and dies with the session. A long
Claude Code session therefore can't yet be replayed at its real rhythm. The fix is a small timing file
beside the recording, leaving the existing format unchanged.

## Build order

| Step | Work | Done when |
| --- | --- | --- |
| 1. Pilot | One real session, one rendered clip, one card, one script. Hard-coded where needed. | The owner says "yes, this is funny" or tells us what isn't |
| 2. Timing | Timing and size stored beside disk recordings, with tests | A recorded session replays with its original pauses |
| 3. Replay | Play a saved recording inside Remotion | A real work session becomes a clip without filming it again |
| 4. Mascot | Original creature, with idle, thinking, working, celebrating, error and asleep states | Real session events drive it, and it's reusable in the app for #7 |
| 5. One command | `npm run devlog` builds the day folder, including redaction | A normal day needs no manual rendering |
| 6. Daily habit | Produce the folder at the end of each building day | Three episodes in a row without fixing the kit |

The pilot comes first on purpose: if the tone is wrong, we find out before building the tooling.
It films the app directly, so it doesn't wait for step 2.

## First episodes

| Episode | Building work | Hook |
| --- | --- | --- |
| 1 | Connect #191 (colors and clickable paths), which was merged but never plugged in | "The terminal discovers color" |
| 2 | Connect command blocks (#7) | "Which command failed?" |
| 3 | First mascot in the app (#7) | "It has a face now. This was a mistake." |
| 4 | Mascot reacts to real command results (#7) | "It judges your exit codes" |
| 5 | Linux verification run (#176) | "Does it work on another machine? A horror story" |

The order may change once the project board is readable.

## Decisions for the owner

1. **Language:** English, Spanish, or English with Spanish subtitles. Default: English.
2. **Main format:** horizontal, vertical, or both. Default: both, horizontal first.
3. **Mascot:** an original Sentiora creature, or one from the Creatura project. Default: original.
