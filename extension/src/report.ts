// "Site read wrong? Report it": an email draft in the user's own email app, with the page address, the extension
// version and what the panel said already filled in. Nothing is sent by the extension; the user reads the draft and
// decides whether to send it.

export const REPORT_TO = 'hello@webproductscraper.com';

/** The mailto: address for a report about `url`. `found` is what the panel showed (its status line). */
export function reportMailto(url: string, version: string, found: string): string {
  let host = url;
  try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { /* keep the raw text */ }
  const said = found.replace(/\s+/g, ' ').trim().slice(0, 300);
  const subject = `Site not read well: ${host || 'unknown page'}`;
  const body = [
    `Page: ${url}`,
    `Extension version: ${version}`,
    `What the panel said: ${said || '(nothing)'}`,
    '',
    'What was wrong or missing (for example the price, the photos, or no products found):',
    '',
  ].join('\n');
  return `mailto:${REPORT_TO}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
