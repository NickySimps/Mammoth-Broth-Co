import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const pages = ['index', 'shop', 'about', 'markets', 'contact', 'account', 'admin'];

test('guest receipt return page does not require sign-in and preserves a shop exit', () => {
    const html = readFileSync('thank-you.html', 'utf8');
    assert.match(html, /receipt\.mjs/);
    assert.match(html, /href="\.\/shop\.html/);
    assert.doesNotMatch(html, /class="nav-account"/);
});

test('every primary Sign in link targets the actual sign-in form', () => {
    for (const page of pages) {
        const html = readFileSync(`${page}.html`, 'utf8');
        const link = html.match(/<a\b[^>]*class="[^"]*nav-account[^\"]*"[^>]*>/)?.[0];
        assert.ok(link?.includes('href="./account.html#auth-card"'), `${page}: Sign in must bypass the banner`);
    }
});

function navigationHarness({ mobile = true, reducedMotion = false, navigationType = 'navigate', bannerHeight = 0, hash = '#auth-card' } = {}) {
    const documentEvents = {};
    const windowEvents = {};
    const css = {};
    const scrolls = [];
    const elements = {};
    const observers = [];
    const observed = [];
    function element(id) {
        const attrs = {};
        const classes = new Set();
        return elements[id] = {
            id, hidden: false, tabIndex: -1, inert: false, attrs, style: {},
            classList: { contains: key => classes.has(key), toggle(key, force) { const on = force ?? !classes.has(key); if (on) classes.add(key); else classes.delete(key); return on; }, remove: key => classes.delete(key) },
            setAttribute: (key, value) => { attrs[key] = String(value); },
            getAttribute: key => attrs[key] ?? null,
            hasAttribute: key => key in attrs,
            addEventListener(type, callback) { this[type] = callback; },
            getBoundingClientRect: () => ({ height: 72, top: 0, bottom: 72 }),
            getClientRects: () => [{}],
            closest(selector) { return selector === '[hidden]' ? (this.hidden ? this : null) : this; },
            scrollIntoView: options => scrolls.push({ id, ...options }),
            focus(options) { this.focusOptions = options; },
        };
    }
    const nav = element('primary-navigation');
    const button = element('mobile-menu-btn');
    const account = element('account-link');
    account.setAttribute('href', './account.html#auth-card');
    nav.querySelectorAll = () => [account];
    nav.querySelector = () => account;
    element('sticky-nav');
    if (bannerHeight) element('market-banner').getBoundingClientRect = () => ({ height: bannerHeight });
    element('auth-card');
    element('orders-card').hidden = true;
    const document = {
        documentElement: { classList: element('root').classList, style: { setProperty: (name, value) => { css[name] = value; } } },
        getElementById: id => elements[id] || null,
        querySelector: selector => selector === 'nav' ? nav : selector === '.sticky-nav-container' ? elements['sticky-nav'] : selector === '.market-banner' ? elements['market-banner'] || null : null,
        addEventListener(type, callback) { documentEvents[type] = callback; },
    };
    const location = { pathname: '/account.html', hash, href: `http://localhost/account.html${hash}` };
    const history = { pushState(_state, _unused, url) { location.hash = new URL(url, location.href).hash; }, replaceState(_state, _unused, url) { location.hash = new URL(url, location.href).hash; } };
    const window = {
        location, history, scrollY: 0,
        ResizeObserver: class { constructor(callback) { this.callback = callback; observers.push(this); } observe(target) { observed.push(target); } },
        matchMedia: query => ({ matches: query.includes('reduced-motion') ? reducedMotion : mobile, addEventListener() {} }),
        addEventListener(type, callback) { windowEvents[type] = callback; },
        requestAnimationFrame: callback => callback(),
        performance: { getEntriesByType: () => [{ type: navigationType }] },
    };
    const context = vm.createContext({ document, window, history, location, URL, localStorage: { getItem: () => null }, requestAnimationFrame: window.requestAnimationFrame, performance: window.performance });
    vm.runInContext(readFileSync('nav.js', 'utf8'), context);
    documentEvents.DOMContentLoaded();
    return { window, documentEvents, windowEvents, nav, button, account, elements, css, scrolls, observers, observed };
}

test('scrolling compacts the market banner and returning to top restores it', () => {
    const h = navigationHarness();
    assert.equal(h.elements.root.classList.contains('is-scrolled'), false);
    h.window.scrollY = 200;
    h.windowEvents.scroll();
    assert.equal(h.elements.root.classList.contains('is-scrolled'), true);
    h.window.scrollY = 0;
    h.windowEvents.scroll();
    assert.equal(h.elements.root.classList.contains('is-scrolled'), false);
});

test('account anchors land on the form, account-state changes land on the visible panel', () => {
    const h = navigationHarness();
    assert.equal(h.scrolls.at(-1)?.id, 'auth-card');
    assert.equal(h.scrolls.at(-1)?.block, 'start');
    assert.equal(h.elements['auth-card'].focusOptions?.preventScroll, true);
    h.elements['auth-card'].hidden = true;
    h.elements['orders-card'].hidden = false;
    h.windowEvents['mammoth-account-ready']({ detail: { target: 'orders-card' } });
    assert.equal(h.scrolls.at(-1)?.id, 'orders-card');
    assert.equal(h.window.location.hash, '#orders-card');
});

test('bare /account load keeps the banner, h1 and Tab order: no scroll, focus or hash rewrite', () => {
    const h = navigationHarness({ hash: '' });
    h.windowEvents.load?.();
    h.windowEvents['mammoth-account-ready']({ detail: { target: 'auth-card' } });
    assert.equal(h.scrolls.length, 0);
    assert.equal(h.elements['auth-card'].focusOptions, undefined);
    assert.equal(h.elements['auth-card'].hasAttribute('tabindex'), false);
    assert.equal(h.window.location.hash, '');
    // A later sign-in still moves to the newly visible panel.
    h.elements['auth-card'].hidden = true;
    h.elements['orders-card'].hidden = false;
    h.windowEvents['mammoth-account-ready']({ detail: { target: 'orders-card' } });
    assert.equal(h.scrolls.at(-1)?.id, 'orders-card');
});

test('collapsed mobile menu is inert, Escape closes it and restores its button', () => {
    const h = navigationHarness();
    assert.equal(h.nav.inert, true);
    h.button.click();
    assert.equal(h.nav.inert, false);
    assert.equal(h.button.attrs['aria-expanded'], 'true');
    h.documentEvents.keydown({ key: 'Escape', preventDefault() {} });
    assert.equal(h.nav.inert, true);
    assert.equal(h.button.attrs['aria-expanded'], 'false');
    assert.equal(h.button.focusOptions?.preventScroll, true);
    assert.equal(h.css['--sticky-nav-height'], '72px');
});

test('sticky market banner joins the anchor offset and is remeasured after wrapping or hiding', () => {
    const h = navigationHarness({ bannerHeight: 58 });
    assert.equal(h.css['--market-banner-height'], '58px');
    assert.equal(h.css['--sticky-nav-height'], '130px');
    assert.ok(h.observed.includes(h.elements['market-banner']));
    h.elements['market-banner'].getBoundingClientRect = () => ({ height: 104 });
    h.observers[0].callback();
    assert.equal(h.css['--market-banner-height'], '104px');
    assert.equal(h.css['--sticky-nav-height'], '176px');
    h.elements['market-banner'].getBoundingClientRect = () => ({ height: 0 });
    h.observers[0].callback();
    assert.equal(h.css['--market-banner-height'], '0px');
    assert.equal(h.css['--sticky-nav-height'], '72px');
});

test('same-page scrolling closes mobile navigation and honors reduced motion', () => {
    const h = navigationHarness({ reducedMotion: true });
    h.button.click();
    h.documentEvents.click({ target: h.account, button: 0, preventDefault() {} });
    assert.equal(h.nav.inert, true);
    assert.equal(h.scrolls.at(-1)?.behavior, 'auto');
});

test('reload and browser history restoration do not forcibly reset the scroll position', () => {
    for (const navigationType of ['reload', 'back_forward']) {
        const h = navigationHarness({ navigationType });
        assert.equal(h.scrolls.length, 0, navigationType);
    }
});
