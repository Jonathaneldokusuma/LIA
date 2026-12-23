import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({channel:'msedge',headless:true});
try {
  const page=await browser.newPage({viewport:{width:1280,height:900}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:4173');
  await page.click('[data-view="arknights"]');
  await page.locator('#akOperators details').first().waitFor();
  await page.fill('#akSearch','Thorns');
  await page.waitForTimeout(800);
  assert.match(await page.locator('#akOperators').textContent(),/Thorns/);
  await page.screenshot({path:'games/arknights/panel-desktop.png'});
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:'games/arknights/panel-mobile.png'});
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
  await page.click('[data-view="chat"]');
  assert(await page.locator('#chatView').evaluate(el=>el.classList.contains('active-view')));
  assert.deepEqual(errors,[]);
  console.log('PASS game panel, operator search, navigation, mobile overflow');
}finally{await browser.close();}
