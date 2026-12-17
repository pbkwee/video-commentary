import {readReview} from './review-data.js';
import {clock, startEditor} from './commentary-editor.js';
import {audioFormat, frameBytes, makeTake, readTake, checkRecording, signalCheck, videoDifferences} from './commentary-media.js';
import {createZip, readZip, recordingParts} from './commentary-zip.js';

const byId = name => document.getElementById('rrid-' + name);
const picker = byId('iflocal_video');
const bundle = byId('iflocal_bundle');
const video = byId('video');
const change = byId('change');
const exportAll = byId('export-all');
const message = byId('bundle-status');
const history = byId('history');
const takes = new Map();
let source;
let videoId;
let busy = false;
const preparedZips = [];
let editedCollection = false;
let review;

const theme = byId('theme');
for (const select of [theme, byId('channels')]) {
    const key = select === theme ? 'video-commentary.theme' : 'video-commentary.channels';
    try {
        const saved = localStorage.getItem(key);
        if (Array.from(select.options).some(option => option.value === saved)) {
            select.value = saved;
        }
    } catch {
        // Storage may be disabled. The selector still works in this tab.
    }
    select.addEventListener('change', () => {
        try {
            localStorage.setItem(key, select.value);
        } catch {
            // The current choice remains active until reload.
        }
    });
}
document.documentElement.dataset.theme = theme.value;
theme.onchange = () => {
    document.documentElement.dataset.theme = theme.value;
    editor.drawLevels();
};

function confirmAction(question, consequence, label, action, focusAccept = false) {
    const dialog = byId('confirm');
    byId('question').textContent = question;
    byId('consequence').textContent = consequence;
    byId('accept').textContent = label;
    byId('cancel').onclick = () => dialog.close();
    byId('accept').onclick = () => {
        dialog.close();
        action();
    };
    dialog.onclose = () => { byId('accept').onclick = null; };
    byId('cancel').autofocus = !focusAccept;
    byId('accept').autofocus = focusAccept;
    dialog.showModal();
}

function clearBundleMessage() {
    for (const url of preparedZips) {
        URL.revokeObjectURL(url);
    }
    preparedZips.length = 0;
    message.replaceChildren();
}

function hasUnsaved() {
    return busy || editedCollection || review?.hasDraft() || Array.from(takes.values()).some(take => !take.exported);
}

function updateActions(recording, ready) {
    change.disabled = recording || busy;
    bundle.disabled = recording || busy || !ready;
    exportAll.disabled = recording || busy || (!takes.size && !review?.items.size);
    for (const button of history.querySelectorAll('.rr-export, .rr-delete')) {
        button.disabled = recording || busy;
    }
}

function addTake({metadata, wav, warning}, imported) {
    const row = byId('take-template').content.firstElementChild.cloneNode(true);
    const at = row.querySelector('.rr-at');
    const seconds = metadata.anchors[0].videoSeconds;
    at.dataset.seconds = seconds;
    at.querySelector('span').textContent = clock(seconds);
    at.setAttribute('aria-label', 'Jump to ' + clock(seconds));
    row.querySelector('strong').textContent = metadata.kind === 'COMMENT' ? 'Comment'
        : metadata.kind === 'NARRATION' ? 'Narration' : 'Recording';
    row.querySelector('.rr-duration').textContent = clock(metadata.durationSeconds);
    const time = row.querySelector('time');
    if (metadata.createdAt) {
        time.dateTime = metadata.createdAt;
        time.title = metadata.createdAt;
        time.textContent = new Date(metadata.createdAt).toLocaleString(undefined, {
            dateStyle: 'medium', timeStyle: 'medium'
        });
    } else {
        time.textContent = 'Date unknown';
    }
    row.querySelector('.rr-format').textContent = audioFormat(metadata);
    const state = row.querySelector('.rr-take-state');
    state.textContent = imported ? 'Imported' : 'In this tab';
    if (warning) {
        const notice = document.createElement('span');
        notice.className = 'rr-audio-warning';
        notice.textContent = warning + ' · Check audio before sharing';
        row.append(notice);
    }
    const url = URL.createObjectURL(wav);
    row.querySelector('.rr-listen').dataset.wav = url;
    const take = {metadata, wav, url, state, exported: imported};
    row.querySelector('.rr-export').onclick = () => exportTakes([take]);
    const id = metadata.recordingId.toLowerCase();
    row.dataset.id = id;
    const description = row.querySelector('strong').textContent.toLowerCase() + ' at ' + clock(seconds);
    const remove = row.querySelector('.rr-delete');
    remove.setAttribute('aria-label', 'Delete ' + description);
    remove.onclick = () => confirmAction('Delete ' + description + '?',
        'This removes the recording from this tab and future exports. Existing ZIP files stay unchanged.',
        'Delete', () => {
            clearBundleMessage();
            editor.clearMonitor();
            takes.delete(id);
            review.removeVoice(id);
            editedCollection = (takes.size > 0 || review.items.size > 0) && (editedCollection || take.exported);
            const focus = row.nextElementSibling || row.previousElementSibling;
            row.remove();
            URL.revokeObjectURL(url);
            byId('count').textContent = takes.size;
            message.textContent = editedCollection ? 'Recording removed. Export a new ZIP to keep this version.' : 'Recording removed.';
            (focus?.querySelector('.rr-delete') || change).focus();
        }, true);
    takes.set(id, take);
    // ISO UTC timestamps sort chronologically, including after a second review is imported.
    const next = Array.from(history.children).find(item =>
        item.querySelector('time').dateTime < time.dateTime);
    history.insertBefore(row, next || null);
    byId('count').textContent = takes.size;
}

function videoDetails() {
    return {name: source.name, size: source.size, duration: video.duration,
        width: video.videoWidth, height: video.videoHeight};
}

// Keep short browser-managed Blobs instead of a growing JS sample buffer. The app does not persist media.
function startRecording(sampleRate, channels, focus) {
    const stride = frameBytes(channels);
    clearBundleMessage();
    const createdAt = new Date().toISOString();
    const signal = signalCheck(sampleRate, channels);
    const chunks = [];
    let frames = 0;
    return {
        frameBytes: stride,
        // Stop with room for the last audio block, metadata and ZIP headers.
        maxBytes: 2 ** 31 - 12 * 1024 * 1024,
        maxAnchors: 32000,
        append(offset, bytes) {
            if (offset !== frames || bytes.byteLength % stride) {
                throw new Error('Audio frame offset mismatch.');
            }
            signal.check(bytes);
            chunks.push(new Blob([bytes]));
            frames += bytes.byteLength / stride;
            return {frames};
        },
        finish(anchors, kind) {
            const take = makeTake({pcm: new Blob(chunks), sampleRate, channels, anchors, kind, createdAt,
                video: videoDetails(), videoId, recordingId: crypto.randomUUID()});
            take.warning = signal.warning();
            addTake(take, false);
            review.attachVoice(focus, take.metadata.recordingId);
            message.textContent = 'Take added. Export a ZIP to keep it.';
            return {frames, warning: take.warning};
        }
    };
}

const editor = startEditor({
    startRecording, confirmAction, onState: updateActions, busy: () => busy, hasUnsaved,
    reviewChanged() {
        clearBundleMessage();
        editedCollection = !!(review.items.size || takes.size);
    }
});
review = editor.review;

if (window.top !== window.self) {
    byId('open-status').textContent = 'Open Video Commentary in its own tab to use the editor.';
} else if (!window.isSecureContext) {
    byId('open-status').textContent = 'Serve this site over HTTPS or localhost to open the editor.';
} else {
    byId('open-status').textContent = '';
    picker.disabled = false;
}
picker.onchange = async () => {
    const file = picker.files[0];
    if (!file) {
        return;
    }
    picker.value = '';
    const status = byId('open-status');
    if (!/\.mp4$/i.test(file.name) || /[/\\\x00-\x1f\x7f-\x9f]/.test(file.name)) {
        status.textContent = 'Choose an MP4 with a valid filename.';
        return;
    }
    if (!crypto.randomUUID) {
        status.textContent = 'Open this page over HTTPS or localhost.';
        return;
    }
    status.textContent = 'Opening video…';
    picker.disabled = true;
    try {
        const header = await file.slice(4, 8).text();
        if (header !== 'ftyp') {
            throw new Error('Invalid MP4 header.');
        }
        source = file;
        videoId = crypto.randomUUID();
        video.src = URL.createObjectURL(file);
    } catch {
        status.textContent = 'Could not read the file. Choose a playable MP4.';
        picker.disabled = false;
    }
};

video.addEventListener('loadedmetadata', () => {
    if (source) {
        byId('filename').textContent = source.name;
        byId('open-status').textContent = '';
        byId('open').hidden = true;
        byId('local-studio').hidden = false;
    }
});
video.addEventListener('error', () => {
    if (!byId('open').hidden) {
        URL.revokeObjectURL(video.src);
        source = null;
        picker.disabled = false;
        byId('open-status').textContent = 'This browser could not play that video. Choose another MP4.';
    }
});

change.onclick = () => {
    if (takes.size || review.items.size) {
        confirmAction('Change video?', hasUnsaved()
            ? 'Unexported changes will be lost. Cancel and export a ZIP to keep them.'
            : 'This clears the review from this tab. You can reopen it from a saved ZIP.',
            'Change video', clearProject);
    } else {
        clearProject();
    }
};

function clearProject() {
    editedCollection = false;
    const url = video.src;
    editor.clearVideo();
    URL.revokeObjectURL(url);
    for (const take of takes.values()) {
        URL.revokeObjectURL(take.url);
    }
    takes.clear();
    editor.updateControls();
    source = null;
    history.replaceChildren();
    byId('count').textContent = '0';
    clearBundleMessage();
    byId('local-studio').hidden = true;
    byId('open').hidden = false;
    picker.disabled = false;
    picker.focus();
}

async function runBundleAction(progress, action) {
    busy = true;
    editor.updateControls();
    clearBundleMessage();
    message.textContent = progress;
    try {
        await action();
    } catch (error) {
        message.textContent = error.message;
    } finally {
        busy = false;
        editor.updateControls();
    }
}

function exportTakes(selection, includeReview = false) {
    const all = selection.length === takes.size && (includeReview || [...review.items.values()].every(item => item.recordingId));
    return runBundleAction('Preparing ZIP on this device…', async () => {
        const items = [...review.items.values()].filter(item => includeReview ||
            item.recordingId === selection[0]?.metadata.recordingId.toLowerCase());
        let data;
        if (items.length) {
            data = {version: 1, video: {name: source.name, bytes: source.size, width: video.videoWidth,
                height: video.videoHeight, durationSeconds: video.duration}, items};
            readReview(data, video.duration);
        }
        const parts = recordingParts(selection, undefined, data);
        const links = [];
        const base = (selection[0]?.metadata.videoPath ?? source.name).slice(0, -4) + ' - commentary';
        for (const [index, entries] of parts.entries()) {
            const part = 'Part ' + (index + 1) + ' of ' + parts.length;
            const zip = await createZip(entries);
            const link = document.createElement('a');
            link.href = URL.createObjectURL(zip);
            preparedZips.push(link.href);
            link.download = selection.length === 1 && !items.length ? selection[0].metadata.wavName.replace(/\.wav$/, '.zip')
                : base + (parts.length > 1 ? ' - ' + part : '') + '.zip';
            const count = entries.filter(entry => entry.name.endsWith('.wav')).length;
            const contents = count ? count + (count === 1 ? ' recording' : ' recordings') : 'notes';
            link.textContent = parts.length > 1 ? part + ' (' + contents + ')' : 'Download again';
            links.push(link);
        }
        // A download can be cancelled. Only clear the leave warning after explicit confirmation.
        const saved = document.createElement('button');
        saved.textContent = parts.length > 1 ? 'I saved all ' + parts.length + ' ZIPs' : 'I saved the ZIP';
        saved.onclick = () => {
            for (const take of selection) {
                take.exported = true;
                take.state.textContent = 'Exported';
            }
            if (all) {
                editedCollection = false;
            }
            clearBundleMessage();
            message.textContent = hasUnsaved() ? 'Some changes still need exporting.' : 'Review backed up.';
        };
        if (parts.length === 1) {
            message.replaceChildren('Check your downloads. ', links[0], ' ', saved);
            links[0].click();
        } else {
            // Separate clicks avoid browser restrictions on multiple automatic downloads.
            message.replaceChildren('Download every part and import them one at a time. ');
            saved.disabled = true;
            const remaining = new Set(links);
            for (const link of links) {
                link.onclick = () => {
                    remaining.delete(link);
                    saved.disabled = remaining.size > 0;
                };
                message.append(link, ' ');
            }
            message.append(saved);
        }
    });
}

exportAll.onclick = () => exportTakes(Array.from(takes.values()), true);

function durationText(seconds) {
    if (seconds === undefined) {
        return 'Not recorded';
    }
    const milliseconds = Math.round(seconds * 1000);
    return clock(milliseconds / 1000) + '.' + String(milliseconds % 1000).padStart(3, '0');
}

function compareVideos(originals, selected, latest, hasAreas) {
    const dialog = byId('compare');
    const comparisons = byId('comparison');
    comparisons.replaceChildren();
    for (const original of originals) {
        const table = document.createElement('table');
        const header = table.createTHead().insertRow();
        for (const label of ['', 'In the ZIP', 'Open MP4']) {
            const heading = document.createElement('th');
            heading.textContent = label;
            header.append(heading);
        }
        const body = table.createTBody();
        for (const [field, label, format] of [
            ['filename', 'Name', clip => clip.name],
            ['size', 'Bytes', clip => clip.size?.toLocaleString() ?? 'Not recorded'],
            ['duration', 'Duration', clip => durationText(clip.duration)],
            ['resolution', 'Resolution', clip => clip.width + ' × ' + clip.height]
        ]) {
            if (field === 'resolution' && !original.width) {
                continue;
            }
            const row = body.insertRow();
            const heading = document.createElement('th');
            heading.scope = 'row';
            heading.textContent = label;
            row.append(heading);
            for (const clip of [original, selected]) {
                const value = document.createElement(original.differences.includes(field) ? 'strong' : 'span');
                value.textContent = format(clip);
                row.insertCell().append(value);
            }
        }
        comparisons.append(table);
    }
    const outside = latest > selected.duration + 0.01;
    byId('compare-title').textContent = outside ? 'Recording outside this video' : 'Video details differ';
    byId('compare-help').textContent = outside
        ? 'The last timestamp is ' + durationText(latest) + '. Choose a longer copy of the same cut.'
        : 'All timestamps fit. Load only if the scenes still line up. Times stay unchanged and future exports use the open MP4’s details.';
    if (hasAreas && !outside) {
        byId('compare-help').textContent += ' Check that the framing still matches the marked areas.';
    }
    byId('load-anyway').hidden = outside;
    byId('load-anyway').onclick = () => dialog.close('load');
    byId('skip').onclick = () => dialog.close();
    dialog.returnValue = '';
    dialog.showModal();
    return new Promise(resolve => {
        dialog.onclose = () => resolve(!outside && dialog.returnValue === 'load');
    });
}

async function readBundle(file, selected) {
    const entries = await readZip(file);
    const files = new Map(entries.map(({name, blob}) => [name, blob]));
    const incoming = new Map();
    let items = [];
    let reviewVideo;
    if (files.has('review.json')) {
        let data;
        try {
            data = JSON.parse(await files.get('review.json').text());
        } catch {
            throw new Error('The ZIP contains unreadable review data.');
        }
        items = readReview(data);
        const {name, bytes, durationSeconds, width, height} = data.video;
        reviewVideo = {name, size: bytes, duration: durationSeconds, width, height};
        const ratio = selected.width / selected.height;
        if (items.some(item => item.areaPercent) && Math.abs(width / height / ratio - 1) > .005) {
            throw new Error('The aspect ratio differs. Choose a copy with the same framing for marked areas.');
        }
    }
    for (const {name, blob} of entries) {
        if (name === 'review.json' || !name.endsWith('.json')) {
            continue;
        }
        const wavName = name.slice(0, -5) + '.wav';
        if (!files.has(wavName)) {
            throw new Error('A timeline is missing its matching WAV.');
        }
        let metadata;
        try {
            metadata = JSON.parse(await blob.text());
        } catch {
            throw new Error('The ZIP contains an unreadable JSON timeline.');
        }
        if ((metadata?.wavName && metadata.wavName !== wavName) || (metadata?.jsonName && metadata.jsonName !== name)) {
            throw new Error('The ZIP filenames differ from the timeline.');
        }
        const take = await readTake(files.get(wavName), metadata, selected, {reviewMismatch: true});
        if (reviewVideo && (metadata.videoName !== reviewVideo.name ||
                (metadata.videoBytes !== undefined && metadata.videoBytes !== reviewVideo.size))) {
            throw new Error('The audio timeline and review describe different videos.');
        }
        const id = take.metadata.recordingId.toLowerCase();
        if (incoming.has(id)) {
            throw new Error('The ZIP repeats a recording ID.');
        }
        incoming.set(id, take);
    }
    if (incoming.size * 2 + Number(files.has('review.json')) !== entries.length ||
            items.some(item => item.recordingId && !incoming.has(item.recordingId))) {
        throw new Error('Choose a commentary ZIP with matching WAV and JSON files.');
    }
    return {incoming, items, reviewVideo};
}

bundle.onchange = () => {
    const file = bundle.files[0];
    if (!file) {
        return;
    }
    bundle.value = '';
    runBundleAction('Checking commentary on this device…', async () => {
        // Validate the entire archive before changing the timeline.
        const selected = videoDetails();
        const {incoming, items, reviewVideo} = await readBundle(file, selected);
        for (const id of takes.keys()) {
            incoming.delete(id);
        }
        const newItems = items.filter(item => !review.items.has(item.id));
        if (!incoming.size && !newItems.length) {
            message.textContent = items.length ? 'All items in this ZIP are already here.' : 'All recordings in this ZIP are already here.';
            return;
        }
        const originals = new Map();
        let latest = 0;
        for (const {metadata, mismatch} of incoming.values()) {
            for (const anchor of metadata.anchors) {
                latest = Math.max(latest, anchor.videoSeconds);
            }
            if (mismatch) {
                originals.set(JSON.stringify(mismatch), mismatch);
            }
        }
        for (const item of newItems) {
            latest = Math.max(latest, item.startSeconds, item.frameSeconds, item.endSeconds ?? 0);
        }
        if (reviewVideo) {
            const differences = videoDifferences(reviewVideo, selected);
            if (differences.length) {
                // The audio and annotations refer to the same source. Show one comparison.
                originals.clear();
                originals.set('review', {...reviewVideo, differences});
            }
        }
        if (originals.size) {
            if (!await compareVideos(originals.values(), selected, latest, items.some(item => item.areaPercent))) {
                message.textContent = items.length ? 'Import cancelled. Your review is unchanged.' : 'No recordings imported.';
                return;
            }
        } else if (latest > selected.duration + 0.01) {
            throw new Error('A timestamp at ' + durationText(latest) + ' falls outside this video. Choose the original MP4.');
        }
        for (const take of incoming.values()) {
            take.warning = await checkRecording(take);
        }
        for (const take of incoming.values()) {
            if (!takes.size && !originals.size) {
                videoId = take.metadata.videoId;
            }
            if (take.mismatch) {
                take.metadata.videoId = videoId;
                take.metadata.videoOid = null;
            }
            addTake(take, true);
        }
        const added = review.merge(items);
        message.textContent = items.length ? 'Added to review · ' + incoming.size + ' audio · ' + added + ' annotations.'
            : 'Imported ' + incoming.size + (incoming.size === 1 ? ' recording.' : ' recordings.');
        if (originals.size) {
            editedCollection = true;
            message.textContent += ' Export a new ZIP to save the updated video details.';
        }
    });
};
