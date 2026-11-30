// Accessible, manually operated product photo galleries. Native scrolling remains
// available for touch and trackpad users; controls never autoplay.
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
let gallerySequence = 0;

export function galleryMarkup(productName, images) {
  const name = escapeHtml(typeof productName === 'string' && productName.trim() ? productName.trim() : 'Broth');
  const list = Array.isArray(images) ? images.filter(image => image && image.src) : [];
  const id = `product-gallery-${++gallerySequence}`;
  const slides = list.map((image, index) => `<figure class="product-gallery-slide" id="${id}-slide-${index + 1}" role="group" aria-roledescription="slide" aria-label="Photo ${index + 1} of ${list.length}"><img src="${escapeHtml(image.src)}" alt="${escapeHtml(image.alt)}" class="product-image" ${index ? 'loading="lazy"' : 'fetchpriority="high"'}></figure>`).join('');
  if (list.length < 2) return `<section class="product-gallery" aria-label="${name} product photo"><div class="product-gallery-track" id="${id}-track">${slides}</div></section>`;
  const dots = list.map((_, index) => `<button type="button" class="product-gallery-dot" data-gallery-index="${index}" aria-controls="${id}-slide-${index + 1}" aria-label="Show photo ${index + 1} of ${list.length}"${index ? '' : ' aria-current="true"'}></button>`).join('');
  return `<section class="product-gallery" aria-roledescription="carousel" aria-label="${name} product photos" data-gallery-count="${list.length}"><div class="product-gallery-track" id="${id}-track">${slides}</div><div class="product-gallery-controls"><button type="button" class="product-gallery-prev" data-gallery-step="-1" aria-controls="${id}-track" aria-label="Previous photo of ${name}" disabled><span aria-hidden="true">‹</span></button><div class="product-gallery-dots">${dots}</div><button type="button" class="product-gallery-next" data-gallery-step="1" aria-controls="${id}-track" aria-label="Next photo of ${name}"><span aria-hidden="true">›</span></button></div><p class="product-gallery-status visually-hidden" aria-live="polite" aria-atomic="true"></p></section>`;
}

function reducedMotion() {
  try { return Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches); } catch { return false; }
}

export function enhanceGallery(root) {
  if (!root || typeof root.querySelector !== 'function') return null;
  const track = root.querySelector('.product-gallery-track');
  const slides = Array.from(root.querySelectorAll('.product-gallery-slide') || []);
  if (!track || slides.length < 2) return null;
  const prev = root.querySelector('.product-gallery-prev');
  const next = root.querySelector('.product-gallery-next');
  const dots = Array.from(root.querySelectorAll('.product-gallery-dot') || []);
  const status = root.querySelector('.product-gallery-status');
  let current = 0;
  const render = announce => {
    if (prev) prev.disabled = current === 0;
    if (next) next.disabled = current === slides.length - 1;
    dots.forEach((dot, index) => index === current ? dot.setAttribute('aria-current', 'true') : dot.removeAttribute('aria-current'));
    if (announce && status) status.textContent = `Photo ${current + 1} of ${slides.length}`;
  };
  const goTo = (index, { announce = true, scroll = true } = {}) => {
    current = Math.max(0, Math.min(slides.length - 1, index));
    if (scroll && typeof track.scrollTo === 'function') track.scrollTo({ left: (track.clientWidth || 0) * current, behavior: reducedMotion() ? 'auto' : 'smooth' });
    render(announce);
    return current;
  };
  prev?.addEventListener('click', () => goTo(current - 1));
  next?.addEventListener('click', () => goTo(current + 1));
  dots.forEach((dot, index) => dot.addEventListener('click', () => goTo(index)));
  root.addEventListener('keydown', event => {
    if (event.key === 'ArrowLeft') { event.preventDefault?.(); goTo(current - 1); }
    else if (event.key === 'ArrowRight') { event.preventDefault?.(); goTo(current + 1); }
  });
  let frame = null;
  track.addEventListener('scroll', () => {
    if (frame !== null) return;
    const schedule = globalThis.requestAnimationFrame || (fn => setTimeout(fn, 16));
    frame = schedule(() => {
      frame = null;
      const width = track.clientWidth || 1;
      const index = Math.max(0, Math.min(slides.length - 1, Math.round((track.scrollLeft || 0) / width)));
      if (index !== current) { current = index; render(false); }
    });
  });
  render(false);
  return { goTo, get index() { return current; } };
}
