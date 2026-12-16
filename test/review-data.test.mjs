import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pictureBounds, readReview, rectangle} from '../docs/assets/review-data.js';

const item = {
    id: crypto.randomUUID(), createdAt: new Date().toISOString(), kind: 'CROP_OUT', text: 'Remove the sign',
    startSeconds: 4, endSeconds: 9, frameSeconds: 6, areaPercent: {x1: 10, y1: 20, x2: 80, y2: 95}
};
const video = {name: 'test.mp4', bytes: 800, width: 640, height: 360, durationSeconds: 30};
const review = {version: 1, video, items: [item]};

test('picture coordinates ignore letterboxing and pillarboxing in either orientation', () => {
    assert.deepEqual(pictureBounds(800, 600, 1920, 1080), {left: 0, top: 75, width: 800, height: 450});
    assert.deepEqual(pictureBounds(800, 600, 480, 640), {left: 175, top: 0, width: 450, height: 600});
    assert.deepEqual(rectangle({x: 80, y: 20}, {x: 10, y: 95}), item.areaPercent);
});

test('only validated fields are retained and invalid rectangles or times fail the entire review', () => {
    assert.deepEqual(readReview({...review, items: [{...item, extra: 'ignore'}]}, 30), [item]);
    for (const patch of [
        {startSeconds: -1}, {frameSeconds: 31}, {endSeconds: 4}, {createdAt: 0},
        {kind: 'CUT', endSeconds: null}, {kind: 'VOICE'}, {areaPercent: null},
        {areaPercent: {...item.areaPercent, x1: '1'}}, {areaPercent: {...item.areaPercent, y1: 100}},
        {areaPercent: {...item.areaPercent, x2: 101}}, {areaPercent: {...item.areaPercent, y1: -1}}
    ]) {
        assert.throws(() => readReview({...review, items: [item, {...item, id: crypto.randomUUID(), ...patch}]}, 30));
    }
    assert.throws(() => readReview({...review, items: [item, item]}, 30));
    assert.throws(() => readReview(review, 31));
    assert.throws(() => readReview({...review, version: 3}, 30));
});
