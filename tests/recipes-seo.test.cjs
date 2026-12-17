const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');

test('home, story, and jar-care pages lead visitors to original recipes', () => {
  assert.match(read('index.html'), /recipes\.html#main-content/);
  assert.match(read('index.html'), /small-batch broth.*recipes/i);
  assert.match(read('about.html'), /recipes\.html#main-content/);
  assert.match(read('jar.html'), /recipes\.html#main-content/);
});

test('recipe guide has three distinct practical recipes and shopping links for every broth', () => {
  const html = read('recipes.html');
  for (const recipe of ['Beef broth barley bowls', 'Chicken ginger noodle soup', 'Mushroom broth miso rice']) {
    assert.ok(html.includes(`<h3>${recipe}</h3>`), `missing ${recipe}`);
    assert.match(html, /href="\.\/shop\.html#products-section"/);
  }
  assert.equal((html.match(/href="\.\/shop\.html#products-section"/g) || []).length, 4);
  assert.match(html, /Jacksonville|market schedule/i);
  assert.match(html, /pickup is confirmed only after the order is accepted/i);
  assert.match(html, /use within 7 days after thawing/i);
  assert.match(html, /jar label/i);
  assert.doesNotMatch(html, /customer review|testimonial|clinically proven|cures?/i);
});

test('robots and sitemap publish the recipes entry with the site canonical convention', () => {
  assert.match(read('robots.txt'), /^User-agent: \*/m);
  assert.match(read('robots.txt'), /Sitemap: https:\/\/mammothbroth\.com\/sitemap\.xml/);
  const xml = read('sitemap.xml');
  assert.match(xml, /<loc>https:\/\/mammothbroth\.com\/recipes<\/loc>/);
  for (const page of ['/', '/about', '/jar', '/recipes']) assert.ok(xml.includes(`<loc>https://mammothbroth.com${page}</loc>`));
});
