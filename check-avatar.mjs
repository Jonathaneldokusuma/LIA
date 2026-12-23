import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'msedge', headless: true });
try {
const p = await b.newPage();
p.on('pageerror', e => console.log('ERROR', e.stack));
p.on('console', m => console.log(m.type(), m.text()));
await p.goto('http://127.0.0.1:4173');
await p.waitForTimeout(6000);
console.log('STATUS', await p.locator('#avatarStatus').textContent());
console.log(await p.evaluate(() => { const m=window.liaLive2D?.internalModel?.coreModel; return {keys:Object.keys(m||{}),drawables:Object.keys(m?._model?.drawables||{}),orders:m?.getDrawableRenderOrders?.()}; }));
await p.screenshot({path:'voice/avatar-debug.png'});
await p.setViewportSize({width:390,height:844});
await p.waitForTimeout(1000);
await p.screenshot({path:'voice/avatar-mobile.png'});
} finally { await b.close(); }
