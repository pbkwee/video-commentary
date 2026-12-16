import {pictureBounds, rectangle} from './review-data.js';

// Clip input and graphics to the rendered picture, including when the player adds black bars.
export function frameArea(video, changed) {
    const surface = document.getElementById('rrid-picture');
    const box = document.getElementById('rrid-box');
    let corner;
    let drag;
    let selection;

    // Touch browsers can target the video with a synthetic click after the overlay closes.
    // Consume that click, or expire the guard when a new gesture starts.
    function consumeClick(event) {
        event.stopPropagation();
        event.preventDefault();
    }
    const frame = video.parentElement;
    frame.addEventListener('pointerdown', () => frame.removeEventListener('click', consumeClick, true), true);

    function fit() {
        if (!video.videoWidth || !video.videoHeight) {
            return;
        }
        const bounds = pictureBounds(video.clientWidth, video.clientHeight, video.videoWidth, video.videoHeight);
        for (const [key, value] of Object.entries(bounds)) {
            surface.style[key] = value + 'px';
        }
    }
    new ResizeObserver(fit).observe(video);
    video.addEventListener('resize', fit);
    video.addEventListener('loadedmetadata', fit);

    function paint(area) {
        box.hidden = !area;
        if (area) {
            box.style.left = area.x1 + '%';
            box.style.top = area.y1 + '%';
            box.style.width = (area.x2 - area.x1) + '%';
            box.style.height = (area.y2 - area.y1) + '%';
        }
    }

    function show(area, drawing = false) {
        drag = corner = null;
        selection = area;
        surface.classList.toggle('drawing', drawing);
        paint(area);
    }

    function point(event) {
        const bounds = surface.getBoundingClientRect();
        const percent = fraction => Math.round(Math.max(0, Math.min(1, fraction)) * 1000) / 10;
        return {x: percent((event.clientX - bounds.left) / bounds.width),
            y: percent((event.clientY - bounds.top) / bounds.height)};
    }

    surface.onpointerdown = event => {
        if (!event.isPrimary || event.button !== 0) {
            return;
        }
        surface.setPointerCapture(event.pointerId);
        drag = corner || point(event);
    };
    surface.onpointermove = event => {
        if (drag && event.isPrimary) {
            paint(rectangle(drag, point(event)));
        }
    };
    surface.onpointercancel = () => {
        drag = null;
        paint(selection);
    };
    surface.onpointerup = event => {
        if (!drag || !event.isPrimary) {
            return;
        }
        const area = rectangle(drag, point(event));
        if (area.x2 - area.x1 < 1 || area.y2 - area.y1 < 1) {
            corner = drag;
            drag = null;
            paint(rectangle(corner, corner));
            changed('Tap the opposite corner to finish the box.');
        } else {
            frame.addEventListener('click', consumeClick, {capture: true, once: true});
            show(area);
            changed('Area marked. Add a note or voice comment. Tap Area to redraw.');
        }
    };
    return {show, get area() { return selection; }, get drawing() { return surface.classList.contains('drawing'); }};
}
