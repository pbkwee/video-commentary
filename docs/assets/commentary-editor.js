import {quietLevel} from './commentary-media.js';
import {captureSource} from './capture.js';

export function clock(seconds) {
    const whole = Math.floor(seconds);
    return Math.floor(whole / 60) + ':' + String(whole % 60).padStart(2, '0');
}

export function startEditor(storage) {
    const root = document.querySelector('.rr-video-commentary');
    const byId = name => document.getElementById('rrid-' + name);
    const status = byId('status');
    const video = byId('video');
    const scrub = byId('ifvideo_position');
    const record = byId('record');
    const pause = byId('pause');
    const stop = byId('stop');
    const level = byId('level');
    const mic = byId('ifdevice_id');
    const peak = byId('peak');
    const comment = byId('comment');
    const markers = byId('markers');
    const recordings = root.querySelector('.rr-recordings');
    const playback = ['play', 'start', 'back', 'forward', 'ifvideo_position', 'speed'].map(byId);
    const hint = byId('hint');
    const readyHint = hint.textContent;
    let take;
    let preview;
    let burst;
    let ready = false;

    function updateTime() {
        scrub.value = video.currentTime;
        const now = clock(video.currentTime);
        byId('at').textContent = now;
        byId('time').textContent = now + ' / ' + clock(video.duration || 0);
        scrub.setAttribute('aria-valuetext', now);
        scrub.style.setProperty('--rr-position', (video.currentTime / video.duration || 0) * 100 + '%');
    }

    function updateControls() {
        const locked = !ready || take?.kind === 'COMMENT';
        for (const control of playback) {
            control.disabled = locked;
        }
        for (const control of root.querySelectorAll('.rr-at, .rr-marker, .rr-listen')) {
            control.disabled = locked || (control.matches('.rr-listen') && Boolean(take));
        }
        comment.disabled = record.disabled = !ready || !!take || !navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode || mic.disabled || storage.busy();
        storage.onState(Boolean(take), ready);
    }

    function seekTo(seconds) {
        if (scrub.disabled) {
            return;
        }
        burst = null;
        video.pause();
        video.currentTime = seconds;
        updateTime();
    }

    function closePreview() {
        if (preview) {
            preview.pause();
            preview.parentElement?.querySelector('.rr-listen')?.setAttribute('aria-expanded', 'false');
            preview.remove();
            preview = null;
        }
    }

    recordings.addEventListener('click', event => {
        const button = event.target.closest('button');
        if (!button || !button.matches(".rr-listen, .rr-at")) {
            return;
        }
        const row = button.closest('.rr-take');
        const open = button.getAttribute('aria-expanded') === 'true';
        closePreview();
        if (open) {
            return;
        }
        const at = row.querySelector('.rr-at');
        if (at) {
            seekTo(Number(at.dataset.seconds));
            if (button === at && video.getBoundingClientRect().top < 0) {
                player.scrollIntoView({block: 'start'});
            }
        }
        if (button.matches('.rr-listen')) {
            video.pause();
            preview = new Audio(button.dataset.wav);
            preview.controls = true;
            preview.disableRemotePlayback = true;
            preview.setAttribute('aria-label', 'Saved recording');
            button.setAttribute('aria-expanded', 'true');
            row.append(preview);
            preview.play().catch(error => {
                if (error.name !== 'AbortError') {
                    status.textContent = 'Preview unavailable. Download the ZIP to listen.';
                }
            });
        }
    });

    function renderMarkers() {
        markers.replaceChildren();
        if (!ready) {
            return;
        }
        // Keep each precise position in the list when several notes share one spot on the track.
        const positions = new Set();
        for (const at of recordings.querySelectorAll('.rr-at')) {
            const seconds = Number(at.dataset.seconds);
            if (positions.has(seconds) || seconds > video.duration) {
                continue;
            }
            positions.add(seconds);
            const marker = document.createElement('button');
            marker.type = 'button';
            marker.className = 'rr-marker';
            marker.style.left = 100 * seconds / video.duration + '%';
            marker.title = 'Recording at ' + clock(seconds);
            marker.setAttribute('aria-label', marker.title);
            marker.onclick = () => {
                closePreview();
                seekTo(seconds);
            };
            markers.append(marker);
        }
        updateControls();
    }
    new MutationObserver(changes => {
        if (preview && !preview.isConnected) {
            closePreview();
        }
        if (changes.some(change => change.type === 'attributes' || !change.target.closest('.rr-take'))) {
            renderMarkers();
        }
    }).observe(recordings, {childList: true, subtree: true, attributeFilter: ['data-seconds']});

    function jump(direction) {
        closePreview();
        const now = performance.now();
        if (burst?.direction !== direction || now - burst.time > 450) {
            burst = {direction, origin: video.currentTime, presses: 0};
        }
        burst.time = now;
        const count = ++burst.presses;
        // Measure from the first press. On short clips keep the fifth jump beyond the fourth.
        const fraction = Math.min(count / 15, 1);
        const seconds = [0, 2, 10, 30, 60][count] ?? Math.max(video.duration * fraction,
            60 + Math.max(0, video.duration - 60) * Math.min((count - 4) / 11, 1));
        video.currentTime = Math.min(video.duration, Math.max(0, burst.origin + direction * seconds));
        updateTime();
    }

    const playbackWarning = document.createElement('p');
    playbackWarning.id = 'rrid-playback-warning';
    playbackWarning.setAttribute('role', 'alert');
    playbackWarning.hidden = true;
    video.after(playbackWarning);

    function checkEarlyEnd() {
        // Chrome can report ended at a missing sample and restart from zero on play().
        const early = video.ended && video.currentTime + 0.25 < video.duration;
        playbackWarning.hidden = !early;
        if (early) {
            playbackWarning.textContent = 'Playback ended before the advertised duration. The MP4 may be incomplete. ' +
                'Seek earlier or export your recordings before changing videos.';
        }
        return early;
    }
    video.addEventListener('ended', checkEarlyEnd);
    video.addEventListener('seeked', checkEarlyEnd);

    function togglePlayback() {
        burst = null;
        if (video.paused) {
            closePreview();
            if (checkEarlyEnd()) {
                return;
            }
            video.play().catch(error => {
                if (error.name !== 'AbortError') {
                    status.textContent = 'Press Play to continue watching.';
                }
            });
        } else {
            video.pause();
        }
    }

    byId('play').onclick = togglePlayback;
    video.onclick = () => byId('play').click();
    byId('start').onclick = () => {
        closePreview();
        burst = null;
        video.currentTime = 0;
        updateTime();
    };
    byId('back').onclick = () => jump(-1);
    byId('forward').onclick = () => jump(1);
    scrub.oninput = () => {
        closePreview();
        burst = null;
        video.currentTime = scrub.valueAsNumber;
        updateTime();
    };
    video.ontimeupdate = updateTime;
    video.onplay = () => {
        if (take?.kind === 'COMMENT') {
            video.pause();
            return;
        }
        byId('play').setAttribute('aria-label', 'Pause');
    };
    video.onpause = () => byId('play').setAttribute('aria-label', 'Play');
    byId('mute').onclick = () => video.muted = !video.muted;
    video.onvolumechange = () => byId('mute').setAttribute('aria-label', video.muted ? 'Unmute video' : 'Mute video');
    const rates = [1, 1.25, 1.5, 2, 0.5, 0.75];
    byId('speed').onclick = () => {
        video.playbackRate = rates[(rates.indexOf(video.playbackRate) + 1) % rates.length];
    };
    video.onratechange = () => {
        byId('speed').textContent = video.playbackRate + '×';
        byId('speed').setAttribute('aria-label', 'Playback speed ' + video.playbackRate + '×');
    };
    const player = video.parentElement;
    byId('fullscreen').hidden = !document.fullscreenEnabled && !video.webkitEnterFullscreen;
    byId('fullscreen').onclick = async () => {
        try {
            if (document.fullscreenElement) {
                await document.exitFullscreen();
            } else if (document.fullscreenEnabled) {
                await player.requestFullscreen();
            } else {
                video.webkitEnterFullscreen();
            }
        } catch {
            status.textContent = 'Full screen is unavailable.';
        }
    };
    document.addEventListener('keydown', event => {
        if (!ready || document.querySelector('dialog[open]') || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey ||
                event.target.isContentEditable || event.target.matches('input:not([type=range]), textarea, select, audio')) {
            return;
        }
        const key = event.key.toLowerCase();
        if (['c', 'r', 'm'].includes(key)) {
            event.preventDefault();
            if (event.repeat) {
                return;
            }
            if (key === 'm') {
                if (take && !pause.hidden) {
                    pause.click();
                }
            } else if (!take) {
                (key === 'c' ? comment : record).click();
            } else if (!stop.hidden && take.kind === (key === 'c' ? 'COMMENT' : 'NARRATION')) {
                stop.click();
            }
            return;
        }
        if (scrub.disabled) {
            return;
        }
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault();
            jump(event.key === 'ArrowLeft' ? -1 : 1);
        } else if (event.key === 'Home') {
            event.preventDefault();
            byId('start').click();
        } else if (event.key === ' ' && !event.target.matches('button, a')) {
            event.preventDefault();
            if (!event.repeat) {
                togglePlayback();
            }
        }
    });

    function enablePlayback() {
        ready = Number.isFinite(video.duration) && video.duration > 0;
        updateControls();
        if (!ready) {
            return;
        }
        video.controls = false;
        scrub.max = video.duration;
        renderMarkers();
        updateTime();
        if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) {
            status.textContent = 'To record, use HTTPS and a browser that supports AudioWorklet.';
        }
    }
    video.onemptied = () => {
        playbackWarning.hidden = true;
        ready = false;
        updateControls();
    };
    video.onloadedmetadata = enablePlayback;
    video.onerror = () => {
        ready = false;
        updateControls();
        status.textContent = 'The video could not load. Check the file and video format.';
    };
    if (video.error) {
        video.onerror();
    } else {
        enablePlayback();
    }

    async function listMicrophones() {
        try {
            const devices = await navigator.mediaDevices.enumerateDevices();
            const selected = mic.value;
            mic.length = 1;
            for (const device of devices) {
                if (device.kind === 'audioinput' && device.deviceId && device.deviceId !== 'default') {
                    mic.add(new Option(device.label || 'Microphone ' + mic.length, device.deviceId));
                }
            }
            if (mic.length === 1) {
                mic.add(new Option('Find microphones…', 'discover'));
            }
            mic.value = selected;
            if (mic.selectedIndex < 0) {
                mic.selectedIndex = 0;
            }
        } catch {
            mic.selectedIndex = 0;
        }
    }
    if (navigator.mediaDevices?.getUserMedia) {
        mic.onchange = async () => {
            if (mic.value !== 'discover') {
                return;
            }
            mic.selectedIndex = 0;
            mic.disabled = true;
            updateControls();
            let stream;
            try {
                stream = await navigator.mediaDevices.getUserMedia({audio: true});
                await listMicrophones();
                status.textContent = 'Choose a microphone below.';
            } catch {
                status.textContent = 'Allow microphone access to list devices.';
            } finally {
                stream?.getTracks().forEach(track => track.stop());
                mic.disabled = false;
                updateControls();
            }
        };
    } else {
        mic.disabled = true;
    }

    let playing = !video.paused && !video.seeking;
    function mapVideo() {
        if (take?.capturing) {
            take.node.port.postMessage({mapping: {
                videoSeconds: take.pinned ?? video.currentTime, playing: take.pinned == null && playing && !video.paused,
                playbackRate: video.playbackRate
            }});
        }
    }
    for (const name of ['playing', 'pause', 'waiting', 'seeking', 'seeked', 'ended', 'ratechange']) {
        video.addEventListener(name, () => {
            if (name !== 'ratechange') {
                playing = name === 'playing' || (name === 'seeked' && !video.paused && video.readyState >= 3);
            }
            mapVideo();
        });
    }

    const waveform = byId('waveform');
    const drawing = waveform.getContext('2d');
    const peaks = new Float32Array(64);
    function drawLevels() {
        drawing.clearRect(0, 0, waveform.width, waveform.height);
        const style = getComputedStyle(waveform);
        peaks.forEach((amplitude, index) => {
            const height = Math.max(6, Math.sqrt(amplitude) * 96);
            drawing.fillStyle = amplitude ? style.color : style.getPropertyValue('--track');
            drawing.fillRect(index * 10 + 2, (100 - height) / 2, 6, height);
        });
    }
    drawLevels();

    function showLevel(amplitude) {
        const db = 20 * Math.log10(amplitude);
        if (amplitude >= 1) {
            take.clipUntil = performance.now() + 1000;
        }
        const clipped = amplitude > 0 && performance.now() < take.clipUntil;
        peak.dataset.clipped = String(clipped);
        peak.textContent = clipped ? 'Clipping' : (amplitude ? db.toFixed(1) : '−∞') + ' dBFS';
        level.value = Math.max(0, 1 + db / 60);
        if (take?.capturing) {
            peaks.copyWithin(0, 1);
            peaks[peaks.length - 1] = amplitude;
            drawLevels();
        }
    }

    let quietTimer;
    function watchMicrophone() {
        clearTimeout(quietTimer);
        if (take.capturing) {
            quietTimer = setTimeout(() => {
                status.textContent = 'Recording · Little or no mic signal. Check mute, input mode and microphone.';
                take.quiet = true;
            }, 4000);
        }
    }

    function setCapture(enabled) {
        take.capturing = enabled;
        take.quiet = false;
        watchMicrophone();
        if (enabled) {
            mapVideo();
        } else {
            take.node.port.postMessage({mapping: null});
            showLevel(0);
        }
        pause.querySelector('span').textContent = enabled ? 'Pause mic' : 'Resume mic';
        status.textContent = enabled ? 'Recording' : 'Microphone paused';
        root.dataset.recording = String(enabled);
    }

    // Keep the front chunk until storage confirms its exact frame offset.
    async function drain() {
        while (take.pending.length) {
            const chunk = take.pending[0];
            const result = await take.sink.append(chunk.offset, chunk.bytes);
            if (result.frames !== chunk.offset + chunk.bytes.byteLength / 3) {
                throw new Error('Unexpected audio length.');
            }
            take.pending.shift();
        }
    }

    function writePending() {
        take.write = drain().catch(error => {
            if (!take.stopping) {
                setCapture(false);
                status.textContent = 'Audio write paused. Resume or save to retry.';
            }
        });
    }

    function receiveAudio({data}) {
        if (data.ack) {
            take.flushComplete = true;
            take.flushAcknowledged();
            releaseMicrophone();
        } else if (data.anchor) {
            take.anchors.push(data.anchor);
            if (take.capturing && take.anchors.length >= take.sink.maxAnchors) {
                stop.click();
            }
        } else if (data.bytes) {
            take.pending.push({offset: take.frames, bytes: data.bytes});
            take.frames += data.bytes.byteLength / 3;
            if (take.capturing && take.frames * 3 >= take.sink.maxBytes) {
                stop.click();
            }
            if (take.pending.length === 1) {
                writePending();
            } else if (take.pending.length >= 30 && take.capturing) {
                setCapture(false);
                status.textContent = 'Recording paused while audio is saved. Resume when ready.';
            }
        } else if (take.capturing) {
            if (data.peak >= quietLevel) {
                if (take.quiet) {
                    take.quiet = false;
                    status.textContent = 'Recording';
                }
                watchMicrophone();
            }
            showLevel(data.peak);
            byId('elapsed').textContent = clock(data.frames / take.context.sampleRate);
        }
    }

    function releaseMicrophone() {
        take.stream?.getTracks().forEach(track => track.stop());
        take.node?.port.close();
        take.context?.close();
        showLevel(0);
        root.dataset.recording = 'false';
    }

    function resetRecorder() {
        take = null;
        mic.disabled = false;
        record.hidden = comment.hidden = false;
        pause.hidden = stop.hidden = true;
        pause.disabled = stop.disabled = true;
        hint.textContent = readyHint;
        updateControls();
    }

    comment.onclick = () => startTake('COMMENT');
    record.onclick = () => startTake('NARRATION');
    async function startTake(kind) {
        closePreview();
        if (document.fullscreenElement === player) {
            document.exitFullscreen().catch(() => status.textContent = 'Exit full screen for the recording controls.');
        }
        burst = null;
        const pinned = kind === 'COMMENT' ? video.currentTime : null;
        const resumeVideo = pinned != null && !video.paused;
        if (pinned != null) {
            video.pause();
        }
        take = {kind, pinned, resumeVideo, frames: 0, anchors: [], pending: []};
        mic.disabled = true;
        updateControls();
        peaks.fill(0);
        drawLevels();
        byId('elapsed').textContent = '0:00';
        status.textContent = 'Connecting to the microphone…';
        try {
            take.context = new AudioContext();
            await take.context.resume();
            take.stream = await navigator.mediaDevices.getUserMedia({audio: {
                deviceId: mic.value ? {exact: mic.value} : undefined,
                channelCount: 1, sampleSize: 24,
                echoCancellation: false, autoGainControl: false, noiseSuppression: false
            }});
            listMicrophones();
            const context = take.context;
            const module = URL.createObjectURL(new Blob([captureSource], {type: 'text/javascript'}));
            try {
                await context.audioWorklet.addModule(module);
            } finally {
                URL.revokeObjectURL(module);
            }
            const node = new AudioWorkletNode(context, 'video-commentary-microphone', {
                channelCount: 1, channelCountMode: 'explicit'
            });
            take.node = node;
            node.port.onmessage = receiveAudio;
            context.createMediaStreamSource(take.stream).connect(node);
            // Keep the rendering graph active without monitoring the microphone.
            const silent = context.createGain();
            silent.gain.value = 0;
            node.connect(silent).connect(context.destination);
            take.sink = storage.startRecording(context.sampleRate);
            record.hidden = comment.hidden = true;
            stop.hidden = pause.hidden = false;
            stop.querySelector('span').textContent = pinned != null ? 'Save comment' : 'Save narration';
            stop.querySelector('kbd').textContent = pinned != null ? 'C' : 'R';
            stop.setAttribute('aria-keyshortcuts', pinned != null ? 'c' : 'r');
            hint.textContent = pinned != null ? 'Pinned at ' + clock(pinned) + (resumeVideo ? ' · Video resumes after saving.' : '')
                : 'Play, pause or seek while you narrate.';
            pause.disabled = stop.disabled = false;
            take.stream.getAudioTracks()[0].onended = () => stop.click();
            setCapture(true);
        } catch (error) {
            releaseMicrophone();
            resetRecorder();
            if (resumeVideo && video.paused) {
                togglePlayback();
            }
            status.textContent = error.name === 'NotAllowedError'
                ? 'Allow microphone access and try again.'
                : 'Could not start recording. Check microphone access.';
        }
    }

    pause.onclick = async () => {
        if (take.capturing) {
            setCapture(false);
        } else {
            pause.disabled = true;
            await take.write;
            if (!take || take.stopping) {
                return;
            }
            pause.disabled = false;
            writePending();
            setCapture(true);
        }
    };

    stop.onclick = async () => {
        pause.disabled = stop.disabled = true;
        clearTimeout(quietTimer);
        status.textContent = 'Saving recording…';
        take.stopping = true;
        if (!take.flushComplete) {
            take.capturing = false;
            take.stream.getTracks().forEach(track => track.stop());
            showLevel(0);
            root.dataset.recording = 'false';
            // A mobile browser may suspend both the audio thread and resume().
            // Retain the worklet and queue until the last PCM block arrives.
            let timeout;
            try {
                await new Promise((resolve, reject) => {
                    timeout = setTimeout(reject, 2500);
                    take.flushAcknowledged = resolve;
                    take.node.port.postMessage({mapping: null, ack: true});
                    if (take.context.state !== 'running') {
                        take.context.resume().catch(reject);
                    }
                });
            } catch {
                status.textContent = 'Audio interrupted. Keep this tab open, return to the foreground and retry saving.';
                stop.disabled = false;
                stop.querySelector('span').textContent = 'Retry save';
                return;
            } finally {
                clearTimeout(timeout);
            }
        }
        if (!take.frames) {
            resetRecorder();
            status.textContent = 'No audio captured. Check your microphone and try again.';
            return;
        }
        byId('elapsed').textContent = clock(take.frames / take.context.sampleRate);
        try {
            await take.write;
            await drain();
            const result = await take.sink.finish(take.anchors, take.kind);
            if (result.frames !== take.frames) {
                throw new Error('Unexpected recording length.');
            }
            const {resumeVideo, pinned} = take;
            resetRecorder();
            status.textContent = pinned != null ? 'Comment saved at ' + clock(pinned) : 'Narration saved.';
            if (result.warning) {
                status.textContent += ' · ' + result.warning + '. Check your microphone and listen before continuing.';
            }
            if (resumeVideo && video.paused) {
                togglePlayback();
            }
        } catch (error) {
            status.textContent = 'Could not save. Keep this tab open and retry.';
            stop.disabled = false;
            stop.querySelector('span').textContent = 'Retry save';
        }
    };

    window.addEventListener('beforeunload', event => {
        if (take || storage.hasUnsaved()) {
            event.preventDefault();
            event.returnValue = true;
        }
    });

    function clearMonitor() {
        peaks.fill(0);
        drawLevels();
        byId('elapsed').textContent = '0:00';
        status.textContent = 'Ready to record';
    }

    return {
        clearMonitor,
        updateControls,
        drawLevels,
        clearVideo() {
            closePreview();
            burst = null;
            video.pause();
            video.removeAttribute('src');
            video.load();
            ready = false;
            clearMonitor();
            updateControls();
        }
    };
}
