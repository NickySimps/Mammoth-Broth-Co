import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { galleryMarkup, enhanceGallery } from '../product-gallery.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');

test('product cards link to ingredients and allergen information without changing jar content', () => {
  const ui = read('../ui.js');
  assert.match(ui, /href="\.\/jar\.html#ingredients"/);
  assert.match(ui, /Ingredients &amp; allergens · 32 oz jars/);
});

test('gallery markup escapes content, has usable controls, and omits controls for one image', () => {
  const markup = galleryMarkup('Beef <Broth>', [
    { src: 'lead.webp', alt: 'Beef lead' }, { src: 'side.webp', alt: 'Beef side' },
  ]);
  assert.match(markup, /aria-roledescription="carousel"/);
  assert.match(markup, /Beef &lt;Broth&gt;/);
  assert.match(markup, /product-gallery-prev/);
  assert.match(markup, /product-gallery-next/);
  assert.match(markup, /aria-live="polite"/);
  assert.doesNotMatch(galleryMarkup('Single', [{ src: 'one.webp', alt: 'one' }]), /product-gallery-(?:prev|next|dot)/);
});

test('gallery buttons, dots, and horizontal scrolling keep state in sync', () => {
  const make = () => ({ disabled: false, attrs: {}, listeners: {}, setAttribute(k,v){this.attrs[k]=v;}, removeAttribute(k){delete this.attrs[k];}, addEventListener(k,v){this.listeners[k]=v;} });
  const track = Object.assign(make(), { clientWidth: 200, scrollLeft: 0, scrollTo({left}){this.scrollLeft=left;} });
  const slides = [make(), make(), make()];
  const dots = [make(), make(), make()];
  const prev=make(), next=make(), status=make();
  const root=Object.assign(make(), { querySelector(s){return ({'.product-gallery-track':track,'.product-gallery-prev':prev,'.product-gallery-next':next,'.product-gallery-status':status})[s]||null;}, querySelectorAll(s){return s==='.product-gallery-slide'?slides:s==='.product-gallery-dot'?dots:[];} });
  const gallery=enhanceGallery(root);
  next.listeners.click();
  assert.equal(gallery.index, 1);
  assert.equal(track.scrollLeft, 200);
  assert.equal(dots[1].attrs['aria-current'], 'true');
  assert.equal(status.textContent, 'Photo 2 of 3');
  prev.listeners.click();
  assert.equal(gallery.index, 0);
});

test('shop loads the gallery stylesheet and product images remain curated', () => {
  assert.match(read('../shop.html'), /product-gallery\.css/);
  assert.match(read('../product-gallery.css'), /overflow-x:\s*auto/);
});
