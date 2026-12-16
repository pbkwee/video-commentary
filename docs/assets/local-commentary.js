import {readReview} from './review-data.js';
import {clock, startEditor} from './commentary-editor.js';
import {audioFormat, frameBytes, makeTake, readTake} from './commentary-media.js';
import {createZip, readZip} from './commentary-zip.js';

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
let preparedZip;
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

function confirmAction(question, consequence, label, action) {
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
    dialog.showModal();
}

function clearBundleMessage() {
    if (preparedZip) {
        URL.revokeObjectURL(preparedZip);
        preparedZip = null;
    }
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

function addTake({metadata, wav}, imported) {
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
            (focus?.querySelector('.rr-at') || change).focus({preventScroll: true});
        });
    takes.set(id, take);
    // ISO UTC timestamps sort chronologically, including after a second review is imported.
    const next = Array.from(history.children).find(item =>
        item.querySelector('time').dateTime < time.dateTime);
    history.insertBefore(row, next || null);
    byId('count').textContent = takes.size;
}

// Keep short browser-managed Blobs instead of a growing JS sample buffer. The app does not persist media.
function startRecording(sampleRate, channels, focus) {
    const stride = frameBytes(channels);
    clearBundleMessage();
    const createdAt = new Date().toISOString();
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
            chunks.push(new Blob([bytes]));
            frames += bytes.byteLength / stride;
            return {frames};
        },
        finish(anchors, kind) {
            const take = makeTake({pcm: new Blob(chunks), sampleRate, channels, anchors, kind, createdAt,
                video: source, videoId, recordingId: crypto.randomUUID()});
            addTake(take, false);
            review.attachVoice(focus, take.metadata.recordingId);
            message.textContent = 'Take added. Export a ZIP to keep it.';
            return {frames};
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
        const entries = [];
        for (const {metadata, wav} of selection) {
            entries.push({name: metadata.wavName, blob: wav},
                {name: metadata.jsonName, blob: new Blob([JSON.stringify(metadata)], {type: 'application/json'})});
        }
        const items = [...review.items.values()].filter(item => includeReview ||
            item.recordingId === selection[0]?.metadata.recordingId.toLowerCase());
        if (items.length) {
            const data = {version: 1, video: {name: source.name, bytes: source.size, width: video.videoWidth,
                height: video.videoHeight, durationSeconds: video.duration}, items};
            readReview(data, video.duration);
            entries.push({name: 'review.json', blob: new Blob([JSON.stringify(data)], {type: 'application/json'})});
        }
        const zip = await createZip(entries);
        const link = document.createElement('a');
        preparedZip = URL.createObjectURL(zip);
        link.href = preparedZip;
        link.download = selection.length === 1 && !items.length ? selection[0].metadata.wavName.replace(/\.wav$/, '.zip')
            : source.name.slice(0, -4) + ' - commentary.zip';
        // Keep a direct download available if the browser needs a fresh tap after a long export.
        link.textContent = 'Download again';
        // A download can be cancelled. Only clear the leave warning after explicit confirmation.
        const saved = document.createElement('button');
        saved.textContent = 'I saved the ZIP';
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
        message.replaceChildren('Check your downloads. ', link, ' ', saved);
        link.click();
    });
}

exportAll.onclick = () => exportTakes(Array.from(takes.values()), true);

async function readBundle(file) {
    const entries = await readZip(file);
    const files = new Map(entries.map(({name, blob}) => [name, blob]));
    const incoming = new Map();
    let items = [];
    let original = source;
    if (files.has('review.json')) {
        let data;
        try {
            data = JSON.parse(await files.get('review.json').text());
        } catch {
            throw new Error('The ZIP contains unreadable review data.');
        }
        items = readReview(data, video.duration);
        const {name, bytes, width, height} = data.video;
        if (name !== source.name || bytes !== source.size || width !== video.videoWidth || height !== video.videoHeight) {
            const ratio = video.videoWidth / video.videoHeight;
            if ((width === video.videoWidth && height === video.videoHeight) || Math.abs(width / height / ratio - 1) > .005) {
                throw new Error('The video differs from this review. Choose the original MP4.');
            }
            original = {name, size: bytes};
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
        const take = await readTake(files.get(wavName), metadata, original, source);
        if (take.metadata.anchors.some(anchor => anchor.videoSeconds > video.duration + 0.01)) {
            throw new Error('A timestamp falls outside this video. Choose the original MP4.');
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
    if (original !== source) {
        const accepted = await new Promise(resolve => {
            confirmAction('Import a different resolution?',
                'This review is for ' + original.name + '. Confirm this is the same cut with the same framing. ' +
                'The duration and aspect ratio match, but edits or cropping can move notes.',
                'Same cut', () => resolve(true));
            byId('confirm').addEventListener('close', () => resolve(false), {once: true});
        });
        if (!accepted) {
            throw new Error('Import cancelled. Your review is unchanged.');
        }
    }
    return {incoming, items};
}

bundle.onchange = () => {
    const file = bundle.files[0];
    if (!file) {
        return;
    }
    bundle.value = '';
    runBundleAction('Checking commentary on this device…', async () => {
        // Validate the entire archive before changing the timeline.
        const {incoming, items} = await readBundle(file);
        let count = 0;
        for (const [id, take] of incoming) {
            if (takes.has(id)) {
                continue;
            }
            if (!takes.size) {
                videoId = take.metadata.videoId;
            }
            addTake(take, true);
            count++;
        }
        const added = review.merge(items);
        if (items.length) {
            message.textContent = added || count ? 'Added to review · ' + count + ' audio · ' + added + ' annotations.'
                : 'All items in this ZIP are already here.';
            return;
        }
        message.textContent = count ? 'Imported ' + count + (count === 1 ? ' recording.' : ' recordings.')
            : 'All recordings in this ZIP are already here.';
    });
};
