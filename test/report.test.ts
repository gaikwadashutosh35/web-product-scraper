import { describe, expect, it } from 'vitest';
import { REPORT_TO, reportMailto } from '../extension/src/report.js';

const parse = (m: string) => {
  const [to, query] = m.slice('mailto:'.length).split('?');
  const p = new URLSearchParams(query);
  return { to, subject: p.get('subject') ?? '', body: p.get('body') ?? '' };
};

describe('report a site (1.2.1)', () => {
  it('drafts an email with the page, the version and what the panel said', () => {
    const m = parse(reportMailto('https://www.shop.example/collections/rings?page=2&sort=price', '1.2.1', 'No product and no product links found on this page.'));
    expect(m.to).toBe(REPORT_TO);
    expect(REPORT_TO).toBe('hello@webproductscraper.com'); // 1.7.0: the same address as the website
    expect(m.subject).toBe('Site not read well: shop.example');
    expect(m.body).toContain('Page: https://www.shop.example/collections/rings?page=2&sort=price');
    expect(m.body).toContain('Extension version: 1.2.1');
    expect(m.body).toContain('What the panel said: No product and no product links found on this page.');
    expect(m.body).toMatch(/What was wrong or missing/);
  });

  it('keeps the address intact when it holds & and # (encoded, not split)', () => {
    const raw = reportMailto('https://s.example/p?a=1&b=2#frag', '1.2.1', 'x');
    expect(raw).not.toContain('&b=2');
    expect(parse(raw).body).toContain('https://s.example/p?a=1&b=2#frag');
  });

  it('shortens a long status and survives a page that is not a web address', () => {
    const m = parse(reportMailto('not a url', '1.2.1', 'word '.repeat(200)));
    expect(m.subject).toBe('Site not read well: not a url');
    const said = m.body.split('\n').find((l) => l.startsWith('What the panel said: '))!;
    expect(said.length).toBeLessThanOrEqual('What the panel said: '.length + 300);
  });
});
