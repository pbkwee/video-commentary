# Video Commentary

Watch an MP4 and say what you would change, right where you would change it. Pin a voice note to a moment, or record narration while the footage plays. Give your editor a ZIP with 24-bit WAV recordings and a JSON timeline for each take.

**All media processing happens on your device.** The app has no sign-in, uploads, analytics or AI connection. Once the page has loaded, you can disconnect and keep working in that tab. [What stays private and what a ZIP reveals](PRIVACY.md).

![Video Commentary showing a narration and a pinned voice note on the same timeline](editor.png)

## Try it locally

Download and extract the repository or clone it. From the project directory, run this command with Python 3 installed.

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory docs
```

Open [http://127.0.0.1:8000/](http://127.0.0.1:8000/) in a modern browser. Stop the server with Ctrl+C. There are no packages to install or build steps.

Double-clicking `index.html` opens a `file://` URL. Browsers commonly block [JavaScript modules loaded this way](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Modules#troubleshooting). A local server gives the modules a shared origin. [Microphone access](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia) also requires a secure context. Use localhost on the same computer or HTTPS on a web host.

## Record a review

1. Choose **Open MP4**. The original file stays unchanged. Select your microphone, use headphones and make a short test recording. Turn down the input gain if the meter shows clipping.
2. Drag the timeline or use **←** and **→**. One press skips two seconds. Rapid repeats jump 10, 30 and 60 seconds from where you started, then cover larger portions of the video. On touchscreens, tap the **−2s** and **+2s** buttons.
3. Press **C** to pause the video and pin a comment. Press **C** again to finish. For narration, press **R** to start and finish. You can play, pause or seek while narrating. **M** pauses just the microphone.
4. Select a marker or timestamp to revisit a moment. **Listen** plays the recording. The bin button asks before removing a take from this review. Existing ZIPs stay unchanged.
5. Choose **Export all ZIP**. If the editor shows numbered parts, download each one and import them separately when reopening the review. Confirm only after checking that every download finished. Each row also has a **ZIP** button for just that take.

**Export before leaving.** Saving a take keeps it in this tab. Closing or reloading can lose your work. The app requests a browser warning for unexported changes, but [some browsers skip it](https://developer.mozilla.org/en-US/docs/Web/API/Window/beforeunload_event), particularly on mobile. Export regularly during long sessions.

**Check your mic.** After four seconds of very low input, the recorder warns you to check mute, input mode and microphone selection. Listen to takes marked **Silent** or **Little or no signal**. Background noise can mask a microphone problem.

**Replacing an incomplete MP4?** Open the complete copy and import your original ZIP. Compare the filename, bytes and reported duration. Older ZIPs may lack the video duration. Choose **Load anyway** only if the scenes still line up. Check a few markers and export a fresh ZIP for this copy. The editor preserves the original timestamps and blocks imports with timestamps beyond the video.

**Deleting several takes?** Select the bin and press Enter to confirm or Escape to cancel. After deletion, focus moves to the next bin when available.

## Hand off the cut

- **Working with an editor or your favourite “minion”?** If they already have the same MP4, send just the ZIP. They open the MP4, choose **Import ZIP**, listen to your notes and add their own. Send back a fresh export to continue the review.
- **Comparing reviews?** Import multiple ZIPs against the same cut. Each take shows when it was recorded, newest first. Two notes at 1:12 can share a marker and still appear separately. Repeated imports skip matching recording IDs. Open the latest ZIP on its own to respect deletions from an earlier round.
- **Working with an AI editing assistant?** Give it the WAV and matching JSON and ask it to turn spoken suggestions into an edit list. For example, “Group comments by video time. Show the newest suggestion first and flag conflicting directions.” Use a trusted local tool for sensitive material. Sending files to a hosted assistant shares them with that provider.

## Put it on a web server

Serve the contents of [docs](docs/) unchanged over HTTPS with `index.html` as the directory index. Keep the `assets/` directory beside it. Serve JavaScript as `text/javascript`. Relative links work under a subdirectory.

For [GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site), choose **Settings → Pages → Deploy from a branch → main → /docs** and save. Keep your footage and exports outside the repository.

See [the recording format, browser requirements and tests](DEVELOPMENT.md) and [hosting privacy notes](PRIVACY.md).
