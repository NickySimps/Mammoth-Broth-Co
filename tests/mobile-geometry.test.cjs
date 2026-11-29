// Mobile geometry checks against the repository stylesheets (no network calls).
// Runs under `node --test`; needs `playwright` resolvable (e.g. NODE_PATH) and a
// local Chrome install (channel: 'chrome'). Skips cleanly when unavailable.
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const css = ['style.css', 'product-gallery.css', 'fire.css']
  .filter(f => fs.existsSync(path.join(root, f)))
  .map(f => fs.readFileSync(path.join(root, f), 'utf8'))
  .join('\n');

let playwright = null;
try { playwright = require('playwright'); } catch { /* skipped below */ }

const NAV = `<div class="sticky-nav-container">
  <button id="mobile-menu-btn" class="hamburger fire-menu-btn" type="button" aria-expanded="true"><span class="menu-text font-caveman">MENU</span></button>
  <nav id="primary-navigation" class="active">
    <a href="#">Home</a><a href="#">Shop</a><a href="#">Our Story</a><a href="#">Markets</a><a href="#">Contact</a><a class="nav-account" href="#">Sign in</a>
  </nav></div>`;

const FLOATS = `<div class="floating-buttons-container scrolled"><button class="float-btn back-to-top">Top</button><button class="float-btn floating-cart">Cart</button></div>`;

let browser;
let launchError = null;

describe('mobile geometry using repository stylesheets', { skip: playwright ? false : 'playwright not resolvable' }, () => {
  before(async () => {
    try { browser = await playwright.chromium.launch({ channel: 'chrome', headless: true }); }
    catch (e) { launchError = e; }
  });
  after(async () => { if (browser) await browser.close(); });

  async function pageAt(t, width, height, html) {
    if (launchError) { t.skip(`Chrome unavailable: ${launchError.message.split('\n')[0]}`); return null; }
    const context = await browser.newContext({ viewport: { width, height } });
    // Fixtures are inline; block every network request so the test makes no live calls.
    await context.route('**/*', route => route.abort());
    const page = await context.newPage();
    await page.setContent(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body>${html}</body></html>`);
    return { page, close: () => context.close() };
  }

  for (const width of [320, 390]) {
    test(`product badge clears title at ${width}px`, async t => {
      const p = await pageAt(t, width, 844, `<main><section class="product-grid"><article class="panel-primitive product-card"><div class="product-image-wrap"><span class="product-badge">Batch spoken for</span></div><h3 class="font-caveman">${'Very Long Mammoth Broth Title '.repeat(2)}</h3></article></section></main>`);
      if (!p) return;
      try {
        const g = await p.page.evaluate(() => {
          const card = document.querySelector('.product-card').getBoundingClientRect();
          const b = document.querySelector('.product-badge').getBoundingClientRect();
          const h = document.querySelector('.product-card h3').getBoundingClientRect();
          return { b: b.toJSON(), h: h.toJSON(), card: card.toJSON() };
        });
        const overlap = !(g.b.bottom <= g.h.top || g.b.top >= g.h.bottom || g.b.right <= g.h.left || g.b.left >= g.h.right);
        assert.ok(!overlap, `badge ${JSON.stringify(g.b)} overlaps title ${JSON.stringify(g.h)}`);
        assert.ok(g.b.right <= g.card.right + 0.5, `badge overflows card (${g.b.right} > ${g.card.right})`);
      } finally { await p.close(); }
    });
  }

  for (const [w, h] of [[320, 568], [390, 500]]) {
    test(`open mobile nav fits ${w}x${h}, every item reachable, targets >= 44px`, async t => {
      const p = await pageAt(t, w, h, `${NAV}<main style="height:2000px"></main>`);
      if (!p) return;
      try {
        const g = await p.page.evaluate(() => {
          const n = document.querySelector('nav');
          const cs = getComputedStyle(n);
          return {
            bottom: n.getBoundingClientRect().bottom,
            clipped: n.scrollHeight > n.clientHeight + 1,
            scrollable: ['auto', 'scroll'].includes(cs.overflowY),
            links: [...n.querySelectorAll('a')].map(a => { const r = a.getBoundingClientRect(); return { text: a.textContent, h: r.height, w: r.width }; }),
          };
        });
        assert.ok(g.bottom <= h, `nav bottom ${g.bottom} exceeds ${h}px viewport`);
        assert.ok(!g.clipped || g.scrollable, 'nav items are clipped without a scroll affordance');
        for (const l of g.links) assert.ok(l.h >= 44 && l.w >= 44, `nav link "${l.text}" ${l.w}x${l.h} < 44px`);
        // The last item ("Sign in") must be fully visible after scrolling the menu to its end.
        const last = await p.page.evaluate(() => {
          const n = document.querySelector('nav'); n.scrollTop = n.scrollHeight;
          const a = n.lastElementChild.getBoundingClientRect(), nr = n.getBoundingClientRect();
          return { aBottom: a.bottom, navBottom: nr.bottom };
        });
        assert.ok(last.aBottom <= last.navBottom + 0.5 && last.aBottom <= h, `"Sign in" clipped: ${JSON.stringify(last)}`);
      } finally { await p.close(); }
    });
  }

  test('mobile headline avoids mid-word wrapping at 320px', async t => {
    // Mirrors index.html hero markup (CL-08: "nourishm / ent." at 320px).
    const p = await pageAt(t, 320, 700, `<main id="main-content" class="container"><section class="home-hero content-section"><div class="home-hero-copy"><p class="eyebrow">SMALL-BATCH NOURISHMENT</p><h1 class="font-caveman">Real broth.<br>Real nourishment.</h1></div><aside class="hero-serving-card"><h2 class="font-caveman">Make it a meal.</h2></aside></section><section class="page-hero"><h1 class="font-caveman">Find your next gathering.</h1></section></main>`);
    if (!p) return;
    try {
      for (const h1 of await p.page.locator('h1').all()) {
      const s = await h1.evaluate(e => {
        const cs = getComputedStyle(e);
        return { wrap: cs.overflowWrap, brk: cs.wordBreak, overflow: e.scrollWidth > e.clientWidth + 1 };
      });
      assert.notEqual(s.wrap, 'anywhere');
      assert.ok(!['break-all', 'break-word'].includes(s.brk), `word-break ${s.brk}`);
      assert.ok(!s.overflow, 'headline overflows horizontally (a word is wider than its box)');
      }
    } finally { await p.close(); }
  });

  for (const width of [320, 390]) {
    test(`floating controls stay on-screen and clear of checkout actions at ${width}px`, async t => {
      const p = await pageAt(t, width, 844, `${FLOATS}<main><div class="container"><div style="height:900px"></div><div class="checkout-actions"><button class="btn-primitive">Pay at Pickup</button><button class="btn-primitive">Review cart</button></div></div></main>`);
      if (!p) return;
      try {
        // Scroll so the checkout actions sit at the very bottom of the viewport — the worst case.
        const g = await p.page.evaluate(() => {
          const actions = document.querySelector('.checkout-actions');
          actions.scrollIntoView({ block: 'end' });
          const c = actions.getBoundingClientRect().toJSON();
          const floats = [...document.querySelectorAll('.float-btn')].map(f => f.getBoundingClientRect().toJSON());
          const maxScroll = document.scrollingElement.scrollHeight - innerHeight;
          return { c, floats, scrollY, maxScroll };
        });
        for (const f of g.floats) {
          assert.ok(f.bottom <= 844 && f.left >= 0 && f.right <= width, `float ${JSON.stringify(f)} off-screen`);
          assert.ok(f.width >= 44 && f.height >= 44, `float ${f.width}x${f.height} < 44px`);
        }
        // Either the floats clear the actions here, or the page has enough end padding
        // that the actions can scroll above the floats.
        const hits = g.floats.filter(f => !(f.left >= g.c.right || f.right <= g.c.left || f.bottom <= g.c.top || f.top >= g.c.bottom));
        if (hits.length) {
          const floatTop = Math.min(...g.floats.map(f => f.top));
          const room = g.maxScroll - g.scrollY;
          assert.ok(g.c.bottom - room <= floatTop, `checkout actions stay covered by floating buttons (need ${g.c.bottom - floatTop}px end padding, have ${room}px)`);
        }
      } finally { await p.close(); }
    });
  }

  test('radio labels (not tiny radio glyphs) meet 44px target size', async t => {
    const p = await pageAt(t, 320, 700, `<form><fieldset class="fulfillment-options"><legend>Pay</legend><label><input type="radio" name="f" checked> Pay at pickup</label><label><input type="radio" name="f"> Market pickup: collect during market hours on your listed date</label></fieldset></form>`);
    if (!p) return;
    try {
      const hs = await p.page.locator('.fulfillment-options label').evaluateAll(ls => ls.map(e => e.getBoundingClientRect().height));
      for (const h of hs) assert.ok(h >= 44, `label height ${h} < 44`);
    } finally { await p.close(); }
  });
});
