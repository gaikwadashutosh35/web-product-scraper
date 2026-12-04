// Screenshots of the panel's sections in the REAL extension at side-panel width, and a check that nothing is
// wider than the panel:  node extension/e2e/shoot-views.cjs <out-dir>
const path = require('path');
const { launch, openPanel } = require('./lib.cjs');
const { shopServer } = require('./pages.cjs');

(async () => {
  const out = process.argv[2];
  const server = await shopServer();
  const env = await launch('views');
  try {
    const { panel } = await openPanel(env, `${server.base}/shop`);
    await panel.setViewportSize({ width: 400, height: 860 });
    await panel.waitForTimeout(800);
    const wide = async (v) => { const r = await panel.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]); if (r[0] > r[1]) console.log(`WIDER THAN THE PANEL at ${v}: ${r[0]} > ${r[1]}`); };
    const at = (id) => panel.evaluate((id) => document.getElementById(id).scrollIntoView({ block: 'start' }), id);
    await panel.screenshot({ path: path.join(out, 'real-1-page.png') }); await wide('top');
    await at('step4'); await panel.screenshot({ path: path.join(out, 'real-2-scrape.png') });
    await panel.evaluate(() => { document.getElementById('how-quick').click(); document.getElementById('delay').value = '1'; });
    await panel.click('#start');
    await panel.waitForTimeout(5000);
    await panel.click('.tabs button[data-tab="xlsx"]');
    await at('view-list'); await panel.waitForTimeout(300);
    await panel.screenshot({ path: path.join(out, 'real-3-list.png') }); await wide('list');
    await at('downloads'); await panel.screenshot({ path: path.join(out, 'real-4-download.png') });
    await panel.evaluate(() => { document.getElementById('view-settings').open = true; });
    await at('view-settings'); await panel.screenshot({ path: path.join(out, 'real-5-settings.png') }); await wide('settings');
  } finally {
    await env.close();
    await server.close();
  }
})();
