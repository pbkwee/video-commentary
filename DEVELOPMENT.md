# Format and checks

The website is the static tree in `docs/`. It uses browser ES modules with no runtime packages. Theme colours live in `assets/editor.css`. The shared type, spacing and border scales are in `assets/variables.css` under the same directory.

## Review data

A ZIP with annotations contains a root-level `review.json`. A written review can consist of this single file. A ZIP with only unmarked recordings keeps the original WAV and JSON pairs.

```json
{
  "version": 1,
  "video": {"name": "lake.mp4", "bytes": 8341200, "width": 1920, "height": 1080, "durationSeconds": 120},
  "items": [{
    "id": "fa90b05a-7610-46fb-917c-afade7cf9b7e",
    "kind": "CROP_OUT",
    "createdAt": "2026-03-11T04:15:12.034Z",
    "text": "Remove the boom mic",
    "startSeconds": 62,
    "endSeconds": 71,
    "frameSeconds": 68,
    "areaPercent": {"x1": 42.5, "y1": 0, "x2": 65, "y2": 12}
  }]
}
```

- Each item has a UUID, a UTC creation time and up to 4,000 characters of text. Import merges items by ID. A review holds up to 5,000 items.
- `CUT`, `KEEP` and `SHORTEN` suggest edits over a range. `NOTE`, `FIX`, `QUESTION`, `CROP_OUT` and `VOICE` can also describe a single point, with `endSeconds` set to null. A voice item links to an audio take by `recordingId`.
- `frameSeconds` locates the reference picture. The optional `areaPercent` box runs from top left to bottom right, in percentages of the displayed picture excluding player padding. Multiply x values by frame width / 100 and y values by frame height / 100. A crop suggestion marks the object to remove. The box describes one frame and does not track motion.
- For another copy, the importer compares the video details and checks that each new note, range and reference frame fits. Marked areas require an aspect ratio within 0.5%. Confirm that the scenes and framing still match. It keeps the original timestamps. A different edit, crop or rotation may misplace marks.

## Recordings

Each take pairs a mono or stereo 24-bit PCM WAV with a JSON file of the same stem. The sample rate comes from the browser audio context. The format shown in the recorder and on each take describes the saved WAV. Hardware gain, device resolution and browser processing still affect the result. Clipping at the input cannot be repaired by saving a 24-bit file.

Auto requests two channels where available. Stereo requires two. Mono uses the Web Audio speaker downmix. The recorder checks the track settings and the first audio block to determine the channel count. A change in channel count during capture ends the take and preserves the completed frames.

- `channels` is 1 or 2. One frame contains a signed little-endian 24-bit sample per channel. Stereo frames store left then right, six bytes per frame. Mono frames use three bytes. Both use WAVE_FORMAT_EXTENSIBLE with a front-center mask (4) or front-left and front-right mask (3).
- `frames` counts audio frames across the take. Duration and anchor times use frames divided by `sampleRate` for both formats.
- `kind` distinguishes a pinned `COMMENT` from `NARRATION`. `recordingId` identifies the take across imports.
- `createdAt` records the device clock at the start of capture, in UTC, for example `2026-03-11T04:15:12.034Z`. Older takes with no date display “Date unknown”. Check device clocks before comparing reviews across machines.
- Each entry in `anchors` pairs a WAV frame offset (`audioFrame`, also expressed as `audioSeconds`) with `videoSeconds`, `playing` and `playbackRate`. Between anchors, add elapsed audio seconds multiplied by the playback rate if playing. When paused, keep video time fixed. A seek can move backwards. Preserve anchor order even if two events share a frame.
- Import compares `videoName`, optional `videoBytes` and optional `videoDurationSeconds` with the selected MP4. The browser reports the video duration, which may include missing footage in a truncated file. The existing `durationSeconds` field measures the WAV. Duration comparisons and video timestamps allow 10 ms for rounding.
- A mismatch prompts for confirmation after archive validation. Every new anchor must fit. The editor cannot verify scene alignment. Re-export uses the selected file details and preserves recording IDs and timestamps.
- Four seconds without a peak reaching −50 dBFS triggers a live warning. Saved and imported WAVs are flagged if all samples are zero or fewer than 20 ms of frames reach that threshold on either channel. The check runs locally and leaves the audio unchanged.

There is no recording count limit. Export all starts a new numbered ZIP when adding a complete WAV/JSON pair would exceed 2 GiB, including ZIP headers. Written notes and decisions travel in the first part. Each voice annotation travels with its WAV. Import each part separately. ZIP64 end records store large file counts. The uncompressed data limit remains 2 GiB per ZIP and 8 MiB per JSON file. Available memory and temporary disk space can limit long sessions earlier.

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

Adjust `CHROMIUM` for your installation. The test starts a loopback server, generates temporary clips and blocks network access after page load. It checks mono and stereo recording, independent levels and clipping, pause and resume across audio chunks, seeking, mixed-format ZIP round trips, deletion, touch and mouse area selection, review decisions, shortcut and theme persistence, the leave warning and responsive layouts.
