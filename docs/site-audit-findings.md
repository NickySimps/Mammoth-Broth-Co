# Mammoth Broth — all reported findings
Original auditor IDs and severities; overlapping observations are retained.

## antigravity
- MB-001 (high): Product 'Small batch' badge overlaps and obscures product h3 titles on mobile (390px) and narrow (320px) viewports
- MB-002 (medium): Firebase App Check token exchange returns HTTP 403 (PERMISSION_DENIED) and triggers an unhandled 'cancelled' page error on every page load
- MB-003 (medium): Conflicting email domains on Contact page (info@mammothbroth.com vs. info@mammothbroth.co)
- MB-004 (medium): Floating bottom-corner 'Back to Top' and 'View Cart' buttons overlap checkout buttons and card content on narrow and mobile viewports
- MB-005 (medium): Unannounced 12-jar cap shows error far off-screen, invalid manual quantities fail silently, and empty-cart action buttons remain enabled
- MB-006 (medium): Account page auto-focuses #auth-card and scrolls past banner/h1 on bare /account load, bypassing top Tab order and omitting market banner and password reset
- MB-007 (medium): Shop omits jar size/volume, ingredients, and nutrition info sitewide, while Mushroom Broth has minimal placeholder copy and bone-staged imagery
- MB-008 (medium): Product image galleries have no visible next/previous buttons or slide indicators and place aria-label/tabindex on an unroled div
- MB-009 (low): Undersized touch targets on checkout radio inputs (13x13px) and inline links (22-25px), plus clipped 'Sign in' item in constrained-height mobile menu
- MB-010 (low): Initial 'Online ordering is temporarily unavailable' flash on Shop, confusing 'Monthly pickup: a one-time order' label, and mixed 'Cache' vs. 'Cart' terms
- MB-011 (low): Sitewide technical hygiene gaps: missing checkout autocomplete, unsafe target='_blank' on Contact, .html 308 redirects, /favicon.ico HTML response, missing meta/CSP/HSTS, and 2025 copyright

## claude
- CL-01 (medium): Shop ordering-availability state contradicts itself: 'temporarily unavailable' notice and disabled Pay at Pickup flash on load, then the notice is silently removed and Pay at Pickup becomes enabled
- CL-02 (medium): On mobile, 'Proceed to Checkout' / 'View Cart' (shop.html#order-section) lands on the first product card instead of the cart because content loads in after the anchor jump
- CL-03 (medium): Invalid-quantity feedback is rendered off-screen in the cart panel, and the error message stays displayed after later successful actions
- CL-04 (low): Empty cart still offers enabled 'Pay at Pickup' and an empty cart dialog still offers 'Proceed to Checkout'
- CL-05 (medium): Contact page lists two different email domains (info@mammothbroth.com vs info@mammothbroth.co for wholesale)
- CL-06 (medium): Firebase App Check token exchange returns HTTP 403 and an uncaught 'cancelled' error fires on every page load in this audit browser
- CL-07 (low): Mobile product gallery hides the second photo with no visible indicator (no dots, arrows or peek)
- CL-08 (low): Home H1 breaks mid-word at 320 px ('nourishm / ent.')
- CL-09 (low): Unknown URLs return HTTP 200 with the home page (soft 404)
- CL-10 (low): Checkout name/email fields lack autocomplete tokens and programmatic error association
- CL-11 (low): No meta description or canonical link on any public page; both / and /index.html serve the home page
- CL-12 (low): Home HTML response lacks common hardening headers (HSTS, CSP, frame-ancestors/X-Frame-Options) in the captured response

## codex
- MB-01 (medium): Pickup instructions offer a payment method the form disables
- MB-02 (medium): Shop announces an ordering outage before availability is known
- MB-03 (low): Wholesale address uses a different domain from the general address
