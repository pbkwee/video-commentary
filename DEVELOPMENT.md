# Format and checks

The website is the static tree in `docs/`. It uses browser ES modules with no runtime packages. Theme colours live in `assets/editor.css`. The shared type, spacing and border scales are in `assets/variables.css` under the same directory.

## Recordings

Each take pairs a mono 24-bit PCM WAV with a JSON file of the same stem. The sample rate comes from the browser audio context. Hardware gain, device resolution and browser processing still affect the result. Clipping at the input cannot be repaired by saving a 24-bit file.

- `kind` distinguishes a pinned `COMMENT` from `NARRATION`. `recordingId` identifies the take across imports.
- `createdAt` records the device clock at the start of capture, in UTC, for example `2026-03-11T04:15:12.034Z`. Older takes with no date display “Date unknown”. Check device clocks before comparing reviews across machines.
- Each entry in `anchors` pairs a WAV frame offset (`audioFrame`, also expressed as `audioSeconds`) with `videoSeconds`, `playing` and `playbackRate`. Between anchors, add elapsed audio seconds multiplied by the playback rate if playing. When paused, keep video time fixed. A seek can move backwards. Preserve anchor order even if two events share a frame.
- `videoName` and, when present, `videoBytes` are checked against the selected MP4. Different cuts can share a name and size. Keep the original cut. The player does not fingerprint it.

The archive accepts up to 100 WAV/JSON pairs, 2 GiB uncompressed in total and 8 MiB per timeline. Export individual takes if a combined review is too large. Available memory and temporary disk space can limit long sessions earlier.

## Browser support

Use a current browser with MP4 support for your codecs, Web Audio, AudioWorklet and microphone access. Some compressed ZIPs require raw DEFLATE support in DecompressionStream. The automated browser check uses Chromium with simulated audio. Test your actual microphone and a short export before a long review.

## Run the tests

Run from the repository root. The media and archive tests use Node.js 24. The website itself runs in the browser.

```sh
node --test test/*.test.mjs
```

The browser check also needs Playwright, Chromium, FFmpeg with libx264 and unzip. Install Playwright in a temporary directory to keep the site dependency-free.

```sh
tools=$(mktemp -d)
npm install --prefix "$tools" playwright
NODE_PATH="$tools/node_modules" CHROMIUM=/usr/bin/chromium node test/local-commentary.test.cjs
```

Adjust `CHROMIUM` for your installation. The test starts a loopback server, generates temporary clips and blocks network access after page load. It checks recording, seeking, export and import, deletion, theme persistence, the leave warning and responsive layouts.
