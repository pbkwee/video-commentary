# Privacy

The editor reads the files you select, plays the video from a local object URL and records the microphone in the browser. It builds and reads ZIP files on the device. It sends no footage, audio, written notes, area coordinates, filenames, timestamps or device names to a server.

## Where information can still go

- **Opening the site.** The host receives ordinary page and asset requests. These can reveal the time, your IP address and browser information. [GitHub Pages logs visitor IP addresses](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages). Use a reviewed local copy on loopback if the visit itself is sensitive.
- **Microphone.** Recording and **Find microphones** request access. The browser may remember permission. Pausing the mic excludes that interval from the recording but keeps the device open for resuming. Finish the take to release it. Headphones help keep the video's sound out of your recording. Check both inputs on a stereo interface before sharing a take. A second microphone may pick up another conversation.
- **Browser and device.** The app saves the selected theme, recording channel preference and keyboard shortcuts in local storage. Notes and audio stay in the open tab until you export them. Check your keyboard’s dictation, prediction and sync settings before typing sensitive notes. Your browser and operating system may cache files, use temporary disk space or retain downloads. Extensions, screen sharing and cloud backup can expose data. Deleting a note or take removes it from the current review. It cannot erase earlier copies.
- **Sharing.** ZIP files are unencrypted. Depending on your review they can contain your voice, note text, editing decisions, rectangle coordinates, selected video filename, dimensions, reported duration, byte count, creation dates, identifiers, playback positions and speeds. Marking an area saves coordinates without a screenshot. Older imports may include a numeric video identifier. The MP4 itself is excluded. Rename sensitive source files before the first review and keep the same name for later imports. Use a private transfer channel and check who can read synced folders.

## Check the copy you use

Open browser developer tools, load the page, then clear the Network panel. Open an MP4, draw an area, write a note, record, play a take, export and import. Expect no HTTP requests during those actions. Local `blob:` URLs can appear in the panel. Repeat offline with the tab open.

The page uses a content security policy with `connect-src 'none'` and `form-action 'none'`. Scripts, styles and illustrations ship with the site. The audio processor loads from a local blob. A provider that changes the page could change its protections too.

Host on an origin you control. Avoid script injection, trackers, external assets and unrelated applications on the same origin. Where the host allows it, set these response headers in addition to the policy in the page.

```http
Content-Security-Policy: frame-ancestors 'none'
Permissions-Policy: microphone=(self), camera=(), geolocation=()
Referrer-Policy: no-referrer
X-Content-Type-Options: nosniff
```
