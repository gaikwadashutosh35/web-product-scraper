// Catalogue website (Web Product Scraper): photo strips, filters, share. Pages work without it.
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

// ---- photo strips: on touch, scroll-snap does the swiping; on a mouse, card photos cross-fade in place.
// Dots, arrows, counter and thumbnails follow either.
function strip(media, onIndex) {
  const s = $('.slides', media); if (!s) return () => {};
  const n = s.children.length;
  const fade = !!media.closest('.card') && matchMedia('(hover: hover) and (pointer: fine)').matches;
  let cur = 0;
  const at = () => (fade ? cur : Math.round(s.scrollLeft / s.clientWidth));
  let settle;
  const go = (i, how = 'fade') => {
    i = Math.max(0, Math.min(n - 1, i));
    if (fade) {
      const prev = cur; if (i === prev) return;
      const out = s.children[prev], inn = s.children[i];
      // arrows: a carousel slide inside the box (the old photo leaves, the new one comes in from that side)
      if (how === 'slide' && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        clearTimeout(settle); [...s.children].forEach((im) => (im.style.cssText = ''));
        const dir = i > prev ? 1 : -1;
        inn.style.cssText = `transition:none;opacity:1;transform:translateX(${dir * 100}%)`;
        out.style.cssText = 'transition:none;opacity:1';
        void inn.offsetWidth;
        inn.style.cssText = 'transition:transform .5s var(--ease);opacity:1;transform:translateX(0)';
        out.style.cssText = `transition:transform .5s var(--ease);opacity:1;transform:translateX(${-dir * 100}%)`;
        // once off-box, the old photo hides at once (no fade back in the middle)
        settle = setTimeout(() => { out.style.cssText = 'transition:none;opacity:0'; inn.style.cssText = ''; requestAnimationFrame(() => requestAnimationFrame(() => (out.style.cssText = ''))); }, 520);
      }
      cur = i; [...s.children].forEach((im, k) => im.classList.toggle('on', k === i)); sync(); return;
    }
    s.scrollTo({ left: i * s.clientWidth, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };
  go.at = at;
  if (fade) { s.classList.add('fade'); s.children[0]?.classList.add('on'); }
  let last = -1;
  const sync = () => {
    const i = at(); if (i === last) return; last = i;
    $$('.dots i', media).forEach((d, k) => d.classList.toggle('on', k === i));
    const p = $('.prev', media), x = $('.next', media);
    if (p) p.disabled = i === 0; if (x) x.disabled = i >= n - 1;
    const c = $('.count', media); if (c) c.textContent = `${i + 1} / ${n}`;
    onIndex?.(i);
  };
  s.addEventListener('scroll', () => requestAnimationFrame(sync), { passive: true });
  $('.prev', media)?.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); media.dispatchEvent(new Event('arrow')); go(at() - 1, 'slide'); });
  $('.next', media)?.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); media.dispatchEvent(new Event('arrow')); go(at() + 1, 'slide'); });
  sync();
  return go;
}
// photos after the first load when a strip is first hovered, touched, focused or swiped (keeps the first view light)
const wake = (m) => $$('img[data-src]', m).forEach((i) => { i.src = i.dataset.src; i.removeAttribute('data-src'); });
// a pointer resting on a product plays through its photos; leaving stops it and goes back to the first photo
const hoverPlay = matchMedia('(hover: hover) and (pointer: fine)').matches && !matchMedia('(prefers-reduced-motion: reduce)').matches;
$$('.card .media').forEach((m) => {
  const go = strip(m);
  const s = $('.slides', m), n = s.children.length;
  if (hoverPlay && n > 1) {
    let delay, timer;
    const next = () => go((go.at() + 1) % n);
    m.addEventListener('pointerenter', () => { delay = setTimeout(() => { next(); timer = setInterval(next, 1200); }, 400); });
    m.addEventListener('pointerleave', () => { clearTimeout(delay); clearInterval(timer); go(0); });
    m.addEventListener('arrow', () => { clearTimeout(delay); clearInterval(timer); }); // the visitor took over
  }
  ['pointerenter', 'touchstart', 'focusin'].forEach((ev) => m.addEventListener(ev, () => wake(m), { once: true, passive: true }));
  $('.slides', m).addEventListener('scroll', () => wake(m), { once: true, passive: true });
  // a click on a photo opens the product (the product name is the link for keyboards and screen readers)
  $('.slides', m).addEventListener('click', () => { location.href = m.dataset.href; });
});

if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
  $$('#grid .card').slice(0, 4).forEach((c) => c.classList.add('intro'));
  setTimeout(() => $$('.card.intro').forEach((c) => c.classList.remove('intro')), 1800);
}

let scrollT;
addEventListener('scroll', () => { document.documentElement.classList.add('is-scrolling'); clearTimeout(scrollT); scrollT = setTimeout(() => document.documentElement.classList.remove('is-scrolling'), 150); }, { passive: true });

// ---- product page: gallery with thumbnails and keys, share, the fixed action bar on phones
const gallery = $('.gallery');
if (gallery) {
  const thumbs = $$('.thumbs button');
  const go = strip($('.media', gallery), (i) => { thumbs.forEach((t, k) => t.setAttribute('aria-current', k === i)); const t = thumbs[i], row = t?.parentElement; if (row && (t.offsetLeft < row.scrollLeft || t.offsetLeft + t.offsetWidth > row.scrollLeft + row.clientWidth)) row.scrollTo({ left: t.offsetLeft - 8, behavior: 'smooth' }); });
  thumbs.forEach((t, k) => t.addEventListener('click', () => go(k)));
  addEventListener('keydown', (e) => { if (e.target.closest('input,select,textarea')) return; if (e.key === 'ArrowRight') $('.next', gallery)?.click(); if (e.key === 'ArrowLeft') $('.prev', gallery)?.click(); });
  document.body.classList.add('has-bar');
}
$('#share')?.addEventListener('click', async () => {
  const data = { title: document.title, url: location.href };
  try { if (navigator.share) await navigator.share(data); else { await navigator.clipboard.writeText(location.href); toast('Link copied'); } } catch { /* closed */ }
});
function toast(t) { const e = $('#toast'); if (!e) return; e.textContent = t; e.classList.add('on'); setTimeout(() => e.classList.remove('on'), 1800); }

// ---- home: collections, categories, search, price, sort, view; all on the cards already in the page
const grid = $('#grid');
if (grid) {
  const cards = $$('.card', grid), order = new Map(cards.map((c, i) => [c, i]));
  const st = { col: $('.cols a[aria-current=true]')?.dataset.col ?? '', cat: '', q: '', min: NaN, max: NaN, sort: '' };
  const fromHash = () => { const h = decodeURIComponent(location.hash.slice(1)); const a = $$('.cols a').find((x) => x.dataset.slug === h); if (a) st.col = a.dataset.col; };
  fromHash();
  const q0 = new URLSearchParams(location.search).get('q'); if (q0) { st.q = q0; $('#q').value = q0; }
  const inCol = () => cards.filter((c) => !st.col || c.dataset.col === st.col);
  function chips() {
    const counts = new Map(); inCol().forEach((c) => counts.set(c.dataset.cat, (counts.get(c.dataset.cat) ?? 0) + 1));
    const box = $('#chips'); box.hidden = counts.size < 2;
    box.innerHTML = [['', 'All', inCol().length], ...[...counts].map(([k, n]) => [k, k, n])]
      .map(([k, label, n]) => `<button type="button" class="chip" data-cat="${k.replace(/"/g, '&quot;')}" aria-pressed="${k === st.cat}">${label.replace(/</g, '&lt;')} <span class="num">${n}</span></button>`).join('');
  }
  function apply() {
    const q = st.q.trim().toLowerCase();
    let shown = 0;
    for (const c of cards) {
      const p = parseFloat(c.dataset.price);
      const ok = (!st.col || c.dataset.col === st.col) && (!st.cat || c.dataset.cat === st.cat) && (!q || c.dataset.text.includes(q))
        && (isNaN(st.min) || p >= st.min) && (isNaN(st.max) || p <= st.max);
      c.hidden = !ok; if (ok) shown++;
    }
    const by = { low: (a, b) => a.dataset.price - b.dataset.price, high: (a, b) => b.dataset.price - a.dataset.price, name: (a, b) => a.dataset.name.localeCompare(b.dataset.name) }[st.sort]
      ?? ((a, b) => order.get(a) - order.get(b));
    cards.slice().sort(by).forEach((c) => grid.appendChild(c));
    $('#count').textContent = `${shown} of ${inCol().length} products`;
    $('#empty').hidden = shown > 0;
    $('#reset').hidden = !(st.cat || q || !isNaN(st.min) || !isNaN(st.max));
    $$('.cols a').forEach((a) => a.setAttribute('aria-current', a.dataset.col === st.col));
  }
  $$('.cols a').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); st.col = a.dataset.col; st.cat = ''; history.replaceState(null, '', '#' + a.dataset.slug); chips(); apply(); }));
  $('#chips').addEventListener('click', (e) => { const b = e.target.closest('.chip'); if (!b) return; st.cat = b.dataset.cat; chips(); apply(); });
  $('#q').addEventListener('input', (e) => { st.q = e.target.value; apply(); });
  $('#min')?.addEventListener('input', (e) => { st.min = parseFloat(e.target.value); apply(); });
  $('#max')?.addEventListener('input', (e) => { st.max = parseFloat(e.target.value); apply(); });
  $('#sort').addEventListener('change', (e) => { st.sort = e.target.value; apply(); });
  const reset = () => { st.cat = ''; st.q = ''; st.min = st.max = NaN; $('#q').value = ''; if ($('#min')) $('#min').value = $('#max').value = ''; chips(); apply(); };
  $('#reset').addEventListener('click', reset); $('#empty-reset').addEventListener('click', reset);
  const view = (list) => { grid.classList.toggle('list', list); $('#v-grid').setAttribute('aria-pressed', !list); $('#v-list').setAttribute('aria-pressed', list); try { localStorage.setItem('view', list ? 'list' : 'grid'); } catch { /* private mode */ } };
  $('#v-grid').addEventListener('click', () => view(false)); $('#v-list').addEventListener('click', () => view(true));
  try { if (localStorage.getItem('view') === 'list') view(true); } catch { /* private mode */ }
  $('#fbtn')?.addEventListener('click', (e) => { const open = e.currentTarget.getAttribute('aria-expanded') !== 'true'; e.currentTarget.setAttribute('aria-expanded', open); $('.toolbar').classList.toggle('open', open); });
  chips(); apply();
}
