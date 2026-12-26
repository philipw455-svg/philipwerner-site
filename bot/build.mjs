// Static blog builder: content/posts/*.json -> blog/<slug>/index.html, blog/index.html, sitemap.xml, feed.xml.
// Zero dependencies. Deterministic: same posts in, same bytes out.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const SITE = 'https://philipwerner.online';
const PHONE_TEL = 'tel:+18139247091';
const PHONE_TXT = '(813) 924-7091';
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ---------- escaping ----------
export const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
// keep existing entities, escape everything else that could open markup
const escText = s => s.replace(/&(?!(#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);)/gi, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// JSON inside <script>: "<" can't close the tag once escaped
const jsonLd = obj => `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, '\\u003c')}</script>`;

// ---------- sanitizer ----------
const ALLOWED = new Set(['h2', 'h3', 'p', 'ul', 'ol', 'li', 'strong', 'em', 'a', 'blockquote']);
const DROP_WITH_CONTENT = /<(script|style|iframe|object|embed|noscript|template|svg|math|textarea|title|head|select|option)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;

export function sanitize(html) {
  let s = String(html);
  for (let prev; prev !== s;) { prev = s; s = s.replace(DROP_WITH_CONTENT, '').replace(/<!--[\s\S]*?-->/g, ''); }
  const out = [];
  let openA = 0, last = 0;
  const tagRe = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b([^<>]*)>/g;
  for (let m; (m = tagRe.exec(s));) {
    out.push(escText(s.slice(last, m.index)));
    last = tagRe.lastIndex;
    const [, close, rawName, attrs] = m;
    const name = rawName.toLowerCase();
    if (!ALLOWED.has(name)) continue;
    if (name === 'a') {
      if (close) { if (openA > 0) { openA--; out.push('</a>'); } continue; }
      const h = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(attrs);
      const href = h ? (h[1] ?? h[2] ?? h[3]).trim() : '';
      // literal prefix check: entity-encoded or whitespace-padded schemes can't pass; "//host" is not internal
      if (!/^https:\/\/[^\s]/i.test(href) && !/^\/(?!\/)/.test(href)) continue;
      openA++;
      out.push(href.startsWith('/') ? `<a href="${esc(href)}">` : `<a href="${esc(href)}" rel="noopener">`);
      continue;
    }
    out.push(close ? `</${name}>` : `<${name}>`);
  }
  out.push(escText(s.slice(last)));
  while (openA-- > 0) out.push('</a>');
  return out.join('');
}

// ---------- loading + validation ----------
const STR_FIELDS = ['slug', 'title', 'description', 'date', 'keyword', 'area', 'industry', 'body_html'];

export function validate(p) {
  const errs = [];
  if (!p || typeof p !== 'object' || Array.isArray(p)) return ['not a JSON object'];
  for (const k of STR_FIELDS) if (typeof p[k] !== 'string' || !p[k].trim()) errs.push(`missing ${k}`);
  if (typeof p.slug === 'string' && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(p.slug)) errs.push('slug must be kebab-case');
  if (typeof p.date === 'string' && (!/^\d{4}-\d{2}-\d{2}$/.test(p.date) || isNaN(Date.parse(p.date)))) errs.push('date must be YYYY-MM-DD');
  if (!Number.isInteger(p.reading_minutes) || p.reading_minutes < 1) errs.push('reading_minutes must be a positive integer');
  if (p.faq !== undefined && (!Array.isArray(p.faq) || p.faq.some(f => typeof f?.q !== 'string' || typeof f?.a !== 'string'))) errs.push('faq must be [{q,a}]');
  return errs;
}

export function loadPosts(root = REPO_ROOT) {
  const dir = path.join(root, 'content', 'posts');
  if (!fs.existsSync(dir)) return [];
  const posts = [], seen = new Set();
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort()) {
    let p;
    try { p = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')); }
    catch (e) { console.warn(`skip ${file}: invalid JSON (${e.message})`); continue; }
    const errs = validate(p);
    if (errs.length) { console.warn(`skip ${file}: ${errs.join(', ')}`); continue; }
    if (seen.has(p.slug)) { console.warn(`skip ${file}: duplicate slug ${p.slug}`); continue; }
    seen.add(p.slug);
    posts.push({ ...p, faq: p.faq || [] });
  }
  // newest first, slug breaks ties so order never depends on the filesystem
  return posts.sort((a, b) => b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug));
}

// ---------- ads (written by the "service ads" studio's publish.sh) ----------
const norm = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
const YT = /^https:\/\/(www\.)?(youtube\.com|youtu\.be)\/[\w\-/?=&.]+$/;
export function loadAds(root = REPO_ROOT) {
  const f = path.join(root, 'ads', 'ads.json');
  if (!fs.existsSync(f)) return [];
  try {
    const ads = JSON.parse(fs.readFileSync(f, 'utf8'));
    return Array.isArray(ads) ? ads.filter(a => a && /^[a-z0-9-]+$/.test(a.slug) && /^\d{4}-\d{2}-\d{2}$/.test(a.date)) : [];
  } catch (e) { console.warn(`skip ads/ads.json: ${e.message}`); return []; }
}
// each ad's blog_keyword names a post keyword (bot/topics.json): that post gets the video, the ad gets the post's slug
export const adFor = (p, ads) => ads.find(a => a.blog_keyword && norm(a.blog_keyword) === norm(p.keyword));

function videoBlock(ad) {
  const yt = YT.test(ad.youtube || '') ? `<a class="repo" href="${esc(ad.youtube)}" target="_blank" rel="noopener">Watch on YouTube ↗</a>` : '';
  return `
    <aside class="post-video" aria-label="Video version of this post" data-reveal>
      <p class="mono muted">The ${ad.seconds || 25}-second version</p>
      <div class="screen"><video controls playsinline preload="none" poster="/ads/${ad.slug}/poster.jpg" src="/ads/${ad.slug}/preview.mp4"></video></div>
      <a class="pill solid" href="sms:+18139247091?&amp;body=Hi%20Philip%2C%20the%20task%20I%20hate%20is%3A%20">Text me the task <span class="arr">→</span></a>
      ${yt}
    </aside>`;
}
const videoLd = ad => ({
  '@context': 'https://schema.org', '@type': 'VideoObject', name: ad.title, description: `${ad.hook}. A short video from Philip Werner in Omaha.`,
  thumbnailUrl: `${SITE}/ads/${ad.slug}/poster.jpg`, contentUrl: `${SITE}/ads/${ad.slug}/full.mp4`,
  uploadDate: ad.date, duration: `PT${ad.seconds || 25}S`,
});

// ---------- templates ----------
const fmtDate = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
const rfc822 = d => new Date(d + 'T12:00:00Z').toUTCString();
const postUrl = p => `${SITE}/blog/${p.slug}/`;

function head({ title, description, url, type, ld }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#080B10">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:type" content="${type}">
<meta property="og:site_name" content="Philip Werner">
<meta name="twitter:card" content="summary_large_image">
<meta property="og:image" content="https://philipwerner.online/og.jpg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Philip Werner: Your tools already work. I make them work together. Omaha, Nebraska.">
<meta name="twitter:image" content="https://philipwerner.online/og.jpg">
<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="alternate" type="application/rss+xml" title="Philip Werner blog" href="/feed.xml">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400&family=Schibsted+Grotesk:wght@400;500;600&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/theme.css">
<link rel="stylesheet" href="/motion.css">
${ld.map(jsonLd).join('\n')}
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="nav">
  <a class="logo" href="/" aria-label="Philip, home"><b></b>Philip Werner</a>
  <nav aria-label="Main">
    <ul>
      <li><a href="/#connect">What I connect</a></li>
      <li><a href="/#proof">What I've built</a></li>
      <li><a href="/#process">How it works</a></li>
      <li><a href="/blog/">Blog</a></li>
    </ul>
  </nav>
  <a class="pill" href="/#contact" data-magnetic>Book a walkthrough</a>
</header>
<main id="main">
`;
}

const foot = `</main>
<footer class="dark">
  <div class="wrap mono muted">
    <span>Philip Werner · AI, automation &amp; custom software for local businesses · Omaha, NE · <a href="${PHONE_TEL}">${PHONE_TXT}</a></span>
    <span><a href="/blog/">Blog</a> · <a href="/feed.xml">RSS</a> · © 2026</span>
  </div>
</footer>
<script src="/motion.js"></script>
</body>
</html>
`;

const card = (p, i) => `<li class="post-card" data-reveal style="--i:${i}">
      <a href="/blog/${p.slug}/">
        <p class="mono muted"><time datetime="${p.date}">${fmtDate(p.date)}</time> · ${esc(p.area)}</p>
        <h3>${esc(p.title)}</h3>
        <p class="desc">${esc(p.description)}</p>
        <span class="ic" aria-hidden="true">→</span><span class="line"></span>
      </a>
    </li>`;

const crumbs = items => ({
  '@context': 'https://schema.org', '@type': 'BreadcrumbList',
  itemListElement: items.map(([name, item], i) => ({ '@type': 'ListItem', position: i + 1, name, item })),
});

export function renderPost(p, all, ad) {
  const url = postUrl(p);
  const more = all.filter(o => o.slug !== p.slug).slice(0, 3);
  const ld = [
    {
      '@context': 'https://schema.org', '@type': 'BlogPosting',
      headline: p.title, description: p.description, datePublished: p.date, dateModified: p.date,
      mainEntityOfPage: url, url, keywords: p.keyword, inLanguage: 'en-US',
      author: { '@type': 'Person', name: 'Philip Werner', url: `${SITE}/` },
      publisher: { '@type': 'Organization', name: 'Philip Werner', url: `${SITE}/` },
      contentLocation: { '@type': 'Place', name: `${p.area}, Nebraska area` },
    },
    crumbs([['Home', `${SITE}/`], ['Blog', `${SITE}/blog/`], [p.title, url]]),
  ];
  if (ad) ld.push(videoLd(ad));
  if (p.faq.length) ld.push({
    '@context': 'https://schema.org', '@type': 'FAQPage',
    mainEntity: p.faq.map(f => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
  });

  return head({ title: `${p.title} | Philip Werner`, description: p.description, url, type: 'article', ld }) + `
<article class="post">
  <header class="post-head wrap">
    <nav class="crumbs mono muted" aria-label="Breadcrumb" data-reveal><a href="/">Home</a> / <a href="/blog/">Blog</a></nav>
    <p class="mono muted" data-reveal style="--i:1"><time datetime="${p.date}">${fmtDate(p.date)}</time> · ${esc(p.area)} · ${esc(p.industry)} · ${p.reading_minutes} min read</p>
    <h1 data-split="load">${esc(p.title)}</h1>
    <p class="lede" data-reveal style="--i:2">${esc(p.description)}</p>
  </header>

  <div class="wrap post-body${ad ? ' has-video' : ''}">${ad ? videoBlock(ad) : ''}<div class="prose" data-reveal>
${sanitize(p.body_html)}
  </div></div>
${p.faq.length ? `
  <section class="post-faq wrap" aria-labelledby="faq-h"><div class="col">
    <h2 id="faq-h" class="mono eyebrow muted">Questions owners ask</h2>
    <div data-reveal>
${p.faq.map(f => `      <details><summary>${esc(f.q)}<i aria-hidden="true"></i></summary><div class="a"><div><p>${esc(f.a)}</p></div></div></details>`).join('\n')}
    </div>
  </div></section>` : ''}
</article>

<section class="band dark contact post-cta">
  <div class="glow" aria-hidden="true"></div>
  <div class="wrap">
    <p class="mono eyebrow muted" data-reveal>Omaha · Council Bluffs · Bellevue · Papillion</p>
    <h2 class="h2" data-split>Want this running in your business?</h2>
    <p class="muted" data-reveal style="margin-top:24px;max-width:32em">I'll come by for a free 30-minute walkthrough and show you what's worth connecting first.</p>
    <div class="ctas" data-reveal>
      <a class="pill solid" href="/#contact" data-magnetic>Book a free walkthrough <span class="arr">→</span></a>
      <a class="pill" href="${PHONE_TEL}">Call or text ${PHONE_TXT}</a>
    </div>
  </div>
</section>
${more.length ? `
<section class="band more-posts">
  <div class="wrap">
    <p class="mono eyebrow muted" data-reveal>More posts</p>
    <ul class="post-list" data-stagger>
    ${more.map(card).join('\n    ')}
    </ul>
  </div>
</section>
` : ''}` + foot;
}

export function renderIndex(posts) {
  const url = `${SITE}/blog/`;
  const description = 'Plain-English notes on using AI to answer calls, follow up on quotes, book jobs and keep the books for small businesses in Omaha and the metro.';
  const ld = [
    { '@context': 'https://schema.org', '@type': 'Blog', name: 'Philip Werner blog', url, description,
      author: { '@type': 'Person', name: 'Philip Werner' }, publisher: { '@type': 'Organization', name: 'Philip Werner' } },
    crumbs([['Home', `${SITE}/`], ['Blog', url]]),
  ];
  return head({ title: 'AI for Omaha businesses: the blog | Philip Werner', description, url, type: 'website', ld }) + `
<section class="blog-head wrap">
  <p class="mono eyebrow muted" data-reveal>The blog · Omaha, Nebraska</p>
  <h1 data-split="load">AI for Omaha businesses, <em>in plain English.</em></h1>
  <p class="lede" data-reveal style="--i:2">${esc(description)}</p>
</section>
<section class="band blog-list">
  <div class="wrap">
${posts.length
    ? `    <ul class="post-list" data-stagger>
    ${posts.map(card).join('\n    ')}
    </ul>`
    : `    <p class="empty muted" data-reveal>New posts are on the way. In the meantime, <a href="/#contact">book a free walkthrough</a>.</p>`}
  </div>
</section>
` + foot;
}

// standalone pages kept by hand, with the date each last changed
const PAGES = [['/edgeboard/', '2026-12-26']];

export function renderSitemap(posts) {
  const newest = posts[0]?.date;
  const u = (loc, lastmod) => `  <url><loc>${esc(loc)}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}</url>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${[u(`${SITE}/`, newest), u(`${SITE}/blog/`, newest), ...PAGES.map(([p, d]) => u(`${SITE}${p}`, d)), ...posts.map(p => u(postUrl(p), p.date))].join('\n')}
</urlset>
`;
}

export function renderFeed(posts) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
  <title>Philip Werner blog</title>
  <link>${SITE}/blog/</link>
  <atom:link href="${SITE}/feed.xml" rel="self" type="application/rss+xml"/>
  <description>AI, automation and custom software for Omaha small businesses, in plain English.</description>
  <language>en-us</language>
${posts[0] ? `  <lastBuildDate>${rfc822(posts[0].date)}</lastBuildDate>\n` : ''}${posts.map(p => `  <item>
    <title>${esc(p.title)}</title>
    <link>${postUrl(p)}</link>
    <guid isPermaLink="true">${postUrl(p)}</guid>
    <pubDate>${rfc822(p.date)}</pubDate>
    <description>${esc(p.description)}</description>
  </item>`).join('\n')}${posts.length ? '\n' : ''}</channel>
</rss>
`;
}

// ---------- build ----------
export function build(root = REPO_ROOT) {
  const posts = loadPosts(root);
  const blog = path.join(root, 'blog');
  fs.mkdirSync(blog, { recursive: true });
  // blog/ is generated: drop pages whose post no longer exists
  const keep = new Set(posts.map(p => p.slug));
  for (const d of fs.readdirSync(blog, { withFileTypes: true }))
    if (d.isDirectory() && !keep.has(d.name) && fs.existsSync(path.join(blog, d.name, 'index.html')))
      fs.rmSync(path.join(blog, d.name), { recursive: true });
  const ads = loadAds(root);
  for (const p of posts) {
    fs.mkdirSync(path.join(blog, p.slug), { recursive: true });
    fs.writeFileSync(path.join(blog, p.slug, 'index.html'), renderPost(p, posts, adFor(p, ads)));
  }
  // tell each ad which post it links to, so the home-page carousel can link back
  if (ads.length) {
    const f = path.join(root, 'ads', 'ads.json'), before = fs.readFileSync(f, 'utf8');
    const all = JSON.parse(before);
    for (const a of all) { const p = posts.find(q => a.blog_keyword && norm(a.blog_keyword) === norm(q.keyword)); a.blog = p ? p.slug : ''; }
    const after = JSON.stringify(all, null, 2);
    if (after !== before) fs.writeFileSync(f, after);
  }
  fs.writeFileSync(path.join(blog, 'index.html'), renderIndex(posts));
  fs.writeFileSync(path.join(root, 'sitemap.xml'), renderSitemap(posts));
  fs.writeFileSync(path.join(root, 'feed.xml'), renderFeed(posts));
  console.log(`built ${posts.length} post(s) into ${root}`);
  return posts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) build();
