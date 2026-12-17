# Video Commentary

Pause an MP4 where something catches your eye. Mark a passage to cut, keep or shorten, draw a box around a distraction or talk through a change. Send your editor one ZIP with the review, any mono or stereo 24-bit WAV recordings and their JSON timelines. The original video stays unchanged.

**All media processing happens on your device.** The app has no sign-in, uploads, analytics or AI connection. Once the page has loaded, you can disconnect and keep working in that tab. [What stays private and what a ZIP reveals](PRIVACY.md).

![Video Commentary with a box around three birds and the Cut, Keep and Shorten shortcuts below a marked range](editor.png)

## Try it locally

Download and extract the repository or clone it. From the project directory, run this command with Python 3 installed.

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory docs
```

Open [http://127.0.0.1:8000/](http://127.0.0.1:8000/) in a modern browser. Stop the server with Ctrl+C. There are no packages to install or build steps.

Double-clicking `index.html` opens a `file://` URL. Browsers commonly block [JavaScript modules loaded this way](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Modules#troubleshooting). A local server gives the modules a shared origin. [Microphone access](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia) also requires a secure context. Use localhost on the same computer or HTTPS on a web host.

## Review a video

1. Choose **Open MP4**. Tap the picture or press **Space** to pause. Drag the ruler under the player to find the right moment. Tap **−0.2** or **+0.2** to jog in small steps. Try **Replay 2s** to hear the lead-in again, or **Back to pause** to return to where you stopped.
2. For a passage, mark **In** (I), move to the other end and mark **Out** (O). Choose **Cut** (X), **Keep** (F) or **Shorten** (S). You can also mark Out first and work backwards. **Undo last review change** lets you reconsider.
3. For a written note, press **N** at a moment or with a range selected. Tap **Note**, **Fix**, **Question** or **Crop out**. To point at something, choose **Mark area on video** and drag a box or tap two opposite corners. **Crop out** starts the box for you if needed. Mark the object to remove and write “Remove the boom mic, keep the actor’s hand.” Press Enter to save or Shift+Enter for a new line.
4. For a voice note, press **C** to pin a comment, then **C** again to finish. Use **Area** (A) first to include a box. For narration, **R** starts recording and playback. You can seek or pause the video while you talk. **M** pauses the microphone. Press **R** again to finish. Use headphones and check the input level with a short test recording.
5. Select a marker or timestamp to see the frame and any marked area. **Listen** plays a recording. Choose **Export all ZIP** to save the review, even if you only wrote notes. If you see numbered ZIPs, download every part and import each one separately. Check the downloads before confirming you saved them. Each audio row also has a **ZIP** button for just that take and its associated marks.

While paused, **←** and **→** jog by 0.2 seconds. While playing, they skip like **−2s** and **+2s**. Rapid repeats jump 10, 30 and 60 seconds from the starting point, then cover larger parts of the video. Use **Shortcuts** to change the keys. These preferences apply to every video in this browser and stay out of your ZIP.

**Export before leaving.** Notes and recordings live in this tab. Closing or reloading can lose your work. The app requests a browser warning for unexported changes, but [some browsers skip it](https://developer.mozilla.org/en-US/docs/Web/API/Window/beforeunload_event), particularly on mobile. Export regularly during long sessions.

## Set up your microphone

Choose a microphone and **Recording channels** before starting a take. The browser remembers your channel choice for future videos.

| Mode | What gets recorded |
| --- | --- |
| Auto (default) | One or two channels, depending on what the browser delivers. |
| Mono | One channel. Stereo input is mixed down. Useful for a single voice. |
| Stereo | Left and right stay separate. If two channels are unavailable, choose Auto or another input. |

Make a short test recording. The recorder shows the WAV format, for example **48 kHz · 24-bit · Stereo**. Each channel has its own level meter and clipping warning. If you see **Clipping**, turn down the input gain and record again. The microphone and browser determine the quality of the original signal.

For two microphones on one interface, try speaking into each in turn. Check that the corresponding meter moves. A stereo recording uses twice the space of mono at the same sample rate. You can mix both formats in a single review ZIP.

**Check your mic.** After four seconds of very low input, the recorder warns you to check mute, input mode and microphone selection. Listen to takes marked **Silent** or **Little or no signal**. Background noise can mask a microphone problem.

**Replacing an incomplete MP4?** Open the complete copy and import your original ZIP. Compare the filename, bytes and reported duration. Older ZIPs may lack the video duration. Choose **Load anyway** only if the scenes still line up. Check a few markers and export a fresh ZIP for this copy. The editor preserves the original timestamps and blocks imports with timestamps beyond the video.

**Deleting several takes?** Select the bin and press Enter to confirm or Escape to cancel. After deletion, focus moves to the next bin when available.

## Hand off the cut

- **Working with an editor or your favourite “minion”?** If they already have the same MP4, send just the ZIP. They open the MP4, choose **Import ZIP**, review the marked frames and add their own notes. For a review with annotations, you can also confirm a different resolution of the same cut. Check that timing and framing match. Send back a fresh export to continue the review.
- **Comparing reviews?** Import multiple ZIPs against the same cut. Each take shows when it was recorded, newest first. Two notes at 1:12 can share a marker and still appear separately. Repeated imports skip matching recording and annotation IDs. Open the latest ZIP on its own to respect deletions from an earlier round.
- **Working with an AI editing assistant?** Give it `review.json` and any WAV and timeline pairs. Ask it to turn the marked ranges, boxes and spoken suggestions into an edit list. For example, “Group comments by video time. Show the newest suggestion first and flag conflicting directions.” Use a trusted local tool for sensitive material. Sending files to a hosted assistant shares them with that provider.

## Put it on a web server

Serve the contents of [docs](docs/) unchanged over HTTPS with `index.html` as the directory index. Keep the `assets/` directory beside it. Serve JavaScript as `text/javascript`. Relative links work under a subdirectory.

For [GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site), choose **Settings → Pages → Deploy from a branch → main → /docs** and save. Keep your footage and exports outside the repository.

See [the recording format, browser requirements and tests](DEVELOPMENT.md) and [hosting privacy notes](PRIVACY.md).
