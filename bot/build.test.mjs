import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sanitize, build, validate } from './build.mjs';

test('sanitizer strips scripts, handlers, bad hrefs and unknown tags', () => {
  const dirty = `<h2 class="x" onclick="evil()">Hi</h2>
<script>alert(1)</script><SCRIPT src=//x></SCRIPT><scr<script>x</script>ipt>alert(2)</script>
<img src=x onerror="alert(3)"><iframe src="https://evil"></iframe><style>body{}</style>
<p style="color:red" onmouseover=alert(4)>ok <a href="javascript:alert(5)">js</a> <a href=" JaVaScRiPt:alert(6)">js2</a>
<a href="&#106;avascript:alert(7)">ent</a> <a href="//evil.com">pr</a> <a href="data:text/html,x">data</a>
<a href="https://good.example/x" onclick="x()" target="_blank">good</a> <a href='/blog/'>int</a></p>
<!-- <script>alert(8)</script> --><svg onload=alert(9)><circle/></svg><div>div text</div>`;
  const out = sanitize(dirty);
  for (const bad of [/<script/i, /onerror|onclick|onmouseover|onload/i, /javascript:/i, /<img|<iframe|<style|<svg|<div/i, /style=/i, /class=/i, /href="\/\/evil/, /data:text/, /target=/, /alert\(\d\)<\/script/])
    assert.doesNotMatch(out, bad, `found ${bad} in: ${out}`);
  assert.match(out, /<h2>Hi<\/h2>/);
  assert.match(out, /<a href="https:\/\/good\.example\/x" rel="noopener">good<\/a>/);
  assert.match(out, /<a href="\/blog\/">int<\/a>/);
  assert.match(out, /div text/);
  // every surviving tag is on the allowlist
  for (const [, name] of out.matchAll(/<\/?([a-z0-9]+)/gi))
    assert.ok(['h2', 'h3', 'p', 'ul', 'ol', 'li', 'strong', 'em', 'a', 'blockquote'].includes(name.toLowerCase()), name);
});

test('validate rejects unsafe slugs and missing fields', () => {
  assert.ok(validate({}).length > 0);
  assert.ok(validate({ slug: '../etc', title: 't', description: 'd', date: '2026-01-01', keyword: 'k', area: 'a', industry: 'i', reading_minutes: 3, body_html: '<p>x</p>' }).some(e => e.includes('slug')));
});

test('build renders a fixture post into a temp root', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'blog-build-'));
  try {
    const posts = path.join(root, 'content', 'posts');
    fs.mkdirSync(posts, { recursive: true });
    fs.writeFileSync(path.join(posts, 'test-post.json'), JSON.stringify({
      slug: 'test-post', title: 'Missed calls & <you>', description: 'A test post.', date: '2026-03-02',
      keyword: 'missed calls omaha', area: 'Omaha', industry: 'HVAC', reading_minutes: 5,
      body_html: '<h2>Step one</h2><p>Text <script>alert(1)</script></p>',
      faq: [{ q: 'Is it <safe>?', a: 'Yes & no.' }],
    }));
    fs.writeFileSync(path.join(posts, 'broken.json'), '{ not json');
    fs.mkdirSync(path.join(root, 'blog', 'stale-post'), { recursive: true });
    fs.writeFileSync(path.join(root, 'blog', 'stale-post', 'index.html'), 'old');

    build(root);
    const html = fs.readFileSync(path.join(root, 'blog', 'test-post', 'index.html'), 'utf8');
    assert.match(html, /<title>Missed calls &amp; &lt;you&gt; \| Philip Werner<\/title>/);
    assert.match(html, /<link rel="canonical" href="https:\/\/philipwerner\.online\/blog\/test-post\/">/);
    assert.match(html, /"@type":"BlogPosting"/);
    assert.match(html, /"@type":"FAQPage"/);
    assert.match(html, /"@type":"BreadcrumbList"/);
    assert.match(html, /tel:\+18139247091/);
    assert.match(html, /href="\/#contact"/);
    assert.match(html, /Is it &lt;safe&gt;\?/);
    assert.doesNotMatch(html, /<script>alert/);
    assert.equal(html.match(/<\/script>/g).length, html.match(/<script/g).length);
    assert.ok(!fs.existsSync(path.join(root, 'blog', 'stale-post')), 'stale page removed');

    const index = fs.readFileSync(path.join(root, 'blog', 'index.html'), 'utf8');
    assert.match(index, /href="\/blog\/test-post\/"/);
    assert.match(fs.readFileSync(path.join(root, 'sitemap.xml'), 'utf8'), /<loc>https:\/\/philipwerner\.online\/blog\/test-post\/<\/loc><lastmod>2026-03-02<\/lastmod>/);
    assert.match(fs.readFileSync(path.join(root, 'feed.xml'), 'utf8'), /<rss version="2\.0"[\s\S]*<item>[\s\S]*test-post/);

    // idempotent: a second build writes identical bytes
    const before = html + index;
    build(root);
    assert.equal(fs.readFileSync(path.join(root, 'blog', 'test-post', 'index.html'), 'utf8') + fs.readFileSync(path.join(root, 'blog', 'index.html'), 'utf8'), before);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('build with zero posts still writes index, sitemap and feed', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'blog-empty-'));
  try {
    build(root);
    assert.match(fs.readFileSync(path.join(root, 'blog', 'index.html'), 'utf8'), /class="empty/);
    assert.match(fs.readFileSync(path.join(root, 'sitemap.xml'), 'utf8'), /<urlset[\s\S]*<loc>https:\/\/philipwerner\.online\/blog\/<\/loc>/);
    assert.match(fs.readFileSync(path.join(root, 'feed.xml'), 'utf8'), /<channel>[\s\S]*<\/channel>/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('an ad links to the post whose keyword it names, both ways', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'blog-ads-'));
  try {
    fs.mkdirSync(path.join(root, 'content', 'posts'), { recursive: true });
    fs.mkdirSync(path.join(root, 'ads'), { recursive: true });
    const post = { slug: 'p1', title: 'T', description: 'D', date: '2026-03-02', keyword: 'Missed Calls  Omaha', area: 'Omaha', industry: 'HVAC', reading_minutes: 3, body_html: '<p>x</p>' };
    fs.writeFileSync(path.join(root, 'content', 'posts', 'p1.json'), JSON.stringify(post));
    fs.writeFileSync(path.join(root, 'ads', 'ads.json'), JSON.stringify([
      { slug: 'ad-one', title: 'Ad <one>', hook: 'H', date: '2026-03-03', seconds: 25, blog_keyword: 'missed calls omaha', youtube: 'javascript:alert(1)' },
      { slug: 'ad-two', title: 'Two', hook: 'H', date: '2026-03-04', seconds: 25, blog_keyword: 'no such post' },
    ]));
    build(root);
    const html = fs.readFileSync(path.join(root, 'blog', 'p1', 'index.html'), 'utf8');
    assert.match(html, /src="\/ads\/ad-one\/preview\.mp4"/);
    assert.match(html, /"@type":"VideoObject"/);
    assert.doesNotMatch(html, /javascript:/);
    const ads = JSON.parse(fs.readFileSync(path.join(root, 'ads', 'ads.json'), 'utf8'));
    assert.equal(ads[0].blog, 'p1');
    assert.equal(ads[1].blog, '');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
