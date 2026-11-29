// Temporary: pictures of the run pane for review. Not for merging.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const ROOT = path.join(__dirname, '..', '..', 'site');
const BASE = '/gladiator-ledger/';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.cjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.wasm': 'application/wasm', '.rl': 'application/octet-stream' };
function serve() {
  const server = http.createServer((req, res) => {
    const asked = decodeURIComponent(req.url.split('?')[0]);
    const name = asked.startsWith(BASE) ? asked.slice(BASE.length - 1).replace(/\/$/, '/index.html') : null;
    const file = name === null ? null : path.join(ROOT, name);
    if (!file || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('no'); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
    if (name === '/data/live.json') return res.end(JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), record: undefined }));
    res.end(fs.readFileSync(file));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}
function emit(name, buf) {
  const text = buf.toString('base64');
  console.log(`=====BEGIN ${name}`);
  for (let i = 0; i < text.length; i += 3000) console.log(`IMG ${text.slice(i, i + 3000)}`);
  console.log(`=====END ${name}`);
}
async function main() {
  const server = await serve();
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  for (const [label, width, height] of [['desktop', 1280, 900], ['phone', 390, 844]]) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: label === 'phone' ? 2 : 1 });
    await page.route((url) => !url.toString().startsWith(origin), (route) => route.abort());
    await page.goto(`${origin}${BASE}`);
    await page.evaluate(() => window.ledgerDemo.ready());
    await page.locator('#example').click();
    await page.waitForFunction(() => !document.getElementById('step-verdict').hidden && document.getElementById('verdict-body').innerText.trim().length > 200, null, { timeout: 20000 });
    await page.waitForTimeout(2500);
    console.log(label, 'settled note:', await page.locator('#tested-note').innerText());
    await page.evaluate(() => document.getElementById('step-verdict').scrollIntoView({ block: 'start' }));
    await page.waitForTimeout(800);
    emit(`${label}-settled-view`, await page.screenshot());
    emit(`${label}-settled-pane`, await page.locator('.pane-first').screenshot());
    await page.locator('#head-to-head > summary').click();
    await page.waitForTimeout(500);
    emit(`${label}-settled-open`, await page.locator('.pane-first').screenshot());
    await page.close();
  }
  await browser.close();
  server.close();
}
main().catch((e) => { console.error(e); process.exit(1); });
