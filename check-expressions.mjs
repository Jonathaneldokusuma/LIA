import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const browser = await chromium.launch({channel:'msedge', headless:true});
try {
  const page = await browser.newPage({viewport:{width:1280,height:900}});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:4173');
  await page.waitForFunction(() => !!window.liaLive2D);
  await page.evaluate(() => window.liaLive2D.internalModel.on('beforeModelUpdate', () => {
    const core = window.liaLive2D.internalModel.coreModel;
    window.renderedFace = {mouth:core.getParameterValueById('ParamMouthForm'), open:core.getParameterValueById('ParamMouthOpenY')};
  }));
  const readings = {};
  for (const emotion of ['happy','empathetic','curious']) {
    await page.evaluate(emotion => { window.liaEmotion = emotion; window.liaEmotionAt = performance.now(); }, emotion);
    await page.waitForTimeout(900);
    readings[emotion] = await page.evaluate(() => window.renderedFace.mouth);
    await page.screenshot({path:`voice/expression-${emotion}.png`});
  }
  assert(readings.happy > .6, JSON.stringify(readings));
  assert(readings.empathetic < -.2, JSON.stringify(readings));
  await page.evaluate(() => {window.liaSpeaking = true; window.liaMouthLevel = () => .7;});
  await page.waitForTimeout(600);
  assert(await page.evaluate(() => window.renderedFace.open > .5));
  await page.evaluate(() => {window.liaSpeaking = false; window.liaEmotionAt = -20000;});
  await page.waitForTimeout(900);
  assert(await page.evaluate(() => Math.abs(window.renderedFace.mouth) < .02));
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:'voice/expression-mobile.png'});
  await page.click('[data-view="settings"]');
  await page.selectOption('#voiceSelect', 'online');
  assert.match(await page.locator('#settingsView .voice-note').first().textContent(), /Microsoft/);
  assert(await page.locator('#languageSelect option').count() > 100);
  await page.screenshot({path:'voice/expression-settings-mobile.png'});
  assert.deepEqual(errors, []);
  console.log('Expression transitions, lip sync, idle reset, and language settings passed', readings);
} finally { await browser.close(); }
