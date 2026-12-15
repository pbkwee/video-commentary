const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {chromium} = require('playwright');

function makeVideo(directory, name, color, gop = 250) {
    const filename = path.join(directory, name);
    execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':size=320x180:rate=5:duration=30',
        '-codec:v', 'libx264', '-g', String(gop), '-movflags', '+faststart', filename]);
    return filename;
}

async function openOffline(browser, origin, filename, failures) {
    const page = await browser.newPage({viewport: {width: 390, height: 844}, hasTouch: true});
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
        await page.locator('#rrid-play').tap();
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
        assert.ok(names.includes(take.wavName));
        assert.equal(take.channels, 1);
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
    await review.locator('#rrid-accept').click();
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
    await review.locator('#rrid-accept').click();
    assert.equal(await review.locator('#rrid-open').isVisible(), true);
    assert.equal(await warns(review), false);
    await review.close();

    const wrongVideo = await openOffline(browser, origin, other, failures);
    await record(wrongVideo, 'comment', 7, 1);
    await wrongVideo.locator('#rrid-iflocal_bundle').setInputFiles(bundle);
    await wrongVideo.locator('#rrid-bundle-status').filter({hasText: /differs|match|another/i}).waitFor();
    assert.equal(await wrongVideo.locator('.rr-take').count(), 1);
    await wrongVideo.getByRole('button', {name: 'Recording at 0:07'}).tap();
    assert.equal(await wrongVideo.locator('video').evaluate(v => v.currentTime), 7);
    await wrongVideo.close();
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
        browser = await chromium.launch({executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
            args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']});
        await exercise(browser, 'http://127.0.0.1:' + server.address().port, directory, failures);
        console.log('Offline recording, preview, timeline, ZIP export and import, duplicate and invalid bundles passed.');
    } finally {
        await browser?.close();
        server?.close();
        fs.rmSync(directory, {recursive: true});
    }
})();
