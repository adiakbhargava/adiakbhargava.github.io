// get current year
const yearElement = document.getElementById('copyright-text');
if (yearElement) {
    yearElement.innerHTML = `&copy; ${new Date().getFullYear()}`;
}

// donkey rub counter
window.addEventListener('DOMContentLoaded', () => {
    const hitbox = document.getElementById('hitbox');
    const counterDisplay = document.getElementById('counter');
    const wrapper = document.querySelector('.image-wrapper');
    let rubCount = 0;
    let confettiPower = 1;

    // One rub. Every 25th throws confetti from wherever the donkey actually
    // is on screen -- a fixed origin would be wrong once the layout stacks.
    function rub() {
        rubCount++;
        counterDisplay.textContent = rubCount;

        if (rubCount % 25 !== 0) return;

        const r = hitbox.getBoundingClientRect();
        confetti({
            particleCount: 500 * confettiPower,
            spread: 160 * confettiPower * 0.2,
            origin: {
                x: (r.left + r.width / 2) / window.innerWidth,
                y: (r.top + r.height / 2) / window.innerHeight
            },
            zIndex: 999 // ensures it appears above all elements
        });

        confettiPower++;
    }

    if (hitbox && counterDisplay) {
        // desktop: one rub each time the cursor crosses into the spot
        hitbox.addEventListener('mouseenter', rub);

        // touch: mouseenter never fires from a finger, so track it ourselves
        // and count one rub per outside -> inside crossing
        let wasInside = false;

        // the hitbox is a circle (border-radius: 50%), so test an ellipse --
        // a plain rect would count rubs in the corners the mouse can't reach
        function insideHitbox(x, y) {
            const r = hitbox.getBoundingClientRect();
            if (!r.width || !r.height) return false;
            const dx = (x - (r.left + r.width / 2)) / (r.width / 2);
            const dy = (y - (r.top + r.height / 2)) / (r.height / 2);
            return dx * dx + dy * dy <= 1;
        }

        function trackTouch(e) {
            const t = e.touches[0];
            if (!t) return;

            const inside = insideHitbox(t.clientX, t.clientY);
            if (inside && !wasInside) rub();
            if (inside) e.preventDefault(); // rubbing shouldn't scroll the page
            wasInside = inside;
        }

        function endTouch() {
            wasInside = false;
        }

        // bound to the wrapper, not the document: touch events stay targeted at
        // the element the gesture started on, so this catches the whole rub
        // without putting a non-passive listener on every scroll in the page
        if (wrapper) {
            wrapper.addEventListener('touchstart', trackTouch, { passive: false });
            wrapper.addEventListener('touchmove', trackTouch, { passive: false });
            wrapper.addEventListener('touchend', endTouch);
            wrapper.addEventListener('touchcancel', endTouch);
        }
    }

    // "Press Me" button logic — loads the game into the board slot
    const pressMeBtn = document.getElementById('press-me-btn');
    const gameArea = document.getElementById('game-area');

    if (pressMeBtn) {
        const gameWrap = document.getElementById('game-wrap');
        const gameClose = document.getElementById('game-close');

        const openGame = () => {
            gameWrap.classList.add('open');
            FlappyDonkey.mount(gameArea); // no-op after the first open
        };
        const closeGame = () => gameWrap.classList.remove('open');

        pressMeBtn.addEventListener('click', (e) => {
            e.preventDefault(); // prevents page jump
            pressMeBtn.blur();  // keeps Space from re-triggering the button

            openGame();
        });

        gameClose.addEventListener('click', closeGame);

        // clicking the dimmed area outside the board closes it
        gameWrap.addEventListener('mousedown', (e) => {
            if (e.target === gameWrap) closeGame();
        });

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') closeGame();
        });

        // iOS won't reliably apply :active to an <a> with no href, so drive
        // the pressed artwork from pointer events instead
        const press = () => pressMeBtn.classList.add('pressed');
        const release = () => pressMeBtn.classList.remove('pressed');

        pressMeBtn.addEventListener('pointerdown', press);
        ['pointerup', 'pointercancel', 'pointerleave'].forEach((ev) => {
            pressMeBtn.addEventListener(ev, release);
        });
    }
});
