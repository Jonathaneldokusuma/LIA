import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const browser = await chromium.launch({channel:'msedge',headless:true});
try {
  const page = await browser.newPage();
  await page.addInitScript(() => { localStorage.setItem('lia-voice-mode','amiya'); localStorage.setItem('lia-amiya-multilingual-enabled','1'); });
  await page.goto('http://127.0.0.1:4173');
  await page.evaluate(() => speakRvc('\u3053\u3093\u306b\u3061\u306f'));
  assert.equal(await page.locator('#moodText').textContent(),'Language unavailable offline');
  await page.click('#audioAction');
  assert(await page.locator('#settingsView').evaluate(el => el.classList.contains('active-view')));
  assert.match(await page.locator('#voiceTestStatus').textContent(),/Microsoft/);
  assert.equal(await page.locator('#voiceSelect').inputValue(),'amiya');
  console.log('PASS unsupported-language recovery opens settings without enabling online speech');
} finally { await browser.close(); }
