/* Video carousel: reads ads/ads.json (newest first, written by the studio's publish.sh) and shows up to 3.
   The front video plays muted while the section is on screen; when it ends the next one comes forward. */
(() => {
  const stage = document.querySelector('[data-reels]');
  if (!stage) return;
  const section = stage.closest('section');
  const track = stage.querySelector('.reels-track');
  const ctl = stage.querySelector('.reels-ctl');
  const dots = stage.querySelector('.reels-dots');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fine = matchMedia('(pointer: fine)').matches;
  let cards = [], cur = 0, sound = false, onScreen = false;

  const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const day = d => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const len = s => `0:${String(s).padStart(2, '0')}`;

  fetch('ads/ads.json', { cache: 'no-cache' })
    .then(r => (r.ok ? r.json() : []))
    .then(list => build(list.slice(0, 3)))
    .catch(() => build([]));

  function build(list) {
    if (!list.length) { section.hidden = true; return; }
    document.querySelectorAll('[data-latest-poster]').forEach(img => { img.src = `ads/${list[0].slug}/poster.jpg`; });
    track.innerHTML = list.map((a, i) => `
      <article class="reel" aria-roledescription="slide" aria-label="${i + 1} of ${list.length}: ${esc(a.title)}">
        <div class="screen">
          <video playsinline muted preload="${i ? 'none' : 'metadata'}" poster="ads/${a.slug}/poster.jpg" src="ads/${a.slug}/preview.mp4"${reduce ? ' controls' : ''}></video>
          ${i === 0 ? '<span class="chip mono">New</span>' : ''}
          <button class="snd mono" type="button" aria-pressed="false">Sound on</button>
          <i class="prog" aria-hidden="true"><b></b></i>
        </div>
        <div class="meta">
          <p class="mono muted">${day(a.date)} · ${len(a.seconds)}</p>
          <h3>${esc(a.title)}</h3>
          <p class="reel-links">${a.blog ? `<a class="repo" href="blog/${a.blog}/">Read the guide →</a>` : ''}${/^https:\/\/(www\.)?(youtube\.com|youtu\.be)\//.test(a.youtube || '') ? `<a class="repo" href="${esc(a.youtube)}" target="_blank" rel="noopener">YouTube ↗</a>` : ''}</p>
        </div>
      </article>`).join('');
    cards = [...track.querySelectorAll('.reel')];
    if (cards.length > 1) {
      ctl.hidden = false;
      dots.innerHTML = cards.map((_, i) => `<button type="button" role="tab" aria-label="Video ${i + 1}"></button>`).join('');
      dots.querySelectorAll('button').forEach((b, i) => b.addEventListener('click', () => go(i, true)));
      ctl.querySelectorAll('[data-dir]').forEach(b => b.addEventListener('click', () => go(cur + +b.dataset.dir, true)));
    }
    cards.forEach((c, i) => wire(c, i));
    track.tabIndex = 0;
    track.addEventListener('keydown', e => {
      if (e.key === 'ArrowRight') go(cur + 1, true);
      if (e.key === 'ArrowLeft') go(cur - 1, true);
    });
    let x0 = null;
    track.addEventListener('pointerdown', e => { x0 = e.clientX; });
    track.addEventListener('pointerup', e => {
      if (x0 !== null && Math.abs(e.clientX - x0) > 40) go(cur + (e.clientX < x0 ? 1 : -1), true);
      x0 = null;
    });
    new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; sync(); }, { threshold: 0.35 }).observe(stage);
    go(0);
  }

  function wire(card, i) {
    const v = card.querySelector('video');
    const bar = card.querySelector('.prog b');
    const snd = card.querySelector('.snd');
    card.addEventListener('click', e => {
      if (i !== cur) { e.preventDefault(); go(i, true); return; }
      if (e.target === v && !reduce) v.paused ? v.play().catch(() => {}) : v.pause();
    });
    snd.addEventListener('click', e => {
      e.stopPropagation();
      sound = !sound;
      cards.forEach(c => {
        const b = c.querySelector('.snd');
        b.setAttribute('aria-pressed', sound);
        b.textContent = sound ? 'Sound off' : 'Sound on';
      });
      v.muted = !sound;
      if (v.paused) v.play().catch(() => {});
    });
    v.addEventListener('timeupdate', () => bar.style.setProperty('--p', v.duration ? v.currentTime / v.duration : 0));
    v.addEventListener('ended', () => {
      if (cards.length > 1) go(cur + 1);
      else { v.currentTime = 0; if (!reduce) v.play().catch(() => {}); }
    });
    if (fine && !reduce) {
      const s = card.querySelector('.screen');
      s.addEventListener('pointermove', e => {
        if (i !== cur) return;
        const r = s.getBoundingClientRect();
        s.style.setProperty('--ry', `${((e.clientX - r.left) / r.width - 0.5) * 10}deg`);
        s.style.setProperty('--rx', `${((e.clientY - r.top) / r.height - 0.5) * -10}deg`);
      });
      s.addEventListener('pointerleave', () => { s.style.removeProperty('--rx'); s.style.removeProperty('--ry'); });
    }
  }

  function go(i, user) {
    const n = cards.length;
    cur = (i + n) % n;
    cards.forEach((c, k) => {
      const o = k - cur;
      c.style.setProperty('--o', o);
      c.style.setProperty('--a', Math.abs(o));
      c.classList.toggle('is-on', o === 0);
      c.setAttribute('aria-hidden', o !== 0);
      c.querySelectorAll('button, a').forEach(el => (el.tabIndex = o === 0 ? 0 : -1));
    });
    dots.querySelectorAll('button').forEach((b, k) => b.setAttribute('aria-selected', k === cur));
    const v = cards[cur].querySelector('video');
    v.muted = !sound;
    if (user && v.currentTime > v.duration - 0.5) v.currentTime = 0;
    sync();
  }

  function sync() {
    cards.forEach((c, k) => {
      const v = c.querySelector('video');
      if (k === cur && onScreen && !reduce) v.play().catch(() => {});
      else v.pause();
    });
  }
})();
