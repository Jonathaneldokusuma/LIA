import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const browser = await chromium.launch({headless:true});
try {
  const page = await browser.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/capabilities?**', route => route.fulfill({json:{capabilities:['thinking']}}));
  await page.route('**/api/history', route => route.fulfill({json:[]}));
  let sent;
  await page.route('**/api/chat', async route => {
    sent = route.request().postDataJSON();
    await route.fulfill({contentType:'application/x-ndjson', body:[
      {type:'status'}, {type:'draft',answer:'Working'},
      {type:'done',answer:'**Ready**\n```js\nconsole.log("<script>");\n```', language:'en', emotion:'happy',model:'test-model',stats:{seconds:1,tokensPerSecond:20},recalled:2}
    ].map(e => JSON.stringify(e)).join('\n') + '\n'});
  });
  await page.goto('http://127.0.0.1:4173');
  await page.locator('#speakToggle').uncheck();
  await page.locator('#deepThinking').check();
  await page.locator('#documentInput').setInputFiles({name:'project-notes.txt', mimeType:'text/plain', buffer:Buffer.from('Orchid uses PostgreSQL.')});
  await page.waitForFunction(() => document.querySelector('#attachmentName').textContent === 'project-notes.txt');
  await page.locator('#prompt').fill('remember that my test project is Orchid');
  await page.locator('.send-btn').click();
  await page.waitForFunction(() => document.querySelector('#modelBadge').textContent === 'test-model');
  assert.equal(sent.stream,true); assert.equal(sent.deep,true);
  assert.match(sent.messages.at(-1).content, /Orchid uses PostgreSQL/);
  assert.equal(await page.locator('#attachmentName').isVisible(),false);
  assert.equal(await page.locator('.message-body strong').last().textContent(),'Ready');
  assert.match(await page.locator('.message-body code').last().textContent(), /<script>/);
  assert.equal(await page.locator('.copy-code').count(),1);
  assert.equal(await page.locator('#stopReply').isVisible(),false);
  assert.equal(await page.locator('.send-btn').isEnabled(),true);
  assert.ok(await page.evaluate(() => JSON.parse(localStorage.getItem('lia-memories')).some(m => m.text.includes('Orchid'))));
  await page.route('**/api/chat', route => route.fulfill({contentType:'application/x-ndjson', body:'{"type":"error","error":"Test failure"}\n'}));
  await page.locator('#prompt').fill('retry this'); await page.locator('.send-btn').click();
  await page.waitForFunction(() => document.querySelector('#prompt').value === 'retry this');
  assert.match(await page.locator('.message').last().textContent(), /Test failure/);
  assert.deepEqual(errors, []);
  console.log('Browser upgrade checks passed: stream rendering, code safety, settings, explicit memory, error recovery.');
} finally {await browser.close();}
