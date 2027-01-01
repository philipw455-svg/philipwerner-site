/* Home page: the red marker wires, the tool sketch pad and the clothesline. No dependencies. */
{
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const narrow = matchMedia('(max-width: 1000px)');
  const NS = 'http://www.w3.org/2000/svg';

  // ---------- wires: one bezier from data-wire-from to this element, leaving and arriving at the named sides ----------
  const DIR = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] };
  const boards = new Map();
  const at = (el, side, o) => {
    const r = el.getBoundingClientRect(), [dx, dy] = DIR[side] || [0, 0];
    // paper has a torn edge: run the wire under it, and plug side wires into the picked row
    const tuck = el.matches('.sheet, .slip, .job-list dl, #lead') ? 14 : 0;
    const row = dx ? el.querySelector('input:checked')?.closest('label')?.getBoundingClientRect() : null;
    return [r.left - o.left + r.width / 2 * (1 + dx) - dx * tuck, (row ? row.top + row.height / 2 : r.top + r.height / 2 * (1 + dy)) - o.top - dy * tuck];
  };
  function draw(board) {
    const o = board.getBoundingClientRect(), { links } = boards.get(board);
    for (const { a, b, path, as } of links) {
      const plan = as ? (narrow.matches ? 'none' : as) : (narrow.matches && b.dataset.wireSm) || b.dataset.wire;
      if (plan === 'none') { path.removeAttribute('d'); continue; }
      // "slack": a cable with one loop in it. "lane": down an empty lane, straight to b
      if (plan === 'slack') {
        // the loop keeps one size; any extra height is straight cable above it
        const p = at(a, 'bottom', o), q = at(b, 'top', o), h = Math.min(q[1] - p[1], 270), x = p[0] + 1.15 * h, y = q[1] - h;
        path.setAttribute('d', h < 110 ? `M${p}L${q}` : `M${p}V${y}C${p[0]} ${y + .95 * h} ${x} ${y + h} ${x} ${y + .55 * h}C${x} ${y + .12 * h} ${q[0]} ${y + .12 * h} ${q}`); continue;
      }
      if (plan === 'lane') { const p = at(a, 'bottom', o), q = at(b, 'top', o), y = p[1]; path.setAttribute('d', `M${p}C${p[0]} ${y + 90} ${q[0]} ${y + 50} ${q[0]} ${y + 140}V${q[1]}`); continue; }
      if (plan === 'auto') { const p = at(a, '', o), q = at(b, '', o); path.setAttribute('d', `M${p}Q${(p[0] + q[0]) / 2 + (q[1] - p[1]) * .12} ${(p[1] + q[1]) / 2 - (q[0] - p[0]) * .12} ${q}`); continue; }
      // "drop": straight down from a, landing on b wherever that is
      const drop = plan === 'drop', [s, t] = drop ? ['bottom', 'top'] : plan.split(' '), p = at(a, s, o), q = at(b, t, o);
      if (drop) { const r = b.getBoundingClientRect(); q[0] = Math.min(r.right - o.left - 30, Math.max(r.left - o.left + 30, p[0] + 10)); }
      const pull = Math.max(30, Math.hypot(q[0] - p[0], q[1] - p[1]) * (s === t ? .3 : .5));
      path.setAttribute('d', `M${p}C${p[0] + DIR[s][0] * pull} ${p[1] + DIR[s][1] * pull} ${q[0] + DIR[t][0] * pull} ${q[1] + DIR[t][1] * pull} ${q}`);
    }
  }
  // a yellow bead runs the length of each path in turn
  function run(board, done) {
    const b = boards.get(board); if (calm || !b) return done?.();
    const id = (b.run = (b.run || 0) + 1), dot = b.dot;
    const ls = b.links.filter(l => l.path.hasAttribute('d') && l.b.dataset.wire !== 'lane');
    let i = 0, t0 = 0;
    const step = t => {
      if (b.run !== id) return;
      t0 ||= t;
      const path = ls[i]?.path;
      if (!path) { dot.remove(); return done?.(); }
      const k = Math.min(1, (t - t0) / 480), e = k < .5 ? 2 * k * k : 1 - (2 - 2 * k) ** 2 / 2, pt = path.getPointAtLength(e * path.getTotalLength());
      dot.setAttribute('cx', pt.x); dot.setAttribute('cy', pt.y);
      if (!dot.isConnected) b.svg.append(dot);
      if (k === 1) { i++; t0 = 0; }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  $$('[data-wires]').forEach(board => {
    const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('class', 'wires'); svg.setAttribute('aria-hidden', 'true');
    const links = $$('[data-wire-from]', board).map((b, i) => {
      const path = document.createElementNS(NS, 'path'); path.setAttribute('pathLength', 1); path.style.setProperty('--i', i); svg.append(path);
      return { a: $(b.dataset.wireFrom), b, path };
    });
    const dot = document.createElementNS(NS, 'circle'); dot.setAttribute('r', 9);
    board.prepend(svg); boards.set(board, { svg, links, dot });
    new ResizeObserver(() => draw(board)).observe(board);
  });
  document.fonts?.ready.then(() => boards.forEach((_, b) => draw(b)));
  const seen = new IntersectionObserver(es => es.forEach(e => {
    if (!e.isIntersecting) return;
    seen.unobserve(e.target); draw(e.target); boards.get(e.target).svg.classList.add('on');
  }), { rootMargin: '0px 0px -25% 0px' });
  boards.forEach((_, b) => seen.observe(b));

  // job list: the open job's answer is a sheet on the right, and one wire runs from its name to the sheet
  const list = $('.job-list'), jb = boards.get(list);
  const mk = () => { const p = document.createElementNS(NS, 'path'); p.setAttribute('pathLength', 1); jb.svg.append(p); return p; };
  const fall = mk(), plugIn = mk();
  const plug = () => {
    const d = $('details[open]', list);
    if (!d) { jb.links = []; fall.removeAttribute('d'); plugIn.removeAttribute('d'); return; }
    const dl = $('dl', d);
    dl.style.setProperty('--y', Math.max(0, Math.min(d.offsetTop - 40, list.offsetHeight - dl.offsetHeight)) + 'px');
    jb.links = [{ a: $('#k-slip'), b: dl, path: fall, as: 'drop' }, { a: $('summary', d), b: dl, path: plugIn, as: 'right left' }];
    draw(list);
  };
  list.addEventListener('toggle', plug, true); addEventListener('resize', plug); document.fonts?.ready.then(plug); plug();
  // on wide screens one job always stays open, so the sheet never disappears
  list.addEventListener('click', e => { const s = e.target.closest('summary'); if (s && !narrow.matches && s.parentElement.open) e.preventDefault(); });

  // opening: the chip lands, the wire reaches the button, the bead arrives and the button lights once
  const open = $('#top'), go = $('#go');
  const light = () => { go.classList.remove('go-on'); void go.offsetWidth; go.classList.add('go-on'); };
  if (!calm) {
    setTimeout(() => run(open, light), 2300);
    if (matchMedia('(pointer: fine)').matches) open.addEventListener('pointermove', e => open.style.setProperty('--lx', (e.clientX / innerWidth * 2 - 1).toFixed(2)));
  }

  // ---------- sketch pad ----------
  // [label, words in the sentence]; slips[read][do] holds the sample
  const KIT = [
    { when: ['We miss a call', 'we miss a call'],
      read: [['Our calendar'], ['Our price sheet'], ['Our service area']],
      do: [['Texts the caller back', 'Text to the caller'], ['Books the caller a time', 'Note to you'], ['Leaves me a note', 'Note to you']],
      slips: [
        ['Sorry we missed you. We have an opening tomorrow at 10:15. Want it?', 'Booked for tomorrow at 10:15. You had that hour open, and the caller said yes by text.', 'Missed call at 6:02pm. They want someone this week, and Thursday afternoon is open.'],
        ['Sorry we missed you. Is this about a repair or an install? I can send the price for either.', 'Booked for Thursday at 1:00. It\'s a tune-up, at the price on your sheet.', 'Missed call at 6:02pm. They asked about an install. That\'s on page 2 of your price sheet.'],
        ['Sorry we missed you. What\'s your zip code? I\'ll check that we cover it and set a time.', 'Booked for Friday at 9:00. The address is in Papillion, inside your area.', 'Missed call at 6:02pm from Bellevue. That\'s inside your area.']] },
    { when: ['An email comes in', 'an email comes in'],
      read: [['Our past replies'], ['Our price sheet'], ['Our calendar']],
      do: [['Drafts a reply', 'Email draft, waiting for your OK'], ['Drafts a quote', 'Quote draft, waiting for your OK'], ['Flags the urgent ones', 'Note to you']],
      slips: [
        ['Thanks for asking. Yes, we do weekend jobs. Would this Saturday or next Saturday work better?', 'This matches the job you quoted in March, so I used the same scope. Please check the total.', 'One email needs you today. A repeat customer asked twice about a leak.'],
        ['Thanks for asking. Yes, we do that job. I\'ve attached the price.', 'This quote has two items from your price sheet, plus the trip charge. Please check the total.', 'Two emails ask for prices you don\'t list yet. The rest can wait.'],
        ['Thanks for asking. We can come Tuesday at 2:00 or Wednesday at 9:00. Which suits you?', 'This quote covers one visit, Tuesday at 2:00. I\'m holding that time until they answer.', 'One email changes tomorrow\'s 8:00 job. Read that one first.']] },
    { when: ['A receipt shows up', 'a receipt shows up'],
      read: [['QuickBooks', 'QuickBooks'], ['Our job list'], ['Last month\'s receipts']],
      do: [['Files it', 'Done for you'], ['Matches it to a job', 'Done for you'], ['Flags anything odd', 'Note to you']],
      slips: [
        ['Filed under Materials in QuickBooks, with the photo attached.', 'Matched to the open invoice for the Ralston job.', 'This receipt is already in QuickBooks, so I didn\'t add it twice.'],
        ['Filed under the kitchen job on your list, with the photo attached.', 'Matched to Tuesday\'s kitchen job. That job now has three receipts.', 'No job on your list needed this part. Who bought it?'],
        ['Filed under Fuel, the same as last month\'s receipts from this station.', 'Matched to the kitchen job, like last month\'s receipts from this supplier.', 'You paid more than last month for the same item.']] },
    { when: ['We finish a job', 'we finish a job'],
      read: [['The job notes'], ['Our customer list'], ['Our calendar']],
      do: [['Asks for a review', 'Text to the customer'], ['Sends a thank-you', 'Text to the customer'], ['Sets the next visit', 'Text to the customer']],
      slips: [
        ['Thanks for having us fix the back door today. Would you leave us a short review?', 'Thanks for having us out today. The new filter should last about three months.', 'We\'d like to check that seal again in spring. Does April 6 work?'],
        ['Thanks for calling us again. Would you share how it went in a short review?', 'Thanks for coming back to us this year. We\'re glad to have you.', 'Want us to come back in six months, like last year?'],
        ['Thanks for having us this morning. Would you leave us a short review?', 'Thanks for having us this morning. Call us if anything comes up.', 'I\'m holding June 3 at 9:00 for your next visit. Want a different day?']] },
    { when: ['A new hire has a question', 'a new hire has a question'],
      read: [['Our how-tos'], ['Our price sheets'], ['Our policies']],
      do: [['Answers it', 'Answer to your new hire'], ['Shows them the page', 'Answer to your new hire'], ['Tells me what\'s missing', 'Note to you']],
      slips: [
        ['Lock the back door first, then count the drawer. The closing how-to has every step.', 'Open "Closing the shop" and go to page 3. It lists the steps in order.', 'Two people asked how to reset the card reader. You have no how-to for that yet.'],
        ['The Saturday rate starts at noon. It\'s on the second price sheet.', 'Open the "Installs" price sheet and look at row 14.', 'Someone asked what a rush job costs. Your sheets don\'t list one.'],
        ['Customers have 30 days to return a part with a receipt.', 'Open "Time off" and read section 2. It covers shift swaps.', 'Someone asked about snow days. Your policies don\'t cover them yet.']] },
    { when: ['Monday starts', 'Monday starts'],
      read: [['Our calendar'], ['Our unpaid invoices'], ['Our open leads']],
      do: [['Texts me the plan', 'Text to you'], ['Drafts the follow-ups', 'Drafts, waiting for your OK'], ['Lists what\'s stuck', 'Text to you']],
      slips: [
        ['You have six jobs this week. Tuesday is full, and Friday afternoon is open.', 'I wrote three reminder texts for tomorrow\'s customers. Should I send them?', 'Thursday\'s job still has no crew.'],
        ['Four invoices are past due. Start with the oldest one.', 'I wrote four polite reminders. Read them and tap send.', 'One invoice email bounced twice. The address looks wrong.'],
        ['You have five open leads. Two asked for a call this week.', 'I wrote follow-ups for two people who stopped answering.', 'One lead has waited nine days for a quote.']] },
  ];
  const low = s => s[0].toLowerCase() + s.slice(1);
  const words = o => o[1] || low(o[0]);
  const pick = { when: 0, read: 0, do: 0 }, pad = $('#kit'), bench = $('#bench');
  const fill = slot => {
    const list = slot === 'when' ? KIT.map(k => k.when) : KIT[pick.when][slot];
    $(`[data-slot="${slot}"]`).innerHTML = list.map((o, i) => `<label><input type="radio" name="k-${slot}" value="${i}"${i === pick[slot] ? ' checked' : ''}><span>${o[0]}</span></label>`).join('');
  };
  let sketch = '';
  const show = first => {
    const k = KIT[pick.when], slip = $('#k-slip');
    sketch = `When ${k.when[1]}, the tool checks ${words(k.read[pick.read])} and ${low(k.do[pick.do][0])}.`;
    $('#k-says').textContent = sketch;
    $('#k-kind').textContent = k.do[pick.do][1];
    $('#k-out').textContent = k.slips[pick.read][pick.do];
    draw(bench);
    if (first) return;
    slip.classList.remove('print'); void slip.offsetWidth; slip.classList.add('print');
    run(bench);
  };
  ['when', 'read', 'do'].forEach(fill); show(true);
  pad.addEventListener('submit', e => e.preventDefault());
  pad.addEventListener('change', e => {
    const slot = e.target.name?.slice(2); if (!(slot in pick)) return;
    pick[slot] = +e.target.value;
    if (slot === 'when') { pick.read = pick.do = 0; fill('read'); fill('do'); }
    show();
  });
  // carry the sketch into the request form; never overwrite words the visitor typed
  const box = $('#f-pain'); let last = '';
  $('#k-send').addEventListener('click', e => {
    e.preventDefault();
    const v = box.value, c = $('#contact');
    if (!v.trim()) box.value = sketch;
    else if (last && v.includes(last)) box.value = v.replace(last, () => sketch);
    else if (!v.includes(sketch)) box.value = `${v}\n${sketch}`;
    last = sketch;
    box.dispatchEvent(new Event('input', { bubbles: true }));
    history.pushState(null, '', '#contact'); c.scrollIntoView();
    $('#f-name').focus({ preventScroll: true });
    setTimeout(() => run(c, () => { c.classList.remove('got'); void c.offsetWidth; c.classList.add('got'); }), 900);
  });

  // ---------- clothesline ----------
  const rope = $('.rope'), btns = $$('.ctl button');
  const ends = () => { btns[0].disabled = rope.scrollLeft < 8; btns[1].disabled = rope.scrollLeft > rope.scrollWidth - rope.clientWidth - 8; };
  btns.forEach(b => b.addEventListener('click', () => rope.scrollBy({ left: b.dataset.go * rope.clientWidth * .7, behavior: calm ? 'auto' : 'smooth' })));
  rope.addEventListener('scroll', ends, { passive: true }); new ResizeObserver(ends).observe(rope);
  rope.addEventListener('keydown', e => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (d && e.target === rope) { e.preventDefault(); rope.scrollBy({ left: d * 340, behavior: calm ? 'auto' : 'smooth' }); } });
}
