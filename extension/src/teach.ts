// "Teach this site": the user-assisted fallback. When the panel reads a field badly (or a page not at all), the
// user presses Pick next to the field and clicks the value on the page; the picker infers a selector, the page is
// read again with the draft so the grid shows the effect at once, and "Save site profile" keeps the rules for
// the host. Nothing is learnt without a click, profiles only apply to their own host, and they can be edited or
// deleted in Settings. See src/profile/ for inference, validation and the merge over bundled configs.
import { inferListingUrlPattern, inferProductUrlPattern, parseProfile, profileKey, ruleCount, type ProfileSelectorKey, type SiteProfile } from '../../src/profile/profile.js';
import type { ExtractedProduct, ExtractedRecords } from './types.js';

type RuleKind = 'field' | 'images' | 'card' | 'link';
interface Rule { key: ProfileSelectorKey; label: string; kind: RuleKind }

const PRODUCT_RULES: Rule[] = [
  { key: 'name', label: 'Name', kind: 'field' },
  { key: 'sku', label: 'SKU', kind: 'field' },
  { key: 'price', label: 'Price', kind: 'field' },
  { key: 'mrp', label: 'MRP', kind: 'field' },
  { key: 'brand', label: 'Brand', kind: 'field' },
  { key: 'category', label: 'Category', kind: 'field' },
  { key: 'description', label: 'Description', kind: 'field' },
  { key: 'galleryImages', label: 'Photos', kind: 'images' },
];
const LISTING_RULES: Rule[] = [
  { key: 'productList', label: 'Product card', kind: 'card' },
  { key: 'nextPage', label: 'Next page', kind: 'link' },
];

export type TeachPage =
  | { kind: 'product'; tabId: number; url: string; product: ExtractedProduct }
  | { kind: 'listing'; tabId: number; url: string; listing: ExtractedRecords }
  | { kind: 'none'; tabId: number; url: string };

export interface TeachHost {
  page(): TeachPage | null;
  refresh(): Promise<void>;
  setStatus(text: string, cls?: string): void;
  windowMode: boolean;
}

interface PickResult { selector: string; matches: number; how: string; sample: string | null; images?: string[]; productUrls?: string[] }

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const hostOf = (url: string): string | null => { try { return new URL(url).hostname.toLowerCase(); } catch { return null; } };

let hostApi: TeachHost;
/** The saved profile of the page's host, as last read from storage. */
let saved: SiteProfile | null = null;
let savedHost: string | null = null;
/** Unsaved rules for `savedHost`, or null when nothing was picked since the last save. */
let draft: SiteProfile | null = null;
/** What each picked rule read, for the rule list: "Alpha Ring", "3 photo(s)", "24 product(s)". */
const samples = new Map<string, { sample: string | null; matches: number; how: string }>();
let samplesUrl: string | null = null;

const blank = (host: string): SiteProfile => {
  const r = parseProfile({ host });
  if (!r.ok) throw new Error(r.error);
  return r.profile;
};

export function initTeach(h: TeachHost): void {
  hostApi = h;
  $('teach-save').addEventListener('click', () => void save());
  $('teach-discard').addEventListener('click', () => { draft = null; samples.clear(); void hostApi.refresh(); });
  void renderProfiles();
}

/** Extra message fields for reading the page: the draft while the user is teaching this host, else nothing (the content script uses the saved profile). */
export function messageFor(url: string): Record<string, unknown> {
  return draft && hostOf(url) === draft.host ? { profile: draft } : {};
}

/** After every page read: load the host's profile, count a successful use on a new page, redraw the section. */
export async function afterRead(): Promise<void> {
  const page = hostApi.page();
  const host = page ? hostOf(page.url) : null;
  if (host !== savedHost) {
    savedHost = host;
    draft = null;
    saved = host ? await load(host) : null;
  }
  // what a pick read belongs to the page it was picked on; another page shows its own values
  if (page?.url !== samplesUrl) { samples.clear(); samplesUrl = page?.url ?? null; }
  if (page && saved && !draft) await recordUse(page, saved);
  render();
}

async function load(host: string): Promise<SiteProfile | null> {
  const key = profileKey(host);
  const raw = ((await chrome.storage.sync.get(key)) as Record<string, unknown>)[key];
  if (!raw) return null;
  const parsed = parseProfile(raw);
  return parsed.ok ? parsed.profile : null;
}

/**
 * The "does it generalise" check: a profile taught on one page is trusted more once its own rules have found
 * values on other pages of the shop. Counted, never required.
 */
async function recordUse(page: TeachPage, profile: SiteProfile): Promise<void> {
  if (page.url === profile.taughtOn || profile.checkedOn.includes(page.url) || profile.checkedOn.length >= 10) return;
  const rules = new Set(Object.values(profile.selectors).filter(Boolean));
  let worked = false;
  if (page.kind === 'product') worked = Object.values(page.product.evidence ?? {}).some((e) => e && e.source === 'selector' && e.evidence !== null && rules.has(e.evidence));
  if (page.kind === 'listing') worked = Boolean(profile.selectors.productList) && page.listing.records.length >= 2;
  if (!worked) return;
  profile.checkedOn = [...profile.checkedOn, page.url];
  await chrome.storage.sync.set({ [profileKey(profile.host)]: profile }).catch(() => undefined);
  void renderProfiles();
}

function current(): SiteProfile | null {
  return draft ?? saved;
}

function render(): void {
  const page = hostApi.page();
  const box = $<HTMLDetailsElement>('teach');
  const host = page ? hostOf(page.url) : null;
  box.hidden = !page || !host;
  if (!page || !host) return;
  const profile = current();
  const count = profile ? ruleCount(profile) : 0;
  $('teach-state').textContent = draft
    ? `· unsaved changes (${count} rule${count === 1 ? '' : 's'})`
    : saved
      ? `· profile saved · ${count} rule${count === 1 ? '' : 's'} · worked on ${saved.checkedOn.length} other page${saved.checkedOn.length === 1 ? '' : 's'}`
      : '';

  const review = page.kind === 'product' ? page.product.needsReview ?? [] : [];
  // a "product page" the panel only guessed from the page title and pictures may just as well be a listing it
  // could not read: offer both kinds of rules there
  const guessed = page.kind === 'none' || (page.kind === 'product' && !page.product.isProductPage);
  const intro = $('teach-intro');
  if (guessed) {
    intro.textContent = 'This page was not recognised. If it lists products, press Pick next to "Product card" and click any product in the grid. If it is one product, pick its name, price and photos.';
    if (!draft && !saved) box.open = true;
  } else if (review.length) {
    intro.textContent = `Needs checking here: ${review.join(', ')}. Press Pick next to a field and click its value on the page; the panel reads the page again with your rule so you can see the result before saving.`;
  } else {
    intro.textContent = 'Wrong or missing values? Press Pick next to a field and click the right value on the page. Rules are kept for this site only and can be edited or deleted in Settings.';
  }

  const rules = guessed ? [...LISTING_RULES, ...PRODUCT_RULES] : page.kind === 'product' ? PRODUCT_RULES : LISTING_RULES;
  const list = $('teach-rules');
  list.innerHTML = '';
  for (const rule of rules) list.appendChild(ruleRow(rule, profile, page));

  // Save / Discard only once something is picked
  $('teach-save').parentElement!.hidden = !draft;
  const checked = saved?.checkedOn.length ?? 0;
  $('teach-note').textContent = draft
    ? 'Check the grid above: it already uses these rules. Save to use them on every page of this site, including the pages a run opens.'
    : saved && checked === 0
      ? 'Open another page of this shop to confirm the profile works beyond the page it was taught on.'
      : '';
}

function ruleRow(rule: Rule, profile: SiteProfile | null, page: TeachPage): HTMLElement {
  const row = document.createElement('div');
  row.className = 'rule';
  const label = document.createElement('b');
  label.textContent = rule.label;
  const value = document.createElement('span');
  value.className = 'val';
  const selector = profile?.selectors[rule.key];
  const seen = samples.get(rule.key);
  if (selector) {
    const main = document.createElement('span');
    main.textContent = seen?.sample ?? currentValue(rule, page) ?? 'taught';
    const code = document.createElement('code');
    code.textContent = selector;
    code.title = `${selector}${seen ? `\n${seen.matches} match(es) · ${seen.how}` : ''}`;
    value.append(main, code);
  } else {
    value.textContent = currentValue(rule, page) ?? 'not found';
    value.classList.add('muted');
  }
  const buttons = document.createElement('span');
  buttons.className = 'btns';
  buttons.append(button('Pick', () => void pickRule(rule), `Click the ${rule.label.toLowerCase()} on the page`));
  if (selector) {
    buttons.append(button('Show', () => void show(selector), 'Outline what this rule matches on the page'));
    buttons.append(button('×', () => clearRule(rule), 'Remove this rule'));
  }
  row.append(label, value, buttons);
  return row;
}

function button(text: string, onClick: () => void, title: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.className = 'plain small';
  b.textContent = text;
  b.title = title;
  b.addEventListener('click', onClick);
  return b;
}

/** What the page read gave for this rule without any teaching, so the user sees what they would be correcting. */
function currentValue(rule: Rule, page: TeachPage): string | null {
  if (page.kind === 'product') {
    if (rule.kind === 'images') return `${page.product.images.length} photo(s)`;
    const v = (page.product.fields as unknown as Record<string, unknown>)[rule.key];
    return v === null || v === undefined || v === '' ? null : String(v).slice(0, 120);
  }
  if (page.kind === 'listing') {
    if (rule.key === 'productList') return `${page.listing.records.length} product(s)`;
    if (rule.key === 'nextPage') return page.listing.nextPages[0] ?? null;
  }
  return null;
}

async function pickRule(rule: Rule): Promise<void> {
  const page = hostApi.page();
  const host = page ? hostOf(page.url) : null;
  if (!page || !host) return;
  try {
    await chrome.scripting.executeScript({ target: { tabId: page.tabId }, files: ['dist/picker.js'] });
    if (hostApi.windowMode) {
      // the panel is its own window here: bring the shop in front so the click can land on it
      const tab = await chrome.tabs.get(page.tabId);
      await chrome.windows.update(tab.windowId, { focused: true });
      await chrome.tabs.update(page.tabId, { active: true });
    }
    hostApi.setStatus(`Click the ${rule.label.toLowerCase()} on the page · Esc cancels`, 'muted');
    const label = rule.kind === 'card' ? 'Click any product in the grid' : rule.kind === 'link' ? 'Click the link to the next page' : rule.kind === 'images' ? 'Click one of the product photos' : `Click the ${rule.label.toLowerCase()}`;
    const r = (await chrome.tabs.sendMessage(page.tabId, { type: 'pick', kind: rule.kind, label })) as PickResult | { cancelled: true } | { error: string } | undefined;
    if (!r || 'cancelled' in r) { hostApi.setStatus('Picking cancelled.', 'muted'); return; }
    if ('error' in r) { hostApi.setStatus(r.error, 'err'); return; }

    const next = structuredClone(current() ?? blank(host));
    next.selectors[rule.key] = r.selector;
    samples.set(rule.key, { sample: r.sample, matches: r.matches, how: r.how });
    if (rule.kind === 'card') {
      next.selectors.productLinks = `${r.selector} a[href]`;
      const urls = r.productUrls ?? [];
      const productPattern = inferProductUrlPattern(urls);
      const listingPattern = inferListingUrlPattern(page.url, urls);
      if (productPattern) next.productUrlPatterns = [productPattern];
      if (listingPattern) next.listingUrlPatterns = [listingPattern];
    }
    const parsed = parseProfile(next);
    if (!parsed.ok) { hostApi.setStatus(`That rule cannot be used: ${parsed.error}`, 'err'); return; }
    draft = parsed.profile;
    await hostApi.refresh();
    const risky = /position/.test(r.how) ? ' This shop names nothing stable there, so the rule uses the element\'s position and may need re-picking after a redesign.' : '';
    hostApi.setStatus(`${rule.label}: ${r.sample ?? 'picked'} (${r.matches} match${r.matches === 1 ? '' : 'es'}). Check the result, then Save site profile.${risky}`, 'ok');
  } catch (err) {
    const m = err instanceof Error ? err.message : String(err);
    hostApi.setStatus(/closed|receiving end/i.test(m) ? 'The page changed while picking; press Pick again.' : m, 'err');
  }
}

function clearRule(rule: Rule): void {
  const page = hostApi.page();
  const host = page ? hostOf(page.url) : null;
  const base = current();
  if (!host || !base) return;
  const next = structuredClone(base);
  delete next.selectors[rule.key];
  if (rule.key === 'productList') {
    delete next.selectors.productLinks;
    next.productUrlPatterns = [];
    next.listingUrlPatterns = [];
  }
  samples.delete(rule.key);
  draft = next;
  void hostApi.refresh();
}

async function show(selector: string): Promise<void> {
  const page = hostApi.page();
  if (!page) return;
  try {
    await chrome.scripting.executeScript({ target: { tabId: page.tabId }, files: ['dist/picker.js'] });
    const r = (await chrome.tabs.sendMessage(page.tabId, { type: 'highlight', selector })) as { matches: number } | { error: string };
    hostApi.setStatus('error' in r ? r.error : `${r.matches} element(s) outlined on the page.`, 'error' in r ? 'err' : 'muted');
  } catch (err) {
    hostApi.setStatus(err instanceof Error ? err.message : String(err), 'err');
  }
}

async function save(): Promise<void> {
  const page = hostApi.page();
  if (!draft || !page) return;
  const rulesChanged = JSON.stringify(draft.selectors) !== JSON.stringify(saved?.selectors ?? {}) || JSON.stringify(draft.productUrlPatterns) !== JSON.stringify(saved?.productUrlPatterns ?? []);
  const toSave: SiteProfile = {
    ...draft,
    savedAt: Date.now(),
    taughtOn: rulesChanged ? page.url : (saved?.taughtOn ?? page.url),
    // changed rules have not been seen working anywhere else yet
    checkedOn: rulesChanged ? [] : (saved?.checkedOn ?? []),
  };
  try {
    await chrome.storage.sync.set({ [profileKey(toSave.host)]: toSave });
  } catch (err) {
    hostApi.setStatus(`Could not save the profile: ${err instanceof Error ? err.message : String(err)}`, 'err');
    return;
  }
  saved = toSave;
  draft = null;
  hostApi.setStatus(`Site profile saved for ${toSave.host}. It is used on every page of this site.`, 'ok');
  await renderProfiles();
  await hostApi.refresh();
}

// ---- Settings: every saved profile, editable and deletable ------------------------------------------------
export async function renderProfiles(): Promise<void> {
  const box = $('profiles');
  if (!box) return;
  const all = (await chrome.storage.sync.get(null)) as Record<string, unknown>;
  const entries = Object.entries(all).filter(([k]) => k.startsWith('profile:')).sort(([a], [b]) => a.localeCompare(b));
  box.innerHTML = '';
  if (!entries.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = 'No site profiles yet. Use "Teach this site" on a shop page to create one.';
    box.appendChild(empty);
    return;
  }
  for (const [key, raw] of entries) {
    const parsed = parseProfile(raw);
    const row = document.createElement('div');
    row.className = 'rule';
    const name = document.createElement('b');
    name.textContent = key.slice('profile:'.length);
    const info = document.createElement('span');
    info.className = 'val muted';
    info.textContent = parsed.ok ? `${ruleCount(parsed.profile)} rule(s) · worked on ${parsed.profile.checkedOn.length} other page(s)` : `unreadable: ${parsed.error}`;
    const btns = document.createElement('span');
    btns.className = 'btns';
    btns.append(button('Edit', () => editProfile(row, key, raw), 'Edit the rules as JSON'));
    btns.append(button('Delete', () => void removeProfile(key), 'Delete this site profile'));
    row.append(name, info, btns);
    box.appendChild(row);
  }
}

function editProfile(row: HTMLElement, key: string, raw: unknown): void {
  const host = key.slice('profile:'.length);
  const editor = document.createElement('div');
  editor.className = 'profile-edit';
  const area = document.createElement('textarea');
  area.value = JSON.stringify(raw, null, 2);
  area.spellcheck = false;
  const msg = document.createElement('div');
  msg.className = 'hint';
  const actions = document.createElement('div');
  actions.className = 'actions';
  actions.append(
    button('Save', async () => {
      let value: unknown;
      try { value = JSON.parse(area.value); } catch (err) { msg.textContent = `Not valid JSON: ${err instanceof Error ? err.message : String(err)}`; msg.className = 'hint err'; return; }
      const parsed = parseProfile(value);
      if (!parsed.ok) { msg.textContent = parsed.error; msg.className = 'hint err'; return; }
      if (parsed.profile.host.toLowerCase() !== host) { msg.textContent = `"host" must stay ${host}.`; msg.className = 'hint err'; return; }
      await chrome.storage.sync.set({ [key]: parsed.profile });
      if (savedHost === host) { saved = parsed.profile; draft = null; }
      await renderProfiles();
      await hostApi.refresh();
    }, 'Save the edited profile'),
    button('Cancel', () => void renderProfiles(), 'Close without saving'),
  );
  editor.append(area, msg, actions);
  row.after(editor);
}

async function removeProfile(key: string): Promise<void> {
  const host = key.slice('profile:'.length);
  if (!confirm(`Delete the site profile for ${host}? Its rules stop applying at once.`)) return;
  await chrome.storage.sync.remove(key);
  if (savedHost === host) { saved = null; draft = null; samples.clear(); }
  await renderProfiles();
  await hostApi.refresh();
}
