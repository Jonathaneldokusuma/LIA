import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const browser = await chromium.launch({channel:'msedge',headless:true});
try {
  const page = await browser.newPage();
  await page.route('**/api/history', route => route.fulfill({json:[]}));
  const wav = await readFile('voice/current.wav');
  await page.route('**/api/voice', route => route.fulfill({contentType:'audio/wav',body:wav}));
  await page.goto('http://127.0.0.1:4173');
  await page.evaluate(() => { HTMLMediaElement.prototype.play = () => Promise.reject(new Error('Autoplay blocked')); });
  await page.evaluate(() => speakRvc('Test'));
  assert.equal(await page.locator('audio').isVisible(),false);
  assert.equal(await page.locator('#audioAction').isVisible(),true);
  assert.match(await page.locator('#moodText').textContent(), /press Play/);
  for (const width of [1280,390,320]) {
    await page.setViewportSize({width,height:900});
    await page.locator('#chatForm').scrollIntoViewIfNeeded();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({path:`voice/composer-${width}.png`});
  }
  await page.locator('#speakToggle').uncheck();
  assert.equal(await page.locator('#audioAction').isVisible(),false);
  console.log('PASS: hidden audio, autoplay recovery, mute, no overflow at 320/390/1280');
} finally { await browser.close(); }
