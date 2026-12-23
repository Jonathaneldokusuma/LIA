import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const base = process.env.LIA_TEST_URL || 'http://127.0.0.1:4174';
const browser = await chromium.launch({channel:'msedge', headless:true});
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/history', route => route.fulfill({json:[]}));
  const preview = await readFile('voice/preview-id-natural.wav');
  let voiceRequest;
  let chatRequest;
  await page.route('**/api/voice', async route => {
    voiceRequest = route.request().postDataJSON();
    await route.fulfill({body:preview,contentType:'audio/wav'});
  });
  await page.route('**/api/chat', async route => {
    chatRequest = route.request().postDataJSON();
    await route.fulfill({json:{answer:'Bonjour, je suis Lia.',model:'test'}});
  });
  await page.goto(base);
  await page.locator('[data-view=settings]').click();
  await page.waitForFunction(() => document.querySelector('#languageSelect').options.length === 5);
  await page.locator('#languageSelect').selectOption('fr');
  await page.locator('#voiceSelect').selectOption('natural');
  await page.locator('#testVoice').click();
  await page.waitForFunction(() => !document.querySelector('#testVoice').disabled);
  assert.equal(voiceRequest.language,'fr');
  assert.equal(voiceRequest.mode,'natural');
  assert.match(voiceRequest.text,/Bonjour/);
  await page.reload();
  await page.locator('[data-view=settings]').click();
  await page.waitForFunction(() => document.querySelector('#languageSelect').value === 'fr');
  assert.equal(await page.locator('#voiceSelect').inputValue(),'natural');
  await page.locator('[data-view=chat]').click();
  await page.locator('#prompt').fill('Salut Lia');
  await page.locator('#chatForm').evaluate(form => form.requestSubmit());
  await page.waitForFunction(() => document.querySelector('#conversation').textContent.includes('Bonjour'));
  assert.equal(chatRequest.language,'fr');
  assert.equal(voiceRequest.language,'fr');
  await page.locator('[data-view=settings]').click();
  for (const width of [1280,390,320]) {
    await page.setViewportSize({width,height:800});
    await page.locator('#testVoice').scrollIntoViewIfNeeded();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  assert.deepEqual(errors,[]);
  console.log('PASS: language/mode selection, persistence, preview, chat language, responsive settings');
} finally { await browser.close(); }
