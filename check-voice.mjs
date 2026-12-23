import { chromium } from 'playwright';
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  const page = await browser.newPage();
  await page.addInitScript(() => { window.ttsCalls = 0; speechSynthesis.speak = () => window.ttsCalls++; });
  await page.route('**/api/chat', route => route.fulfill({json:{answer:'Hello. It is good to see you.', model:'voice-test'}}));
  await page.goto('http://127.0.0.1:4173');
  await page.locator('#prompt').fill('Voice test');
  const response = page.waitForResponse(r => r.url().endsWith('/api/voice'), {timeout:120000});
  await page.locator('#chatForm button.send-btn').click();
  const audio = await response;
  console.log('VOICE', audio.status(), audio.headers()['content-type'], (await audio.body()).length);
  await page.waitForFunction(() => document.querySelector('audio')?.readyState >= 2, {timeout:10000});
  console.log(await page.evaluate(() => ({ttsCalls:window.ttsCalls, status:document.querySelector('#moodText').textContent, duration:document.querySelector('audio').duration})));
} finally { await browser.close(); }
