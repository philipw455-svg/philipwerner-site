/* current.motion — tiny dependency-free motion library for this site.
   Primitives: intro curtain, split-text, scroll reveal, scroll-scrub words, parallax, magnetic, smart nav, live wiring. */
(() => {
  const doc = document.documentElement;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fine = matchMedia('(pointer: fine)').matches;
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  // split text into masked words; preserves <em>/<br> by walking text nodes only
  function split(el) {
    let i = 0;
    const walk = node => {
      [...node.childNodes].forEach(n => {
        if (n.nodeType === 3) {
          const frag = document.createDocumentFragment();
          n.textContent.split(/(\s+)/).forEach(part => {
            if (!part) return;
            if (/^\s+$/.test(part)) return frag.append(part);
            const mask = document.createElement('span'); mask.className = 'm-mask';
            const w = document.createElement('span'); w.className = 'm-word'; w.style.setProperty('--i', i++); w.textContent = part;
            mask.append(w); frag.append(mask);
          });
          n.replaceWith(frag);
        } else if (n.nodeType === 1 && n.tagName !== 'BR') walk(n);
      });
    };
    walk(el);
    el.setAttribute('aria-label', el.textContent.replace(/\s+/g, ' ').trim());
  }
  $$('[data-split]').forEach(split);

  // stagger children: give each [data-reveal] child an index
  $$('[data-stagger]').forEach(p => $$('[data-reveal]', p).forEach((c, i) => c.style.setProperty('--i', i)));

  // scroll reveal
  const io = new IntersectionObserver(es => es.forEach(e => {
    if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); }
  }), { rootMargin: '0px 0px -12% 0px' });
  $$('[data-reveal], [data-split]:not([data-split="load"])').forEach(el => io.observe(el));

  // wiring: measure paths so they can draw themselves
  $$('.wiring path').forEach((p, i) => { p.style.setProperty('--len', Math.ceil(p.getTotalLength())); p.style.setProperty('--i', i % 6); });
  $$('.wiring .node').forEach((n, i) => n.style.setProperty('--i', i));

  // light up a node as a pulse leaves it
  if (!reduce) {
    const nodes = $$('.wiring .node');
    $$('.wiring animateMotion').forEach((a, i) => {
      const light = () => { const n = nodes[i % nodes.length]; n.classList.add('lit'); setTimeout(() => n.classList.remove('lit'), 500); };
      a.addEventListener('beginEvent', light); a.addEventListener('repeatEvent', light);
    });
  }

  // intro: curtain fills, lifts, then load-split headlines rise
  const ready = () => {
    doc.classList.add('is-loaded');
    setTimeout(() => {
      doc.classList.add('is-ready');
      $$('[data-split="load"]').forEach(el => el.classList.add('is-in'));
    }, reduce ? 0 : 750);
  };
  document.fonts ? document.fonts.ready.then(ready) : addEventListener('load', ready);
  setTimeout(ready, 2500); // never let a slow font hold the page hostage

  // scroll loop: nav state, parallax, word scrub — one rAF per frame
  const nav = document.querySelector('.nav');

  // menu: a paper sheet built from the header's own links, so every page has it. <dialog> keeps focus inside and closes on Escape.
  const book = nav.querySelector('.pill');
  const bars = '<i></i><i></i><i></i>';
  const open = Object.assign(document.createElement('button'), { type: 'button', className: 'menu-btn', innerHTML: bars });
  open.setAttribute('aria-label', 'Open menu'); open.setAttribute('aria-haspopup', 'dialog');
  const menu = Object.assign(document.createElement('dialog'), { className: 'menu' });
  menu.setAttribute('aria-label', 'Menu');
  menu.innerHTML = `<div class="menu-sheet"><button type="button" class="menu-btn is-x" aria-label="Close menu">${bars}</button>
    <ul>${$$('.nav ul a').map((a, i) => `<li style="--i:${i}"><a href="${a.getAttribute('href')}"><span>${a.innerHTML}</span></a></li>`).join('')}</ul>
    <div class="menu-foot"><a class="pill solid" href="${book.getAttribute('href')}">${book.innerHTML} <span class="arr">→</span></a><a class="menu-tel" href="tel:+18139247091">(813) 924-7091</a></div>
    <img class="me" src="/paper/me.webp" alt="" width="426" height="496"></div>`;
  nav.append(open); document.body.append(menu);
  const shut = () => {
    if (!menu.open || !menu.classList.contains('is-open')) return;
    menu.classList.remove('is-open'); doc.classList.remove('menu-open');
    setTimeout(() => menu.close(), reduce ? 0 : 480);
  };
  open.addEventListener('click', () => {
    if (menu.open) return;
    menu.showModal(); doc.classList.add('menu-open');
    menu.offsetWidth; // settle the start position, so the sheet slides
    menu.classList.add('is-open');
  });
  menu.addEventListener('cancel', e => { e.preventDefault(); shut(); });
  menu.addEventListener('close', () => { menu.classList.remove('is-open'); doc.classList.remove('menu-open'); });
  menu.addEventListener('click', e => { if (e.target.closest('a, .menu-btn')) shut(); });

  const scrub = $$('[data-scrub]').map(el => {
    el.innerHTML = el.textContent.trim().split(/\s+/).map(w => `<span class="w">${w}</span>`).join(' ');
    return { el, words: $$('.w', el) };
  });
  const par = $$('[data-speed]');
  let lastY = scrollY, ticking = false;
  function frame() {
    const y = scrollY, vh = innerHeight;
    nav.classList.toggle('is-scrolled', y > 20);
    nav.classList.toggle('is-hidden', y > lastY && y > vh * .6);
    lastY = y;
    scrub.forEach(({ el, words }) => {
      const r = el.getBoundingClientRect();
      const p = Math.min(1, Math.max(0, (vh * .85 - r.top) / (r.height + vh * .35)));
      const n = Math.round(p * words.length);
      words.forEach((w, i) => w.classList.toggle('on', i < n));
    });
    if (!reduce) par.forEach(el => {
      const r = el.getBoundingClientRect();
      el.style.setProperty('--py', ((r.top + r.height / 2 - vh / 2) * -parseFloat(el.dataset.speed)).toFixed(1) + 'px');
    });
    ticking = false;
  }
  addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(frame); } }, { passive: true });
  addEventListener('resize', frame);
  frame();

  // magnetic buttons (mouse only)
  if (fine && !reduce) $$('[data-magnetic]').forEach(el => {
    el.addEventListener('pointermove', e => {
      const r = el.getBoundingClientRect();
      el.style.setProperty('--mx', ((e.clientX - r.left - r.width / 2) * .3).toFixed(1) + 'px');
      el.style.setProperty('--my', ((e.clientY - r.top - r.height / 2) * .4).toFixed(1) + 'px');
    });
    el.addEventListener('pointerleave', () => { el.style.setProperty('--mx', '0px'); el.style.setProperty('--my', '0px'); });
  });
})();
