const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {chromium} = require('playwright');

function makeVideo(directory, name, color, gop = 250, size = '320x180') {
    const filename = path.join(directory, name);
    execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':size=' + size + ':rate=5:duration=30',
        '-codec:v', 'libx264', '-g', String(gop), '-movflags', '+faststart', filename]);
    return filename;
}

const phone = {viewport: {width: 390, height: 844}, hasTouch: true};

async function openOffline(browser, origin, filename, failures, {context, smallParts = false} = {}) {
    const page = context ? await context.newPage() : await browser.newPage(phone);
    page.setDefaultTimeout(6000);
    page.on('pageerror', error => failures.push(error.message));
    page.on('console', message => {
        if (message.type() === 'error') {
            failures.push(message.text());
        }
    });
    await page.route('**/*', route => {
        const request = route.request();
        if (new URL(request.url()).origin !== origin || request.method() !== 'GET') {
            failures.push(request.method() + ' ' + request.url());
            return route.abort();
        }
        if (smallParts && request.url().endsWith('/commentary-zip.js')) {
            // Exercise the download controls with a one-take budget in this fixture only.
            const code = fs.readFileSync('docs/assets/commentary-zip.js', 'utf8');
            return route.fulfill({contentType: 'text/javascript', body: code.replace('partBytes = MAX_BYTES', 'partBytes = 1')});
        }
        return route.continue();
    });
    await page.addInitScript(() => {
        window.deviceQueries = 0;
        const devices = navigator.mediaDevices;
        const list = devices.enumerateDevices.bind(devices);
        devices.enumerateDevices = () => {
            window.deviceQueries++;
            return list();
        };
    });
    await page.goto(origin + '/video-commentary/');
    assert.equal(await page.evaluate(() => window.deviceQueries), 0);
    await page.locator('#rrid-theme').selectOption('light');
    await page.reload();
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
    await page.locator('#rrid-theme').selectOption('cut');
    page.on('request', request => {
        if (request.url().startsWith('http')) {
            failures.push('Unexpected request after page load ' + request.url());
        }
    });
    await page.context().setOffline(true);
    await page.locator('#rrid-iflocal_video').setInputFiles(filename);
    await page.waitForFunction(() => document.querySelector('video').duration === 30 &&
        !document.getElementById('rrid-record').disabled);
    assert.equal(await page.locator('.rr-take').count(), 0);
    return page;
}

async function record(page, button, seconds, count) {
    await page.locator('#rrid-ifvideo_position').evaluate((input, position) => {
        input.value = position;
        input.dispatchEvent(new Event('input'));
    }, seconds);
    await page.waitForFunction(() => !document.querySelector('video').seeking);
    await page.locator('#rrid-' + button).tap();
    await page.waitForFunction(() => document.getElementById('rrid-level').value > 0);
    if (button === 'record') {
        await page.waitForFunction(start => document.querySelector('video').currentTime > start + .3, seconds);
        await page.locator('#rrid-play').tap();
    } else {
        await page.waitForFunction(() => document.getElementById('rrid-elapsed').textContent !== '0:00');
    }
    await page.locator('#rrid-stop').tap();
    await page.waitForFunction(expected => document.querySelectorAll('.rr-take').length === expected, count);
}

async function checkTakes(page) {
    const positions = await page.locator('.rr-take .rr-at').evaluateAll(buttons => buttons.map(b => Number(b.dataset.seconds)));
    assert.deepEqual(positions.sort((a, b) => a - b), [3, 12]);
    assert.equal(await page.locator('.rr-marker').count(), 2);
    await page.getByRole('button', {name: 'Recording at 0:12'}).tap();
    assert.equal(await page.locator('video').evaluate(v => v.currentTime), 12);
    const first = page.locator('.rr-take').filter({has: page.locator('.rr-at[data-seconds="3"]')});
    await first.locator('.rr-at').tap();
    assert.equal(await page.locator('video').evaluate(v => v.currentTime), 3);
    await first.locator('.rr-listen').tap();
    await page.waitForFunction(() => document.querySelector('audio')?.currentTime > 0);
    await first.locator('.rr-listen').tap();
    for (const width of [320, 390, 768, 1280]) {
        await page.setViewportSize({width, height: 844});
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Overflow at ' + width);
    }
}

async function channelWorkflow(browser, origin, directory, failures, video) {
    const page = await openOffline(browser, origin, video, failures);
    const control = id => page.locator('#rrid-' + id);
    const selector = control('channels');
    assert.equal(await selector.inputValue(), 'auto');

    await control('channel-help').tap();
    assert.match(await control('audio-info').innerText(), /Auto[\s\S]*Mono[\s\S]*Stereo[\s\S]*Clipping/);
    await control('audio-done').tap();
    assert.ok(await control('audio-info').isHidden());
    assert.equal(await selector.inputValue(), 'auto');

    // Feed known, distinct signed levels through the browser's real audio graph.
    await page.evaluate(() => {
        const context = new AudioContext();
        const merger = context.createChannelMerger(2);
        window.sources = [.5, -.125].map((value, index) => {
            const source = context.createConstantSource();
            source.offset.value = value;
            source.connect(merger, 0, index);
            source.start();
            return source;
        });
        window.inputChannels = 2;
        navigator.mediaDevices.getUserMedia = async ({audio}) => {
            window.requestedChannels = audio.channelCount;
            await context.resume();
            const destination = context.createMediaStreamDestination();
            merger.connect(destination);
            const stream = destination.stream;
            if (window.inputChannels === 1) {
                // Chromium's synthetic destination always advertises two channels.
                destination.channelCount = 1;
                stream.getAudioTracks()[0].getSettings = () => ({channelCount: 1});
            }
            return stream;
        };
    });

    const begin = async () => {
        await control('comment').click();
        await page.waitForFunction(() => document.querySelector('#rrid-level').value > 0);
        assert.ok(await selector.isDisabled());
    };
    const save = async count => {
        await control('stop').click();
        await page.waitForFunction(n => document.querySelectorAll('.rr-take').length === n, count);
        assert.ok(await selector.isEnabled());
    };
    await begin();
    assert.deepEqual(await page.evaluate(() => window.requestedChannels), {ideal: 2});
    const format = await control('format').innerText();
    assert.match(format, /^[0-9.]+ kHz · 24-bit · Stereo$/);
    assert.ok(await control('level-right').isVisible());
    await control('peak').filter({hasText: '-6.0 dBFS'}).waitFor();
    assert.equal(await control('peak-right').innerText(), '-18.1 dBFS');
    // Cross a full two-second PCM chunk before flushing the partial block on pause.
    await control('elapsed').filter({hasText: '0:02'}).waitFor();
    await control('pause').click();
    for (const id of ['level', 'level-right']) {
        assert.equal(await control(id).evaluate(m => m.value), 0);
    }
    await control('pause').click();
    await page.waitForFunction(() => document.querySelector('#rrid-level-right').value > 0);
    await save(1);
    assert.equal(await page.locator('.rr-format').innerText(), format);

    await selector.selectOption('mono');
    await begin();
    assert.ok(await control('level-right').isHidden());
    assert.match(await control('format').innerText(), /Mono$/);
    await control('peak').filter({hasText: '-14.5 dBFS'}).waitFor();
    await save(2);
    assert.equal(await page.evaluate(() => localStorage.getItem('video-commentary.channels')), 'mono');

    await selector.selectOption('stereo');
    await begin();
    assert.deepEqual(await page.evaluate(() => window.requestedChannels), {exact: 2});
    await page.evaluate(() => window.sources[1].offset.value = -1);
    await control('peak-right').filter({hasText: 'Clipping'}).waitFor();
    assert.equal(await control('peak').innerText(), '-6.0 dBFS');
    await save(3);

    // Even a browser that ignores an exact stereo constraint must not produce fake stereo.
    await page.evaluate(() => {
        window.sources[1].offset.value = -.125;
        window.inputChannels = 1;
    });
    await control('comment').click();
    await control('status').filter({hasText: 'Stereo unavailable'}).waitFor();
    assert.equal(await page.locator('.rr-take').count(), 3);
    await selector.selectOption('auto');
    await begin();
    assert.match(await control('format').innerText(), /Mono$/);
    await save(4);
    const download = page.waitForEvent('download');
    await control('export-all').click();
    const archive = path.join(directory, 'channels.zip');
    await (await download).saveAs(archive);
    const files = execFileSync('unzip', ['-Z1', archive], {encoding: 'utf8'}).trim().split('\n');
    const takes = files.filter(name => name.endsWith('.json'))
        .map(name => JSON.parse(execFileSync('unzip', ['-p', archive, name], {encoding: 'utf8'})))
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    assert.deepEqual(takes.map(t => t.channels), [2, 1, 2, 1]);
    assert.ok(takes[0].anchors.some(a => a.audioFrame >= 2 * takes[0].sampleRate && a.audioSeconds === a.audioFrame / takes[0].sampleRate));
    assert.equal(format, takes[0].sampleRate / 1000 + ' kHz · 24-bit · Stereo');
    const samples = execFileSync('unzip', ['-p', archive, takes[0].wavName], {maxBuffer: 8 * 1024 ** 2}).subarray(68);
    assert.equal(samples.length, takes[0].frames * 6);
    const pair = samples.indexOf(Buffer.from('0000400000f0', 'hex')); // +0.5 left and -0.125 right
    assert.ok(pair >= 0 && pair % 6 === 0);
    await page.close();

    const restored = await openOffline(browser, origin, video, failures);
    await restored.locator('#rrid-iflocal_bundle').setInputFiles(archive);
    await restored.locator('.rr-format').nth(3).waitFor();
    assert.equal(await restored.locator('.rr-format').filter({hasText: 'Stereo'}).count(), 2);
    assert.equal(await restored.locator('.rr-format').filter({hasText: 'Mono'}).count(), 2);
    const again = restored.waitForEvent('download');
    await restored.locator('#rrid-export-all').click();
    const roundTrip = path.join(directory, 'restored-channels.zip');
    await (await again).saveAs(roundTrip);
    for (const filename of files) {
        const extract = zip => execFileSync('unzip', ['-p', zip, filename], {maxBuffer: 8 * 1024 ** 2});
        assert.deepEqual(extract(roundTrip), extract(archive));
    }
    await restored.close();
}

async function reviewWorkflow(browser, origin, directory, failures, video) {
    const context = await browser.newContext(phone);
    const page = await openOffline(browser, origin, video, failures, {context});
    const control = id => page.locator('#rrid-' + id);
    const key = key => page.keyboard.press(key);
    const seek = async seconds => {
        await control('ifvideo_position').fill(String(seconds));
        await page.waitForFunction(() => !document.querySelector('video').seeking);
    };
    const exportReview = async name => {
        const pathName = path.join(directory, name + '.zip');
        const download = page.waitForEvent('download');
        await control('export-all').click();
        await (await download).saveAs(pathName);
        return [pathName, JSON.parse(execFileSync('unzip', ['-p', pathName, 'review.json'], {encoding: 'utf8'}))];
    };

    await seek(8);
    await control('jog').focus();
    await key('ArrowLeft');
    assert.ok(Math.abs(await control('video').evaluate(v => v.currentTime) - 7.8) < .01);
    await key('ArrowRight');
    await key('p');
    await page.waitForFunction(() => !document.querySelector('video').paused);
    await page.waitForFunction(() => document.querySelector('video').paused);
    assert.ok(Math.abs(await control('video').evaluate(v => v.currentTime) - 8) < .01);
    await seek(12);
    await key('o');
    await seek(6);
    await key('i');
    for (const [id, hint] of [['cut', 'X'], ['keep', 'F'], ['shorten', 'S']]) {
        assert.equal(await control(id).locator('kbd').innerText(), hint);
        assert.ok(await control(id).locator('kbd').isVisible());
    }
    await key('x');
    await control('undo').tap();
    await key('f');
    await control('undo').tap();
    await key('s');
    assert.match(await control('notes').innerText(), /Shorten/);
    await key('n');
    const kind = name => control('kind').getByRole('button', {name, exact: true});
    const selectedKind = () => control('kind').locator('[aria-pressed=true]').innerText();
    assert.equal(await selectedKind(), 'Note');
    await kind('Fix').tap();
    assert.equal(await selectedKind(), 'Fix');
    await control('text').fill('Crop out the sign <b>here</b>');
    await kind('Crop out').tap();
    await control('clear').tap();
    assert.equal(await selectedKind(), 'Fix');
    await kind('Crop out').tap();
    const rect = await control('picture').boundingBox();
    await page.touchscreen.tap(rect.x + rect.width * .8, rect.y + rect.height * .75);
    await page.touchscreen.tap(rect.x + rect.width * .2, rect.y + rect.height * .25);
    await control('write').waitFor();
    assert.equal(await control('text').inputValue(), 'Crop out the sign <b>here</b>');
    assert.equal(await selectedKind(), 'Crop out');
    await kind('Question').click();
    assert.equal(await selectedKind(), 'Question');
    await control('pick-area').tap();
    await control('clear').tap();
    assert.equal(await selectedKind(), 'Question');
    await kind('Crop out').tap();
    assert.equal(await selectedKind(), 'Crop out');
    assert.ok(await control('text').evaluate(el => el === document.activeElement));
    await control('text').press('Enter');
    assert.equal(await control('notes').locator('b').count(), 0);
    await key('n');
    assert.equal(await selectedKind(), 'Note');
    await control('dismiss').tap();
    await control('shortcuts').tap();
    for (const [width, height] of [[1280, 800], [320, 568], [390, 844]]) {
        await page.setViewportSize({width, height});
        const separated = await control('key-list').evaluate(list => [...list.children].every(button => {
            const range = document.createRange();
            range.selectNodeContents(button.firstChild);
            const label = range.getBoundingClientRect();
            const key = button.querySelector('kbd').getBoundingClientRect();
            const row = button.getBoundingClientRect();
            return (key.left > label.right || key.top > label.bottom) && key.bottom <= row.bottom && key.right <= row.right;
        }));
        assert.ok(separated, 'Shortcut labels and keys overlap at ' + width);
        assert.ok((await control('done').boundingBox()).y < height);
    }
    await control('key-list').getByText('Cut', {exact: false}).first().tap();
    await key('f');
    assert.match(await control('key-message').innerText(), /Already/);
    await key('z');
    await control('done').tap();
    assert.equal(await control('cut').locator('kbd').textContent(), 'Z');
    await seek(16);
    await key('i');
    await seek(18);
    await key('o');
    await key('z');
    const [bundle, data] = await exportReview('notes');
    assert.deepEqual(data.items.map(x => x.kind), ['SHORTEN', 'CROP_OUT', 'CUT']);
    assert.equal(data.items[0].startSeconds, 6);
    assert.equal(data.items[0].endSeconds, 12);
    const area = data.items[1].areaPercent;
    assert.ok(Math.abs(area.x1 - 20) < 1 && Math.abs(area.x2 - 80) < 1);
    assert.ok(Math.abs(area.y1 - 25) < 1 && Math.abs(area.y2 - 75) < 1);
    assert.deepEqual(Object.keys(data).sort(), ['items', 'version', 'video']);
    assert.equal(execFileSync('unzip', ['-Z1', bundle], {encoding: 'utf8'}).trim(), 'review.json');
    await page.getByText('I saved the ZIP').click();
    await control('change').tap();
    await control('accept').tap();
    const proxy = makeVideo(directory, 'proxy.mp4', 'blue', 250, '640x360');
    await control('iflocal_video').setInputFiles(proxy);
    await page.waitForFunction(() => document.querySelector('video').videoWidth === 640);
    await control('iflocal_bundle').setInputFiles(bundle);
    await control('skip').click();
    await page.getByText(/Import cancelled/).waitFor();
    assert.equal(await control('notes').locator('li').count(), 0);
    await control('iflocal_bundle').setInputFiles(bundle);
    await control('load-anyway').click();
    await control('notes').getByText(/Crop out ·/).click();
    assert.equal(await control('video').evaluate(v => v.currentTime), 6);
    assert.ok(await control('box').isVisible());
    for (const width of [320, 390, 768, 1280]) {
        await page.setViewportSize({width, height: 844});
        await page.waitForFunction(() => Math.abs(document.querySelector('#rrid-picture').clientWidth -
            document.querySelector('video').clientWidth) <= 1);
        const box = await control('box').boundingBox();
        const bounds = await control('picture').boundingBox();
        assert.ok(Math.abs(box.width / bounds.width - .6) < .015);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Review overflow at ' + width);
    }
    await control('clear').click();
    await key('a');
    const bounds = await control('picture').boundingBox();
    await page.mouse.move(bounds.x + 10, bounds.y + 20);
    await page.mouse.down();
    await page.mouse.move(bounds.x + 110, bounds.y + 80);
    await page.mouse.up();
    await record(page, 'comment', 6, 1);
    const [mixed, mixedData] = await exportReview('mixed');
    assert.equal(mixedData.items[3].kind, 'VOICE');
    assert.ok(mixedData.items[3].areaPercent.x1 < 5);
    await page.getByText('I saved the ZIP').click();
    await page.context().setOffline(false);
    const otherTab = await page.context().newPage();
    await otherTab.goto(origin + '/video-commentary/');
    assert.equal(await otherTab.locator('#rrid-cut kbd').textContent(), 'Z');
    await otherTab.close();
    await context.close();

    const restored = await openOffline(browser, origin, proxy, failures);
    await restored.locator('#rrid-iflocal_bundle').setInputFiles(mixed);
    await restored.locator('.rr-marker').click();
    assert.ok(await restored.locator('#rrid-box').isVisible());
    await restored.locator('#rrid-clear').click();
    await restored.locator('.rr-take .rr-at').click();
    assert.ok(await restored.locator('#rrid-box').isVisible());
    assert.equal(await restored.locator('#rrid-notes li').count(), 3);
    await restored.close();
}

async function exercise(browser, origin, directory, failures) {
    const video = makeVideo(directory, 'Scene 1.mp4', 'blue');
    const other = makeVideo(directory, 'Scene 2.mp4', 'red');
    // A fast-start MP4 can advertise the full duration even when the download stopped midway.
    const partial = path.join(directory, 'Partial.mp4');
    const bytes = fs.readFileSync(makeVideo(directory, 'Indexed.mp4', 'blue', 5));
    const media = bytes.indexOf('mdat') + 4;
    fs.writeFileSync(partial, bytes.subarray(0, Math.floor((media + bytes.length) / 2)));
    const incompletePage = await openOffline(browser, origin, partial, failures);
    await incompletePage.locator('#rrid-ifvideo_position').fill('27');
    await incompletePage.waitForFunction(() => document.querySelector('video').ended);
    await incompletePage.locator('#rrid-play').tap();
    assert.equal(await incompletePage.locator('video').evaluate(v => v.currentTime), 27);
    assert.match(await incompletePage.locator('#rrid-playback-warning').innerText(), /incomplete/);
    await incompletePage.locator('#rrid-ifvideo_position').fill('2');
    await incompletePage.locator('#rrid-play').tap();
    await incompletePage.waitForFunction(() => document.querySelector('video').currentTime > 2.2);
    assert.equal(await incompletePage.locator('#rrid-playback-warning').isHidden(), true);
    await incompletePage.close();

    const first = await openOffline(browser, origin, video, failures);
    await first.locator('#rrid-ifvideo_position').fill('30');
    await first.waitForFunction(() => document.querySelector('video').ended);
    await first.locator('#rrid-play').tap();
    await first.waitForFunction(() => document.querySelector('video').currentTime < 2);
    await first.locator('#rrid-play').tap();
    await record(first, 'record', 3, 1);
    await record(first, 'comment', 12, 2);
    await checkTakes(first);
    const dates = page => page.locator('.rr-take time').evaluateAll(rows => rows.map(row => row.dateTime));
    const started = await dates(first);
    assert.ok(started[0] > started[1]);
    const warns = page => page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', {cancelable: true})));
    assert.equal(await warns(first), true);
    const warning = first.waitForEvent('dialog');
    const reload = first.reload().catch(() => {});
    const dialog = await warning;
    assert.equal(dialog.type(), 'beforeunload');
    await dialog.dismiss();
    await reload;
    await first.locator('#rrid-change').click();
    await first.keyboard.press('c');
    await first.keyboard.press('Escape');
    assert.equal(await first.locator('.rr-take').count(), 2);
    assert.equal(await first.locator('#rrid-comment').isEnabled(), true);

    let downloads = 0;
    first.on('download', () => downloads++);
    const downloaded = first.waitForEvent('download');
    await first.locator('#rrid-export-all').click();
    const download = await downloaded;
    assert.match(download.suggestedFilename(), /\.zip$/i);
    const bundle = path.join(directory, 'review.zip');
    await download.saveAs(bundle);
    const names = execFileSync('unzip', ['-Z1', bundle], {encoding: 'utf8'}).trim().split('\n');
    assert.equal(names.length, 4, 'The ZIP should contain just the two WAV and JSON pairs');
    assert.equal(names.filter(name => name.endsWith('.wav')).length, 2);
    execFileSync('unzip', ['-tq', bundle]);
    const timelines = names.filter(name => name.endsWith('.json'))
        .map(name => JSON.parse(execFileSync('unzip', ['-p', bundle, name], {encoding: 'utf8'})));
    assert.deepEqual(timelines.map(take => take.kind).sort(), ['COMMENT', 'NARRATION']);
    assert.equal(new Set(timelines.map(take => take.recordingId)).size, 2);
    for (const take of timelines) {
        assert.ok(started.includes(take.createdAt));
        assert.equal(new Date(take.createdAt).toISOString(), take.createdAt);
        assert.equal(take.videoName, 'Scene 1.mp4');
        assert.equal(take.videoDurationSeconds, 30);
        assert.ok(names.includes(take.wavName));
        assert.ok([1, 2].includes(take.channels));
        const audio = execFileSync('unzip', ['-p', bundle, take.wavName]);
        assert.equal(audio.readUInt16LE(22), take.channels);
        assert.equal(audio.readUInt32LE(64), take.frames * 3 * take.channels);
        assert.equal(take.bitsPerSample, 24);
        assert.equal(take.anchors[0].audioFrame, 0);
        if (take.kind === 'COMMENT') {
            assert.ok(take.anchors.every(anchor => !anchor.playing && anchor.videoSeconds === 12));
        } else {
            assert.ok(take.anchors.some(anchor => anchor.playing));
        }
    }
    assert.equal(downloads, 1);
    assert.equal(await warns(first), true);
    await first.getByText('I saved the ZIP').click();
    assert.equal(await warns(first), false);
    assert.deepEqual(await first.evaluate(() => Object.keys(localStorage)), ['video-commentary.theme']);
    const singleDownload = first.waitForEvent('download');
    await first.locator('.rr-take .rr-export').first().click();
    const single = path.join(directory, 'one-take.zip');
    await (await singleDownload).saveAs(single);
    assert.equal(execFileSync('unzip', ['-Z1', single], {encoding: 'utf8'}).trim().split('\n').length, 2);
    await first.close();

    const review = await openOffline(browser, origin, video, failures);
    const input = review.locator('#rrid-iflocal_bundle');
    await input.setInputFiles(bundle);
    await review.waitForFunction(() => document.querySelectorAll('.rr-take').length === 2);
    await checkTakes(review);
    // The same take in a separately named one-take ZIP must not appear twice.
    await input.setInputFiles(single);
    await review.locator('#rrid-bundle-status').filter({hasText: /duplicate|already/i}).waitFor();
    assert.equal(await review.locator('.rr-take').count(), 2);

    await input.setInputFiles({name: 'corrupt.zip', mimeType: 'application/zip', buffer: Buffer.alloc(100)});
    await review.locator('#rrid-bundle-status').filter({hasText: /incomplete or corrupt/i}).waitFor();
    await checkTakes(review);
    assert.deepEqual(await dates(review), started);
    assert.equal(await warns(review), false);
    await review.locator('.rr-delete').first().click();
    await review.locator('#rrid-cancel').click();
    assert.equal(await review.locator('.rr-take').count(), 2);
    await review.locator('.rr-listen').first().click();
    await review.locator('.rr-delete').first().click();
    assert.equal(await review.evaluate(() => document.activeElement.id), 'rrid-accept');
    await review.keyboard.press('Enter');
    assert.equal(await review.evaluate(() => document.activeElement.className), 'rr-delete');
    assert.equal(await review.locator('audio').count(), 0);
    assert.equal(await review.locator('.rr-marker').count(), 1);
    assert.equal(await warns(review), true);
    const edited = review.waitForEvent('download');
    await review.locator('#rrid-export-all').click();
    const remaining = path.join(directory, 'edited.zip');
    await (await edited).saveAs(remaining);
    assert.equal(execFileSync('unzip', ['-Z1', remaining], {encoding: 'utf8'}).trim().split('\n').length, 2);
    await review.locator('.rr-delete').click();
    await review.locator('#rrid-accept').click();
    assert.equal(await review.locator('#rrid-export-all').isDisabled(), true);
    assert.equal(await warns(review), false);
    await input.setInputFiles(bundle);
    await review.waitForFunction(() => document.querySelectorAll('.rr-take').length === 2);
    await record(review, 'comment', 12, 3);
    assert.equal(await review.locator('.rr-marker').count(), 2);
    assert.ok((await dates(review))[0] > started[0]);
    await review.locator('#rrid-change').click();
    assert.equal(await review.evaluate(() => document.activeElement.id), 'rrid-cancel');
    await review.locator('#rrid-accept').click();
    assert.equal(await review.locator('#rrid-open').isVisible(), true);
    assert.equal(await warns(review), false);
    await review.close();

    const wrongVideo = await openOffline(browser, origin, other, failures);
    await record(wrongVideo, 'comment', 7, 1);
    await wrongVideo.locator('#rrid-iflocal_bundle').setInputFiles(bundle);
    const comparison = wrongVideo.locator('#rrid-comparison');
    await comparison.waitFor();
    assert.match(await comparison.innerText(), /Scene 1.mp4/);
    assert.match(await comparison.innerText(), /Scene 2.mp4/);
    assert.equal(await comparison.locator('table').count(), 1);
    await wrongVideo.keyboard.press('Escape');
    await wrongVideo.getByText('No recordings imported.').waitFor();
    assert.equal(await wrongVideo.locator('.rr-take').count(), 1);
    await wrongVideo.getByRole('button', {name: 'Recording at 0:07'}).tap();
    assert.equal(await wrongVideo.locator('video').evaluate(v => v.currentTime), 7);
    await wrongVideo.locator('#rrid-iflocal_bundle').setInputFiles(bundle);
    await wrongVideo.locator('#rrid-load-anyway').click();
    await wrongVideo.waitForFunction(() => document.querySelectorAll('.rr-take').length === 3);
    assert.equal(await wrongVideo.locator('.rr-audio-warning').count(), 0);
    const updatedDownload = wrongVideo.waitForEvent('download');
    await wrongVideo.locator('#rrid-export-all').click();
    const updated = path.join(directory, 'updated.zip');
    await (await updatedDownload).saveAs(updated);
    const updatedNames = execFileSync('unzip', ['-Z1', updated], {encoding: 'utf8'}).trim().split('\n');
    for (const name of updatedNames.filter(n => n.endsWith('.json'))) {
        const data = JSON.parse(execFileSync('unzip', ['-p', updated, name]));
        assert.equal(data.videoName, 'Scene 2.mp4');
        assert.equal(data.videoBytes, fs.statSync(other).size);
        assert.equal(data.videoDurationSeconds, 30);
        const original = timelines.find(t => t.recordingId === data.recordingId);
        if (original) {
            assert.deepEqual(data.anchors, original.anchors);
        }
    }
    await wrongVideo.close();
    await channelWorkflow(browser, origin, directory, failures, video);
    await reviewWorkflow(browser, origin, directory, failures, video);

    const shorter = await openOffline(browser, origin, other, failures);
    const {createZip} = await import('../docs/assets/commentary-zip.js');
    const entries = names.map(name => {
        const content = execFileSync('unzip', ['-p', bundle, name], {maxBuffer: 4 * 1024 * 1024});
        if (name.endsWith('.wav')) {
            return {name, blob: new Blob([content])};
        }
        const data = JSON.parse(content);
        data.videoDurationSeconds = 45;
        data.anchors.at(-1).videoSeconds = 40;
        return {name, blob: new Blob([JSON.stringify(data)])};
    });
    const longer = await createZip(entries);
    await shorter.locator('#rrid-iflocal_bundle').setInputFiles({
        name: 'longer.zip', mimeType: 'application/zip', buffer: Buffer.from(await longer.arrayBuffer())
    });
    await shorter.getByText('Recording outside this video').waitFor();
    assert.equal(await shorter.locator('#rrid-load-anyway').isVisible(), false);
    await shorter.locator('#rrid-skip').click();
    assert.equal(await shorter.locator('.rr-take').count(), 0);
    await shorter.close();

    const muted = await openOffline(browser, origin, video, failures);
    await muted.evaluate(() => {
        const devices = navigator.mediaDevices;
        const getMedia = devices.getUserMedia.bind(devices);
        devices.getUserMedia = async options => {
            const stream = await getMedia(options);
            stream.getAudioTracks()[0].enabled = false;
            return stream;
        };
    });
    await muted.locator('#rrid-comment').tap();
    await muted.getByText(/Little or no mic signal/).waitFor({timeout: 9000});
    await muted.locator('#rrid-stop').tap();
    await muted.locator('.rr-audio-warning').filter({hasText: /Silent/}).waitFor();
    assert.match(await muted.locator('#rrid-status').innerText(), /Check your microphone/);
    await muted.close();

    // Use tiny, valid WAVs to exercise both download paths without allocating gigabytes.
    const many = await openOffline(browser, origin, video, failures);
    const {makeTake} = await import('../docs/assets/commentary-media.js');
    const {recordingParts} = await import('../docs/assets/commentary-zip.js');
    const addBatch = async count => {
        const takes = Array.from({length: count}, () => makeTake({
            video: {name: 'Scene 1.mp4', size: fs.statSync(video).size, duration: 30},
            videoId: timelines[0].videoId, recordingId: crypto.randomUUID(), kind: 'COMMENT',
            anchors: [{audioFrame: 0, videoSeconds: 1, playing: false, playbackRate: 1}],
            sampleRate: 48000, pcm: new Blob([new Uint8Array(3)])
        }));
        const zip = await createZip(recordingParts(takes)[0]);
        await many.locator('#rrid-iflocal_bundle').setInputFiles({
            name: 'batch.zip', mimeType: 'application/zip', buffer: Buffer.from(await zip.arrayBuffer())
        });
        await many.getByText('Imported ' + count + ' recordings.', {exact: true}).waitFor({timeout: 20000});
    };
    await addBatch(1001);
    const completeDownload = many.waitForEvent('download', {timeout: 15000});
    await many.locator('#rrid-export-all').click();
    const complete = path.join(directory, 'complete.zip');
    await (await completeDownload).saveAs(complete);
    assert.equal(execFileSync('unzip', ['-Z1', complete], {encoding: 'utf8'}).trim().split('\n').length, 2002);
    await many.close();

    const split = await openOffline(browser, origin, video, failures, {smallParts: true});
    await split.locator('#rrid-iflocal_bundle').setInputFiles(bundle);
    await split.getByText('Imported 2 recordings.', {exact: true}).waitFor();
    await split.locator('#rrid-export-all').click();
    const confirmParts = split.getByText('I saved all 2 ZIPs');
    await confirmParts.waitFor({timeout: 20000});
    for (const part of [1, 2]) {
        assert.equal(await confirmParts.isDisabled(), true);
        const pending = split.waitForEvent('download');
        await split.getByRole('link', {name: 'Part ' + part + ' of 2'}).click();
        const filename = path.join(directory, 'part-' + part + '.zip');
        await (await pending).saveAs(filename);
        assert.equal(execFileSync('unzip', ['-Z1', filename], {encoding: 'utf8'}).trim().split('\n').length,
            2);
    }
    assert.equal(await confirmParts.isEnabled(), true);
    await split.close();
    assert.deepEqual(failures, []);
}

(async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'local-commentary-'));
    let browser;
    let server;
    try {
        const html = fs.readFileSync('docs/index.html');
        const failures = [];
        const assets = new Map();
        const types = {'.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml'};
        for (const name of fs.readdirSync('docs/assets')) {
            assets.set('/video-commentary/assets/' + name, 'docs/assets/' + name);
        }
        server = http.createServer((request, response) => {
            if (request.method !== 'GET') {
                failures.push(request.method + ' ' + request.url);
                return response.writeHead(405).end();
            }
            if (request.url === '/video-commentary/') {
                // The rendered page supplies its resource policy in a meta element.
                response.writeHead(200, {'Content-Type': 'text/html;charset=utf-8',
                    'Content-Security-Policy': "frame-ancestors 'none'"});
                return response.end(html);
            }
            if (assets.has(request.url)) {
                response.writeHead(200, {'Content-Type': types[path.extname(request.url)]});
                return response.end(fs.readFileSync(assets.get(request.url)));
            }
            if (request.url !== '/favicon.ico') {
                failures.push(request.url);
            }
            response.writeHead(404).end();
        });
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        // Chrome's default fake microphone can produce only brief clicks during a short take.
        const tone = path.join(directory, 'signal.wav');
        execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=5', '-ar', '48000', tone]);
        browser = await chromium.launch({executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
            args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
                '--use-file-for-fake-audio-capture=' + tone]});
        await exercise(browser, 'http://127.0.0.1:' + server.address().port, directory, failures);
        console.log('Offline mono and stereo recording, levels, review, playback and ZIP checks passed.');
    } finally {
        await browser?.close();
        server?.close();
        fs.rmSync(directory, {recursive: true});
    }
})();
