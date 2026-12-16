const defaults = {
    play: ' ', earlier: 'arrowleft', later: 'arrowright', replay: 'p', note: 'n', area: 'a',
    comment: 'c', record: 'r', pause: 'm', in: 'i', out: 'o', cut: 'x', keep: 'f', shorten: 's'
};
const labels = {
    play: 'Play / pause', earlier: 'Jog / skip back', later: 'Jog / skip ahead', replay: 'Replay to here',
    note: 'Write a note', area: 'Mark area', comment: 'Voice comment', record: 'Narration', pause: 'Pause mic',
    in: 'Mark in', out: 'Mark out', cut: 'Cut', keep: 'Keep', shorten: 'Shorten'
};
const special = {arrowleft: 'ArrowLeft', arrowright: 'ArrowRight', arrowup: 'ArrowUp', arrowdown: 'ArrowDown', ' ': 'Space'};
const storageKey = 'video-commentary.keys.v1';
const byId = name => document.getElementById('rrid-' + name);

function valid(key) {
    return typeof key === 'string' && (/^[a-z0-9,./;]$/.test(key) || Object.hasOwn(special, key));
}

export function shortcuts(run) {
    const keys = {...defaults};
    const names = Object.keys(keys);
    const dialog = byId('keys');
    const message = byId('key-message');
    let waiting;
    let keyboardFocus = false;
    try {
        const saved = JSON.parse(localStorage.getItem(storageKey));
        if (saved && names.every(name => valid(saved[name])) && new Set(names.map(name => saved[name])).size === names.length) {
            for (const name of names) {
                keys[name] = saved[name];
            }
        }
    } catch {
        // Private browsing and storage restrictions can leave us with just the defaults.
    }

    function showKey(button, name) {
        const key = keys[name];
        const label = special[key] || key.toUpperCase();
        const badge = button.querySelector('kbd');
        if (badge) {
            badge.textContent = {ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓'}[label] || label;
        }
        button.setAttribute('aria-keyshortcuts', special[key] || key);
        button.title = labels[name] + ' (' + label + ')';
    }

    function refresh() {
        byId('key-list').replaceChildren();
        for (const name of names) {
            showKey(byId(name), name);
            const button = document.createElement('button');
            button.append(labels[name], document.createElement('kbd'));
            showKey(button, name);
            button.removeAttribute('aria-keyshortcuts');
            button.onclick = () => {
                waiting = name;
                message.textContent = labels[name] + ' — press a key or Escape to cancel.';
            };
            byId('key-list').append(button);
        }
    }

    function persist() {
        waiting = null;
        refresh();
        try {
            localStorage.setItem(storageKey, JSON.stringify(keys));
            message.textContent = 'Saved in this browser.';
        } catch {
            message.textContent = 'Storage unavailable. Changes apply to this tab only.';
        }
    }

    byId('shortcuts').onclick = () => {
        waiting = null;
        message.textContent = '';
        dialog.showModal();
    };
    byId('defaults').onclick = () => {
        Object.assign(keys, defaults);
        persist();
    };
    byId('done').onclick = () => dialog.close();
    document.addEventListener('pointerdown', () => keyboardFocus = false);
    document.addEventListener('keydown', event => {
        const key = event.key.toLowerCase();
        if (key === 'tab') {
            keyboardFocus = true;
            waiting = null;
            return;
        }
        if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || event.isComposing) {
            return;
        }
        if (dialog.open && waiting) {
            event.preventDefault();
            if (key === 'escape') {
                waiting = null;
                message.textContent = '';
            } else if (!valid(key)) {
                message.textContent = 'Use a letter, digit, arrow or Space.';
            } else {
                const other = names.find(name => name !== waiting && keys[name] === key);
                if (other) {
                    message.textContent = 'Already used for ' + labels[other] + '. Try another key.';
                } else {
                    keys[waiting] = key;
                    persist();
                }
            }
            return;
        }
        if (byId('local-studio').hidden || document.querySelector('dialog[open]') || event.target.isContentEditable ||
                event.target.closest('textarea, select, audio, input:not([type=range])') ||
                (key === ' ' && keyboardFocus && event.target.closest('button, a'))) {
            return;
        }
        const name = names.find(name => keys[name] === key) || ({home: 'start', escape: 'clear'})[key];
        if (name && (!event.repeat || name === 'earlier' || name === 'later')) {
            if (run(name)) {
                event.preventDefault();
            }
        } else if (name) {
            event.preventDefault();
        }
    });
    refresh();
    return showKey;
}
