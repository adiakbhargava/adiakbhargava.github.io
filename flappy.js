/* flappy.js — Flappy Donkey
 *
 * Self-contained Flappy Bird clone. Mounts a fixed 450x450 canvas into a
 * container element and owns everything inside it. Shares no state with the
 * rest of the page beyond window.FlappyDonkey.
 *
 * Usage: FlappyDonkey.mount(document.getElementById('game-area'))
 */
(function () {
    'use strict';

    // ---- tuning -------------------------------------------------------------
    const W = 450, H = 450;
    const STEP = 1000 / 60;          // fixed physics timestep

    const GROUND_H = 40;
    const GROUND_Y = H - GROUND_H;

    const GRAVITY   = 0.45;          // px per frame^2
    const FLAP_V    = -7.6;          // px per frame; sets velocity, not additive
    const MAX_FALL  = 11;
    const BIRD_X    = 95;            // fixed; the world moves, the donkey doesn't
    const BIRD_W    = 54;            // height follows the art's aspect ratio
    const TILT_UP   = -22 * Math.PI / 180;
    const TILT_DOWN =  90 * Math.PI / 180;
    const HIT_INSET_X = 0.12;        // collision forgiveness, fraction of sprite
    const HIT_INSET_Y = 0.14;

    const PIPE_W       = 72;
    const PIPE_SPACING = 200;        // horizontal distance between pairs
    const SCROLL       = 2.6;        // px per frame -> ~1.3s between pipes
    const PIPE_INSET   = 4;          // collision forgiveness on pipe sides
    const CAP_SRC_FRAC = 0.13;       // top slice of the pipe art that is the cap
    const FIRST_PIPE_X = W - 40;     // peeks into the ready frame, ~2s of runway

    const GAP_START     = 150;
    const GAP_STEP      = 14;        // narrower every GAP_EVERY points
    const GAP_EVERY     = 5;
    const GAP_MARGIN    = 40;        // gap never hugs the ceiling or the ground
    const GAP_MIN_PAD   = 26;        // floor is bird height + this
    const MAX_GAP_DELTA = 110;       // keeps consecutive gaps reachable

    const BG_PARALLAX = 0.35;
    const BG_VEIL     = 0.18;        // pushes the scenery back so pipes read
    const DEATH_LOCK  = 600;         // ms before a restart press is accepted
    const BEST_KEY    = 'flappyDonkeyBest';

    // ---- state --------------------------------------------------------------
    const READY = 0, PLAYING = 1, DEAD = 2;

    // Coarse pointer == phone/tablet; only changes the prompt wording.
    const TOUCH = (window.matchMedia && window.matchMedia('(hover: none)').matches) ||
                  (navigator.maxTouchPoints || 0) > 0;

    let canvas, ctx, raf = null, mounted = false;
    let state = READY, score = 0, best = 0;
    let acc = 0, lastNow = 0, deathAt = 0, bobT = 0, bgScroll = 0;

    const bird = { y: 0, v: 0, angle: 0 };
    const pipes = [];
    const assets = { bird: null, pipe: null, bg: null };

    // ---- asset preparation --------------------------------------------------

    function loadImage(src) {
        return new Promise(function (resolve, reject) {
            const img = new Image();
            img.onload = function () { resolve(img); };
            img.onerror = function () { reject(new Error('failed to load ' + src)); };
            img.src = src;
        });
    }

    /* Downscale in halving steps before the final resize. A single 15x
     * drawImage aliases badly; halving keeps the hand-drawn lines clean. */
    function resample(src, sx, sy, sw, sh, tw, th) {
        let cur = document.createElement('canvas');
        cur.width = sw;
        cur.height = sh;
        cur.getContext('2d').drawImage(src, sx, sy, sw, sh, 0, 0, sw, sh);

        while (cur.width > tw * 2 && cur.height > th * 2) {
            const n = document.createElement('canvas');
            n.width = Math.max(tw, cur.width >> 1);
            n.height = Math.max(th, cur.height >> 1);
            const g = n.getContext('2d');
            g.imageSmoothingEnabled = true;
            g.imageSmoothingQuality = 'high';
            g.drawImage(cur, 0, 0, n.width, n.height);
            cur = n;
        }

        const out = document.createElement('canvas');
        out.width = tw;
        out.height = th;
        const g = out.getContext('2d');
        g.imageSmoothingEnabled = true;
        g.imageSmoothingQuality = 'high';
        g.drawImage(cur, 0, 0, tw, th);
        return out;
    }

    /* The source art is opaque white-backed PNG. Flood fill near-white inward
     * from the borders so only the surrounding white is cleared -- the white
     * highlight streaks inside the bird and pipe are not connected to an edge,
     * so they survive. Then trim to the content box and downscale. */
    function prepareSprite(img, targetW) {
        const LOOSE = 190;   // anything this bright can be background
        const SOLID = 232;   // this bright and it is fully background
        const sw = img.naturalWidth, sh = img.naturalHeight;

        const c = document.createElement('canvas');
        c.width = sw;
        c.height = sh;
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0);

        const id = g.getImageData(0, 0, sw, sh);
        const d = id.data;
        const n = sw * sh;
        const out = new Uint8Array(n);
        const queue = new Int32Array(n);
        let qh = 0, qt = 0;

        function push(i) {
            if (out[i]) return;
            const p = i * 4;
            if (Math.min(d[p], d[p + 1], d[p + 2]) < LOOSE) return;
            out[i] = 1;
            queue[qt++] = i;
        }

        for (let x = 0; x < sw; x++) { push(x); push((sh - 1) * sw + x); }
        for (let y = 0; y < sh; y++) { push(y * sw); push(y * sw + sw - 1); }

        while (qh < qt) {
            const i = queue[qh++];
            const x = i % sw, y = (i / sw) | 0;
            if (x > 0)      push(i - 1);
            if (x < sw - 1) push(i + 1);
            if (y > 0)      push(i - sw);
            if (y < sh - 1) push(i + sw);
        }

        // Ramp the alpha so anti-aliased edge pixels fade instead of haloing,
        // and record the content bounding box in the same pass.
        let minX = sw, minY = sh, maxX = -1, maxY = -1;
        for (let i = 0; i < n; i++) {
            const p = i * 4;
            if (out[i]) {
                const m = Math.min(d[p], d[p + 1], d[p + 2]);
                d[p + 3] = m >= SOLID ? 0 : Math.round(255 * (SOLID - m) / (SOLID - LOOSE));
            }
            if (d[p + 3] > 8) {
                const x = i % sw, y = (i / sw) | 0;
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
            }
        }
        g.putImageData(id, 0, 0);

        if (maxX < 0) { minX = 0; minY = 0; maxX = sw - 1; maxY = sh - 1; }
        const tw = maxX - minX + 1, th = maxY - minY + 1;
        const targetH = Math.max(1, Math.round(targetW * th / tw));
        return resample(c, minX, minY, tw, th, targetW, targetH);
    }

    // ---- drawing ------------------------------------------------------------

    /* Mirror-tile: the background's left and right edges do not match, so every
     * other copy is flipped. Adjacent edges are then identical and the seam is
     * invisible. */
    function drawBackground() {
        const bg = assets.bg;
        const bw = bg.width;
        const period = bw * 2;
        const s = ((bgScroll % period) + period) % period;

        for (let k = 0; k * bw - s < W; k++) {
            const x = k * bw - s;
            if (x + bw <= 0) continue;
            if (k % 2 === 1) {
                ctx.save();
                ctx.translate(x + bw, 0);
                ctx.scale(-1, 1);
                ctx.drawImage(bg, 0, 0);
                ctx.restore();
            } else {
                ctx.drawImage(bg, x, 0);
            }
        }

        ctx.fillStyle = 'rgba(255,255,255,' + BG_VEIL + ')';
        ctx.fillRect(0, 0, W, H);
    }

    /* Draws one pipe downward from the current origin: cap at natural size,
     * shaft stretched to fill the rest. One asset serves both orientations. */
    function pipeBody(len) {
        if (len <= 0) return;
        const sp = assets.pipe;
        const capH = Math.max(1, Math.round(sp.height * CAP_SRC_FRAC));
        const c = Math.min(capH, len);
        ctx.drawImage(sp, 0, 0, sp.width, capH, 0, 0, PIPE_W, c);
        if (len > c) {
            ctx.drawImage(sp, 0, capH, sp.width, sp.height - capH, 0, c, PIPE_W, len - c);
        }
    }

    function drawPipePair(p) {
        ctx.save();
        ctx.translate(p.x, p.gapY + p.gapH);
        pipeBody(GROUND_Y - (p.gapY + p.gapH));
        ctx.restore();

        ctx.save();
        ctx.translate(p.x, p.gapY);
        ctx.scale(1, -1);
        pipeBody(p.gapY);
        ctx.restore();
    }

    function drawBird(yOffset) {
        const sp = assets.bird;
        ctx.save();
        ctx.translate(BIRD_X + sp.width / 2, bird.y + yOffset + sp.height / 2);
        ctx.rotate(bird.angle);
        ctx.drawImage(sp, -sp.width / 2, -sp.height / 2);
        ctx.restore();
    }

    function drawGround() {
        ctx.fillStyle = '#8B5A2B';
        ctx.fillRect(0, GROUND_Y, W, GROUND_H);
        ctx.fillStyle = '#6B4423';
        ctx.fillRect(0, GROUND_Y, W, 4);
    }

    function text(str, x, y, size, align) {
        ctx.font = 'bold ' + size + 'px "Trebuchet MS", Verdana, sans-serif';
        ctx.textAlign = align || 'center';
        ctx.textBaseline = 'middle';
        ctx.lineJoin = 'round';
        ctx.lineWidth = Math.max(3, size / 7);
        ctx.strokeStyle = 'rgba(0,0,0,0.85)';
        ctx.strokeText(str, x, y);
        ctx.fillStyle = '#fff';
        ctx.fillText(str, x, y);
    }

    function panel(x, y, w, h) {
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(x, y, w, h, 12);
        else ctx.rect(x, y, w, h);
        ctx.fill();
    }

    function render() {
        drawBackground();
        for (let i = 0; i < pipes.length; i++) drawPipePair(pipes[i]);
        drawGround();
        drawBird(state === READY ? Math.sin(bobT / 14) * 5 : 0);

        if (state !== DEAD) text(String(score), W / 2, 46, 44);

        if (state === READY) {
            // Sits below the hovering donkey so it does not cover it.
            panel(W / 2 - 150, 276, 300, 92);
            text('Fatty Bird !!', W / 2, 304, 26);
            text(TOUCH ? 'Tap to flap' : 'Space or click to flap', W / 2, 340, 16);
        } else if (state === DEAD) {
            panel(W / 2 - 130, H / 2 - 78, 260, 156);
            text('GAME OVER', W / 2, H / 2 - 48, 28);
            text('Score  ' + score, W / 2, H / 2 - 8, 20);
            text('Best  ' + best, W / 2, H / 2 + 22, 20);
            text(TOUCH ? 'Tap to retry' : 'Space or click to retry', W / 2, H / 2 + 56, 14);
        }
    }

    // ---- simulation ---------------------------------------------------------

    function gapMin() {
        return assets.bird.height + GAP_MIN_PAD;
    }

    function spawnPipe() {
        const gapH = Math.max(gapMin(), GAP_START - Math.floor(score / GAP_EVERY) * GAP_STEP);
        const lo = GAP_MARGIN;
        const hi = GROUND_Y - GAP_MARGIN - gapH;
        const prev = pipes[pipes.length - 1];

        let gapY;
        if (prev) {
            const a = Math.max(lo, prev.gapY - MAX_GAP_DELTA);
            const b = Math.min(hi, prev.gapY + MAX_GAP_DELTA);
            gapY = a + Math.random() * Math.max(0, b - a);
        } else {
            gapY = lo + Math.random() * Math.max(0, hi - lo);
        }

        pipes.push({
            x: prev ? prev.x + PIPE_SPACING : FIRST_PIPE_X,
            gapY: gapY,
            gapH: gapH,
            scored: false
        });
    }

    function birdBox() {
        const sp = assets.bird;
        const ix = sp.width * HIT_INSET_X;
        const iy = sp.height * HIT_INSET_Y;
        return {
            x: BIRD_X + ix,
            y: bird.y + iy,
            w: sp.width - 2 * ix,
            h: sp.height - 2 * iy
        };
    }

    function overlaps(b, x, y, w, h) {
        return b.x < x + w && b.x + b.w > x && b.y < y + h && b.y + b.h > y;
    }

    function collided() {
        const b = birdBox();
        if (b.y + b.h >= GROUND_Y) return true;

        const px = PIPE_INSET;
        const pw = PIPE_W - 2 * PIPE_INSET;
        for (let i = 0; i < pipes.length; i++) {
            const p = pipes[i];
            if (p.x + PIPE_W < b.x || p.x > b.x + b.w) continue;
            if (overlaps(b, p.x + px, 0, pw, p.gapY)) return true;
            const bottom = p.gapY + p.gapH;
            if (overlaps(b, p.x + px, bottom, pw, GROUND_Y - bottom)) return true;
        }
        return false;
    }

    function die() {
        state = DEAD;
        deathAt = lastNow;
        if (score > best) {
            best = score;
            try { localStorage.setItem(BEST_KEY, String(best)); } catch (e) { /* ignore */ }
        }
    }

    function update() {
        if (state === READY) { bobT++; return; }
        if (state === DEAD) return;

        bird.v = Math.min(MAX_FALL, bird.v + GRAVITY);
        bird.y += bird.v;

        // The ceiling is not lethal, matching the original.
        if (bird.y < 0) { bird.y = 0; bird.v = 0; }

        const f = bird.v <= 0 ? 0 : Math.min(1, bird.v / MAX_FALL);
        bird.angle = TILT_UP + (TILT_DOWN - TILT_UP) * f * f;

        bgScroll += SCROLL * BG_PARALLAX;

        for (let i = 0; i < pipes.length; i++) pipes[i].x -= SCROLL;
        while (pipes.length && pipes[0].x + PIPE_W < 0) pipes.shift();

        const last = pipes[pipes.length - 1];
        if (!last || last.x < W - PIPE_SPACING) spawnPipe();

        for (let i = 0; i < pipes.length; i++) {
            const p = pipes[i];
            if (!p.scored && p.x + PIPE_W < BIRD_X) { p.scored = true; score++; }
        }

        if (collided()) die();
    }

    function reset() {
        state = READY;
        score = 0;
        bobT = 0;
        bgScroll = 0;
        bird.y = (GROUND_Y - assets.bird.height) / 2;
        bird.v = 0;
        bird.angle = 0;
        pipes.length = 0;
        spawnPipe();
    }

    function flap() {
        if (state === READY) {
            state = PLAYING;
            bird.v = FLAP_V;
        } else if (state === PLAYING) {
            bird.v = FLAP_V;
        } else if (lastNow - deathAt > DEATH_LOCK) {
            reset();
        }
    }

    /* Fixed timestep: the tuning constants above are per-frame, so raw rAF
     * deltas would run the game at double speed on a 120Hz display. */
    function frame(now) {
        acc += Math.min(now - lastNow, 100);
        lastNow = now;
        while (acc >= STEP) { update(); acc -= STEP; }
        render();
        raf = requestAnimationFrame(frame);
    }

    // ---- wiring -------------------------------------------------------------

    function bindInput() {
        canvas.addEventListener('mousedown', function (e) {
            e.preventDefault();
            flap();
        });

        // preventDefault here also suppresses the synthetic mousedown/click
        // that follows a tap, so one tap is one flap rather than two
        canvas.addEventListener('touchstart', function (e) {
            e.preventDefault();
            flap();
        }, { passive: false });

        window.addEventListener('keydown', function (e) {
            if (e.code === 'Space' || e.key === ' ') {
                // closed overlay: leave Space to the page instead of
                // silently flapping an invisible donkey
                if (!canvas.getClientRects().length) return;
                e.preventDefault();   // also stops the page scrolling
                flap();
            }
        });

        document.addEventListener('visibilitychange', function () {
            acc = 0;
            lastNow = performance.now();
        });
    }

    function mount(container) {
        if (mounted || !container) return;
        mounted = true;

        container.innerHTML = '';
        container.style.display = 'block';   // the slot is hidden until now
        canvas = document.createElement('canvas');
        canvas.width = W;
        canvas.height = H;
        canvas.className = 'flappy-canvas';
        container.appendChild(canvas);
        ctx = canvas.getContext('2d');

        ctx.fillStyle = '#9ad0ec';
        ctx.fillRect(0, 0, W, H);
        text('Loading...', W / 2, H / 2, 22);

        Promise.all([
            loadImage('bird_asset.png'),
            loadImage('pipe_asset.png'),
            loadImage('background_asset.jpg')
        ]).then(function (imgs) {
            assets.bird = prepareSprite(imgs[0], BIRD_W);
            assets.pipe = prepareSprite(imgs[1], PIPE_W);
            assets.bg = resample(
                imgs[2], 0, 0, imgs[2].naturalWidth, imgs[2].naturalHeight,
                Math.round(H * imgs[2].naturalWidth / imgs[2].naturalHeight), H
            );

            try { best = parseInt(localStorage.getItem(BEST_KEY), 10) || 0; }
            catch (e) { best = 0; }

            bindInput();
            reset();
            lastNow = performance.now();
            raf = requestAnimationFrame(frame);
        }).catch(function () {
            ctx.fillStyle = '#222';
            ctx.fillRect(0, 0, W, H);
            text('Could not load game assets', W / 2, H / 2, 16);
        });
    }

    window.FlappyDonkey = { mount: mount };
})();
