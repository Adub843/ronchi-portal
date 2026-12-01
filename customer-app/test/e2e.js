'use strict';
/**
 * A whole remote help session against a local copy of the portal:
 *   this program (the customer side, real screen capture and real mouse and keyboard)
 *   + the staff Connect page in a browser.
 *
 * Needs the portal running locally (PORTAL, default http://localhost:8787) with a person who can
 * sign in (STAFF_USER / STAFF_PASS), and a display (on Linux: xvfb-run -a -s "-screen 0 1280x800x24").
 * Screenshots go to OUT.
 */
const path = require('path');
const { _electron: electron, chromium } = require('playwright');

const PORTAL = process.env.PORTAL || 'http://localhost:8787';
const OUT = process.env.OUT || path.join(__dirname, 'out');
const shot = (name) => path.join(OUT, name);

(async () => {
  const app = await electron.launch({
    args: [path.join(__dirname, '..'), '--no-sandbox'],
    env: { ...process.env, RONCHI_SERVER_URL: PORTAL.replace(/^http/, 'ws') + '/connect/host', RONCHI_PARTS_URL: process.env.PARTS || '', RONCHI_HELP_URL: process.env.HELP || '', RONCHI_USER_DATA: path.join(OUT, 'userdata') },
  });
  // The tab bar window, not one of the site views under it.
  let win = null;
  for (let i = 0; i < 100 && !win; i++) { win = app.windows().find((w) => w.url().startsWith('app://ui/index.html')) || null; if (!win) await new Promise((r) => setTimeout(r, 200)); }
  if (!win) throw new Error('The program window did not open.');
  await win.waitForSelector('#tabs button');
  const tabs = await win.locator('#tabs button').allInnerTexts();
  console.log('tabs:', tabs.join(' | '));
  if (process.env.PARTS) { await win.waitForTimeout(2500); await win.screenshot({ path: shot('app-1-parts.png') }); }
  await win.click('#tab-support');
  await win.waitForSelector('#support-code');
  await win.waitForFunction(() => /\d{3} \d{3} \d{3}/.test(document.getElementById('support-code').textContent));
  const code = (await win.locator('#support-code').innerText()).trim();
  await win.screenshot({ path: shot('app-2-code.png') });
  if (process.env.PARTS) await win.click('#tab-parts'); // the Allow prompt must still come to the front

  const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM, args: ['--headless', '--no-sandbox'] } : {});
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await page.goto(PORTAL);
  await page.fill('#si-user', process.env.STAFF_USER); await page.click('button[type=submit]');
  if (process.env.STAFF_FIRST) { await page.waitForSelector('#si-again'); await page.fill('#si-pass', process.env.STAFF_PASS); await page.fill('#si-again', process.env.STAFF_PASS); }
  else { await page.waitForSelector('#si-pass'); await page.fill('#si-pass', process.env.STAFF_PASS); }
  await page.click('button[type=submit]'); await page.waitForSelector('nav.side');
  await page.goto(PORTAL + '/connect'); await page.waitForSelector('#rc-code');
  await page.fill('#rc-code', code); await page.click('.rc-code button');

  await win.waitForSelector('#consent-allow', { timeout: 15000 });
  console.log('Allow prompt names:', (await win.locator('.consent-who strong').innerText()).trim());
  await win.screenshot({ path: shot('app-3-allow.png') });
  await win.click('#consent-allow');

  await page.waitForFunction(() => { const v = document.querySelector('.rc-stage video'); return v && v.videoWidth > 0 && !document.querySelector('.rc-overlay'); }, null, { timeout: 40000 });
  await page.waitForTimeout(3000);
  console.log('staff badges:', (await page.locator('.rc-bar').first().innerText()).replace(/\n/g, ' | '));
  const size = await page.evaluate(() => { const v = document.querySelector('.rc-stage video'); return v.videoWidth + 'x' + v.videoHeight; });
  console.log('customer screen arrives at', size);

  // Use the customer's mouse and keyboard from the staff page: click into the chat box of the
  // customer program (it is on the customer's screen) and type there.
  await win.waitForSelector('#end-session');
  const target = await win.evaluate(() => { const i = document.querySelector('.composer input'); const r = i.getBoundingClientRect(); return { x: (window.screenX + r.left + r.width / 2) / screen.width, y: (window.screenY + (window.outerHeight - window.innerHeight) + r.top + r.height / 2) / screen.height }; });
  const box = await page.locator('.rc-stage video').boundingBox();
  const vid = await page.evaluate(() => { const v = document.querySelector('.rc-stage video'); return { w: v.videoWidth, h: v.videoHeight }; });
  const scale = Math.min(box.width / vid.w, box.height / vid.h), w = vid.w * scale, h = vid.h * scale;
  await page.mouse.move(box.x + (box.width - w) / 2 + target.x * w, box.y + (box.height - h) / 2 + target.y * h);
  await page.mouse.down(); await page.mouse.up();
  await page.waitForTimeout(800);
  await page.keyboard.type('typed by ronchi', { delay: 60 });
  await page.waitForTimeout(1500);
  console.log('typed into the customer computer:', JSON.stringify(await win.locator('.composer input').inputValue()));
  await page.fill('.rc-msgs + form input', 'I can see your screen now.'); await page.click('.rc-msgs + form button');
  await page.waitForTimeout(2500);
  await page.screenshot({ path: shot('staff-1-live.png') });
  await win.screenshot({ path: shot('app-4-session.png') });
  console.log('banner showing:', app.windows().some((w) => w.url().includes('banner.html')));

  await win.click('#end-session');
  await page.waitForSelector('#rc-code', { timeout: 15000 });
  await page.waitForSelector('.rc-history table');
  console.log('record:', (await page.locator('.rc-history tbody tr').first().innerText()).replace(/\s+/g, ' '));
  await browser.close();
  await app.close();
})().catch((err) => { console.error(err); process.exit(1); });
