import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const browser = await chromium.launch({channel:'msedge',headless:true});
try {
  const page = await browser.newPage();
  await page.route('**/api/history', route => route.fulfill({json:Array.from({length:60}, (_,i) => ({role:i%2?'assistant':'user',content:'A long conversation. '.repeat(15),date:new Date().toISOString()}))}));
  await page.goto('http://127.0.0.1:4173');
  for (const [width,height] of [[1280,900],[390,844],[320,640]]) {
    await page.setViewportSize({width,height});
    await page.waitForTimeout(200);
    for (const position of [0,100000]) {
      await page.locator('#conversation').evaluate((el,y) => {el.scrollTop=y;},position);
      for (const selector of ['.stage','#chatForm']) {
        const box = await page.locator(selector).boundingBox();
        assert.ok(box.y >= 0 && box.y + box.height <= height, `${selector} visible at ${width}`);
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth));
    }
  }
  console.log('PASS: avatar and composer stay visible with 60 messages on desktop/mobile');
} finally { await browser.close(); }
