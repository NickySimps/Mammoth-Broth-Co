# Site audit closeout — independent release-safety verification

Date: 2026-11-29. Worktree `V:/Mammoth-audit-fixes`, branch `fix/site-audit` at `d029747` plus **uncommitted** changes (40 modified, 15+ untracked paths). Read-only verification: no deployment, commit, config/data write, order, email, key handling or customer data access was performed. Only this file was written.

## Verdict: NOT release-ready — two blockers

### BLOCKER 1 — working tree retires the only operational checkout
- Live `https://mammothbroth.com/shop` (read 2026-11-29) still serves `payment-pickup` checked and `payment-online` disabled, i.e. pay-at-pickup is the live ordering path.
- This worktree removes it end to end: `firebase/functions/commerce.cjs` now rejects every new `createPreorder` ("Pay-at-pickup is retired; new orders require prepaid card checkout"); `app.js` `selectedPaymentMethod()` always returns `'online'`; `shop.html` drops the payment-method radios.
- Card checkout is not operational: `stripe-config.mjs` is still `pk_test_YOUR_REAL_PUBLISHABLE_KEY` (app.js treats it as no Stripe), and prior docs record payments disabled with no merchant secrets/webhook.
- These changes match the separate WIP worktree `V:/MammothGrant-release` (`handoff/grant-prepaid-checkout`, commit `5ffef4b "WIP: hand off prepaid market checkout…"`). Prepaid/grant scope appears mixed into the audit branch.
- **Effect if deployed as-is:** the site could not accept any new order. Either split the prepaid work out of this branch or don't ship it until Stripe is provisioned and verified end to end.

### BLOCKER 2 — Cloudflare `no-transform` regression on private routes
- In the working-tree `_headers`, `/thank-you`, `/thank-you.html`, `/admin` and `/admin.html` change from `Cache-Control: no-store, no-transform` to `no-store`. `/receipt*` and `/staff*` keep `no-transform`.
- `docs/publication-verification.md` says `no-transform` is there so Cloudflare's analytics injection stays off private routes. Live readback today confirms `no-store, no-transform` on root and www for all of these routes.
- `tests/cloudflare-privacy.test.mjs` only checks for `no-store`, so it misses this regression. Restore `no-transform` and tighten the test.

## Verified (tool output this session)

**Local tests.** `npm test` on Node v20.19.2: 355 tests, 340 passed, 0 failed, 15 skipped.
- Skipped: 11 real-browser pickup tests (`PICKUP_BROWSER_TEST` not set), 4 card-flow tests, mobile geometry (Playwright not installed) and the jar QR decode (no OpenCV).
- Backend targets nodejs22; v22 was not used here. `test-results/.last-run.json` from a previous Playwright run reports `"status": "failed"`.

**Live deployment state.** Neither host is running this worktree. The live custom domain still serves the HEAD/pre-fix code:
- Normalized SHA-256 of live `app.js` and `/shop` HTML equals `git show HEAD:` and differs from the working tree.
- Live `/contact` still shows `© 2025`, has no `rel="noopener"` and no meta description.
- The new `favicon.ico`, `favicon.svg` and `404.html` are not live: `/favicon.ico` and `/favicon.svg` return `200 text/html` (fallback page).
- Unknown URLs on root and www return 200 (soft 404 persists live).

**Live private-route headers.** On root and www, `/receipt`, `/thank-you`, `/admin` and `/staff` return `no-store, no-transform` and `Referrer-Policy: no-referrer`.
- Receipt and thank-you also carry the restrictive CSP. Staff carries `X-Frame-Options: DENY` and `X-Robots-Tag: noindex`.
- `.html` routes redirect 308 to clean routes and keep the same headers.
- No `cloudflareinsights` script was found on live `/admin` (or `/`) HTML.

**Live public headers.**
- Custom domain: `nosniff` and `strict-origin-when-cross-origin` are present. There is no HSTS, CSP or `X-Frame-Options` on public pages.
- `mammoth-broth-co.web.app` sends HSTS, but its clean URLs return 404 (its config doesn't use clean URLs; the site links to `.html`).

**Fixed in local code only (pending commit and deploy).** Each item below is in the working tree but not live:
- Gallery prev/next/dots with `aria-roledescription` (`product-gallery.mjs`).
- `autocomplete="name"` and `autocomplete="email"` on checkout fields.
- Per-field error IDs and quantity `role="alert"` messages.
- "Add to cart" replaces "Add to cache".
- A neutral availability message while loading, plus a `noscript` fallback.
- App Check `isTokenAutoRefreshEnabled: false`.
- Instagram links get `rel="noopener noreferrer"`.
- Meta description, canonical link and favicon on index, about, shop, account, contact and markets.
- Contact copyright updated to 2026.
- New public-page headers in `_headers` and `firebase.json` (nosniff, referrer policy, SAMEORIGIN). These are not HSTS or CSP.

**Commit hygiene.** Several required files are untracked: `ui.js` imports the untracked `product-gallery.mjs`, and `404.html`, `favicon.ico` and `favicon.svg` are untracked too. A git-based Cloudflare Pages build without them would break shop rendering or skip the fixes. `server/monthly-pickup-terms.cjs` is untracked and only used by tests. `test-results/` must stay out of the commit (Firebase ignores it, but `git status` lists it as untracked, so `.gitignore` doesn't cover it).

## Owner-supplied content still required (not technically verifiable)
- **Canonical mailbox.** Live and working-tree contact pages still list both `info@mammothbroth.com` (general) and `info@mammothbroth.co` (wholesale); I decoded both from the live Cloudflare email-obfuscation strings. Code also uses `hello@mammothbroth.com` (email templates) and `orders@mammothbroth.com` (server). Whether any of these mailboxes actually receives mail has not been checked.
- **Product facts (MB-007).** No jar size/volume, ingredient list or nutrition info is on the shop. Mushroom Broth copy and imagery still need owner material. Simmer duration was removed pending owner confirmation.
- Testimonials, product claims and food-care statements have not been verified.
- `admin.html` and `thank-you.html` footers still say `© 2025`.
- Owner decision needed: pay-at-pickup versus prepaid-only (see Blocker 1). Monthly subscription copy is marked "not yet available."

## Limitations
- Header checks were `curl` response headers only, at one point in time, from one network. Cloudflare dashboard rules, Pages project settings and the git build source were not inspected. Browser-applied CSP behaviour was not tested.
- No browser, mobile device, OAuth, authenticated admin/staff, App Check attestation, Stripe or email path was exercised. Live order and receipt flows were not touched.
- Private image/asset access controls were not audited beyond the route headers above. No Firestore or Storage rule probes were run in this pass.
- Hash comparisons strip CR only. `/contact` live HTML differs from both HEAD and the working tree because of Cloudflare email obfuscation, so contact state was judged by content.
- "Fixed" items are source-level evidence plus passing unit tests. They are not deployed and were not rendered in a browser here.
