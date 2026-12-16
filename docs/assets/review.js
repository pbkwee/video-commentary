import {frameArea} from './frame-area.js';

const byId = name => document.getElementById('rrid-' + name);
const titles = {CUT: 'Cut', KEEP: 'Keep', SHORTEN: 'Shorten', NOTE: 'Note', FIX: 'Fix',
    QUESTION: 'Question', CROP_OUT: 'Crop out', VOICE: 'Voice'};
function time(seconds) {
    const tenths = Math.round(seconds * 10);
    return Math.floor(tenths / 600) + ':' + (tenths % 600 / 10).toFixed(1).padStart(4, '0');
}
function label(item) {
    return time(item.startSeconds) + (item.endSeconds === null ? '' : ' – ' + time(item.endSeconds));
}

export function reviewTools(video, {seek, toggle, changed, refresh, confirm}) {
    const items = new Map();
    const list = byId('notes');
    const guide = byId('guide');
    const jog = byId('jog');
    const dialog = byId('write');
    const text = byId('text');
    const kindButtons = byId('kind').querySelectorAll('button');
    let noteKind;
    let pendingKind = null;
    const frame = frameArea(video, message => {
        update(message);
        if (pendingKind && frame.area) {
            selectKind(pendingKind);
            openNote();
        }
    });
    let start = null;
    let end = null;
    let origin = 0;
    let replayEnd = null;
    let returningFromReplay = false;
    let locked = true;
    let selected;
    let lastUndo;
    let draft;

    function range() {
        return start !== null && end !== null;
    }

    function scope() {
        const frameSeconds = video.currentTime;
        return {frameSeconds, startSeconds: range() ? start : frameSeconds, endSeconds: range() ? end : null,
            areaPercent: frame.area};
    }

    function drawPosition() {
        const now = video.currentTime;
        byId('precise').textContent = time(now);
        byId('return').disabled = Math.abs(origin - now) < .01;
        byId('replay').disabled = now < .01;
        jog.setAttribute('aria-valuenow', now.toFixed(2));
        jog.setAttribute('aria-valuetext', time(now));
        if (jog.clientWidth && video.paused) {
            jog.replaceChildren();
            for (let s = Math.ceil(now - 3); s <= now + 3; s++) {
                if (s < 0 || s > video.duration) {
                    continue;
                }
                const tick = document.createElement('span');
                tick.style.left = (50 + (s - now) * 100 / 6) + '%';
                if ((jog.clientWidth > 330 || s % 2 === 0) && Math.abs(s - now) * jog.clientWidth / 6 < jog.clientWidth / 2 - 20) {
                    tick.textContent = time(s).slice(0, -2);
                }
                jog.append(tick);
            }
        }
    }
    new ResizeObserver(drawPosition).observe(jog);

    function update(message) {
        const paused = video.paused;
        // While positioning an existing draft, keep the frame and the note together.
        for (const selector of ['.rr-timeline', '.rr-transport', '#rrid-precision', '.rr-recorder',
                '.rr-recordings', '.rr-studio-heading', '#rrid-in', '#rrid-out', '#rrid-decide']) {
            document.querySelector(selector).inert = !!pendingKind;
        }
        byId('precision').hidden = !paused;
        byId('in').setAttribute('aria-pressed', start !== null);
        byId('out').setAttribute('aria-pressed', end !== null);
        byId('area').setAttribute('aria-pressed', !!frame.area || frame.drawing);
        byId('decide').hidden = !range();
        byId('selection').hidden = start === null && end === null && !frame.area && !frame.drawing;
        const span = range() ? label(scope()) : start !== null ? 'In ' + time(start) : end !== null ? 'Out ' + time(end) : '';
        byId('span').textContent = [span, frame.area ? 'Area marked' : ''].filter(Boolean).join(' · ');
        guide.textContent = message || (frame.drawing ? 'Drag over the picture or tap two opposite corners.'
            : range() ? 'Choose a decision or add feedback for this range.'
            : start !== null ? 'Move ahead, then mark Out.' : end !== null ? 'Move back, then mark In.'
            : paused ? 'Drag the ruler to jog. Use Area to point something out.' : 'Tap the video to pause and fine-tune.');
        byId('clear').textContent = pendingKind ? 'Back to note' : 'Clear';
        const band = byId('pending');
        band.hidden = start === null && end === null;
        if (!band.hidden) {
            band.style.left = (start ?? end) / video.duration * 100 + '%';
            band.style.width = range() ? (end - start) / video.duration * 100 + '%' : '0%';
        }
        drawPosition();
    }

    function clear() {
        pendingKind = null;
        start = end = selected = null;
        frame.show(null);
        update();
    }

    function show(item) {
        seek(item.frameSeconds);
        pendingKind = null;
        origin = item.frameSeconds;
        start = end = null;
        selected = item;
        frame.show(item.areaPercent);
        update(titles[item.kind] + ' · ' + label(item) + (item.text ? ' · ' + item.text.slice(0, 160) : ''));
        if (video.getBoundingClientRect().top < 0) {
            video.scrollIntoView({block: 'start'});
        }
    }

    function renderList() {
        list.replaceChildren();
        const bands = byId('bands');
        bands.querySelectorAll('button').forEach(button => button.remove());
        let count = 0;
        for (const item of [...items.values()].sort((a, b) => a.startSeconds - b.startSeconds || b.createdAt.localeCompare(a.createdAt))) {
            const title = titles[item.kind] + ' · ' + label(item);
            const band = document.createElement('button');
            band.className = 'rr-band';
            band.dataset.kind = item.kind;
            band.style.left = item.startSeconds / video.duration * 100 + '%';
            band.style.width = ((item.endSeconds ?? item.startSeconds) - item.startSeconds) / video.duration * 100 + '%';
            band.title = title;
            band.setAttribute('aria-label', title);
            band.onclick = () => show(item);
            bands.append(band);
            if (item.kind === 'VOICE') {
                continue;
            }
            count++;
            const row = document.createElement('li');
            const visit = document.createElement('button');
            visit.textContent = title + (item.areaPercent ? ' · Area' : '');
            visit.onclick = () => show(item);
            const body = document.createElement('div');
            const date = document.createElement('time');
            date.dateTime = item.createdAt;
            date.textContent = new Date(item.createdAt).toLocaleString();
            body.append(item.text, date);
            const remove = document.createElement('button');
            remove.textContent = 'Remove';
            remove.onclick = () => confirm('Remove ' + title + '?', 'Existing ZIP files stay unchanged.', 'Remove', () => {
                items.delete(item.id);
                lastUndo = {item, removed: true};
                commit();
            });
            row.append(visit, body, remove);
            list.append(row);
        }
        byId('review-count').textContent = count;
        byId('undo').disabled = !lastUndo;
        refresh();
    }

    function commit(message) {
        text.value = '';
        clear();
        changed();
        renderList();
        update(message);
    }

    function add(kind, description = '', target = scope(), recordingId) {
        const item = {id: crypto.randomUUID(), kind, text: description, createdAt: new Date().toISOString(), ...target, recordingId};
        items.set(item.id, item);
        lastUndo = recordingId ? null : {item, removed: false};
        commit(titles[kind] + ' added. Export the ZIP to keep your changes.');
    }

    byId('undo').onclick = () => {
        const {item, removed} = lastUndo;
        if (removed) {
            items.set(item.id, item);
        } else {
            items.delete(item.id);
        }
        lastUndo = null;
        commit('Last change undone.');
        if (!removed && item.endSeconds !== null) {
            start = item.startSeconds;
            end = item.endSeconds;
            update();
        }
    };

    function boundary(isStart) {
        video.pause();
        const now = video.currentTime;
        if ((isStart && end !== null && now >= end) || (!isStart && start !== null && now <= start)) {
            update(isStart ? 'Move earlier than Out to mark In.' : 'Move later than In to mark Out.');
            return;
        }
        if (isStart) {
            start = now;
        } else {
            end = now;
        }
        update();
    }
    byId('in').onclick = () => boundary(true);
    byId('out').onclick = () => boundary(false);
    byId('clear').onclick = () => {
        if (pendingKind) {
            frame.show(draft.areaPercent);
            openNote();
        } else {
            clear();
        }
    };
    for (const name of ['cut', 'keep', 'shorten']) {
        byId(name).onclick = () => {
            if (range()) {
                video.pause();
                add(name.toUpperCase());
            }
        };
    }

    byId('area').onclick = () => {
        video.pause();
        selected = null;
        if (pendingKind && frame.drawing) {
            frame.show(draft.areaPercent);
            openNote();
            return;
        }
        frame.show(null, !frame.drawing);
        update();
        if (video.getBoundingClientRect().top < 0) {
            video.scrollIntoView({block: 'start'});
        }
    };
    function selectKind(kind) {
        noteKind = kind;
        for (const button of kindButtons) {
            button.setAttribute('aria-pressed', button.value === kind);
        }
    }

    function pickArea(kind) {
        dialog.close();
        pendingKind = kind;
        byId('area').click();
    }
    byId('pick-area').onclick = () => pickArea(noteKind);
    for (const button of kindButtons) {
        button.onclick = () => {
            if (button.value === 'CROP_OUT' && !draft.areaPercent) {
                pickArea(button.value);
            } else {
                selectKind(button.value);
                text.focus();
            }
        };
    }

    function openNote() {
        if (!pendingKind) {
            text.value = '';
            selectKind('NOTE');
        }
        pendingKind = null;
        draft = scope();
        byId('pick-area').textContent = draft.areaPercent ? 'Redraw marked area' : 'Mark area on video';
        byId('note-title').textContent = 'Feedback · ' + label(draft);
        byId('add').disabled = !draft.areaPercent && !text.value.trim();
        update();
        dialog.showModal();
        text.focus();
    }
    byId('note').onclick = () => {
        if (pendingKind) {
            byId('clear').click();
            return;
        }
        video.pause();
        if (frame.drawing) {
            frame.show(null);
            update();
        }
        openNote();
    };
    text.oninput = () => byId('add').disabled = !text.value.trim() && !draft.areaPercent;
    text.onkeydown = event => {
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
            event.preventDefault();
            byId('add').click();
        }
    };
    byId('dismiss').onclick = () => dialog.close();
    byId('add').onclick = () => {
        dialog.close();
        add(noteKind, text.value.trim(), draft);
    };

    function move(seconds) {
        if (!locked) {
            replayEnd = null;
            seek(Math.max(0, Math.min(video.duration, seconds)));
            drawPosition();
        }
    }
    byId('earlier').onclick = () => move(video.currentTime - .2);
    byId('later').onclick = () => move(video.currentTime + .2);
    byId('return').onclick = () => move(origin);
    let drag;
    jog.onpointerdown = event => {
        if (locked || !event.isPrimary || event.button !== 0) {
            return;
        }
        jog.setPointerCapture(event.pointerId);
        drag = {x: event.clientX, from: video.currentTime};
    };
    jog.onpointermove = event => {
        if (drag && jog.hasPointerCapture(event.pointerId)) {
            move(drag.from + (drag.x - event.clientX) * 6 / jog.clientWidth);
        }
    };
    jog.onlostpointercapture = () => drag = null;

    function checkReplay() {
        if (replayEnd === null || video.paused) {
            return;
        }
        if (video.currentTime >= replayEnd) {
            const target = replayEnd;
            returningFromReplay = !video.paused;
            replayEnd = null;
            seek(target);
        } else {
            requestAnimationFrame(checkReplay);
        }
    }
    byId('replay').onclick = () => {
        const target = video.currentTime;
        if (!target || !video.paused) {
            return;
        }
        move(target - 2);
        replayEnd = target;
        toggle();
    };
    video.addEventListener('play', () => {
        if (pendingKind) {
            video.pause();
            return;
        }
        frame.show(null);
        selected = null;
        update();
        checkReplay();
    });
    video.addEventListener('pause', () => {
        if (!returningFromReplay) {
            origin = video.currentTime;
        }
        returningFromReplay = false;
        replayEnd = null;
        update();
    });
    video.addEventListener('seeking', () => {
        if (selected && Math.abs(selected.frameSeconds - video.currentTime) > .01) {
            selected = null;
            frame.show(null);
            update();
        }
        drawPosition();
    });
    video.addEventListener('loadedmetadata', () => {
        jog.setAttribute('aria-valuemax', video.duration);
        update();
    });

    return {
        items, show,
        hasDraft: () => (dialog.open || pendingKind) && !!text.value.trim(),
        setState(recording, ready, busy) {
            locked = recording || !ready || busy;
            byId('review').hidden = recording || !ready;
            for (const id of ['review', 'notes', 'bands', 'picture']) {
                byId(id).inert = locked;
            }
            byId('undo').disabled = locked || !lastUndo;
            byId('shortcuts').disabled = locked;
            if (locked) {
                replayEnd = null;
            }
        },
        voiceTarget() {
            return range() || frame.area ? scope() : null;
        },
        attachVoice(target, recordingId) {
            if (target) {
                add('VOICE', '', target, recordingId);
            }
        },
        removeVoice(id) {
            for (const item of items.values()) {
                if (item.recordingId === id) {
                    items.delete(item.id);
                }
            }
            if (selected?.recordingId === id) {
                clear();
            }
            renderList();
        },
        merge(incoming) {
            const previous = items.size;
            for (const item of incoming) {
                if (!items.has(item.id)) {
                    items.set(item.id, item);
                }
            }
            lastUndo = null;
            renderList();
            return items.size - previous;
        },
        reset() {
            items.clear();
            lastUndo = null;
            origin = 0;
            draft = null;
            text.value = '';
            clear();
            renderList();
        }
    };
}
