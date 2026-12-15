# Format and checks

The website is the static tree in `docs/`. It uses browser ES modules with no runtime packages. Theme colours live in `assets/editor.css`. The shared type, spacing and border scales are in `assets/variables.css` under the same directory.

## Recordings

Each take pairs a mono 24-bit PCM WAV with a JSON file of the same stem. The sample rate comes from the browser audio context. Hardware gain, device resolution and browser processing still affect the result. Clipping at the input cannot be repaired by saving a 24-bit file.

- `kind` distinguishes a pinned `COMMENT` from `NARRATION`. `recordingId` identifies the take across imports.
- `createdAt` records the device clock at the start of capture, in UTC, for example `2026-03-11T04:15:12.034Z`. Older takes with no date display “Date unknown”. Check device clocks before comparing reviews across machines.
- Each entry in `anchors` pairs a WAV frame offset (`audioFrame`, also expressed as `audioSeconds`) with `videoSeconds`, `playing` and `playbackRate`. Between anchors, add elapsed audio seconds multiplied by the playback rate if playing. When paused, keep video time fixed. A seek can move backwards. Preserve anchor order even if two events share a frame.
- Import compares `videoName`, optional `videoBytes` and optional `videoDurationSeconds` with the selected MP4. The browser reports the video duration, which may include missing footage in a truncated file. The existing `durationSeconds` field measures the WAV. Duration comparisons and video timestamps allow 10 ms for rounding.
- A mismatch prompts for confirmation after archive validation. Every new anchor must fit. The editor cannot verify scene alignment. Re-export uses the selected file details and preserves recording IDs and timestamps.
- Four seconds without a peak reaching −50 dBFS triggers a live warning. Saved and imported WAVs are flagged if all samples are zero or fewer than 20 ms of samples in total reach that threshold. The check runs locally and leaves the audio unchanged.

There is no recording count limit. Export all starts a new numbered ZIP when adding a complete WAV/JSON pair would exceed 2 GiB, including ZIP headers. Import each part separately. ZIP64 end records store large file counts. The uncompressed data limit remains 2 GiB per ZIP and 8 MiB per timeline. Available memory and temporary disk space can limit long sessions earlier.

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
