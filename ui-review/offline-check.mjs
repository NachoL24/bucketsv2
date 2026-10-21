import { chromium } from 'playwright';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const browser = await chromium.launch();
const results = [];
try {
  for (const theme of ['light','dark']) for (const width of [390,1440]) {
    const page = await browser.newPage({viewport:{width,height:900}});
    await page.addInitScript(t => localStorage.setItem('buckets-theme',t),theme);
    await page.goto('http://127.0.0.1:4184/?screen=offline');
    const pending = page.getByRole('region',{name:'Movimientos pendientes de sincronización'});
    await pending.waitFor();
    assert.match(await pending.textContent(),/Compra pendiente de ejemplo/);
    assert.match(await pending.textContent(),/Error; se reintentará/);
    assert.equal(await page.evaluate(() => window.reviewCalls.some(c => c.operation==='movement.create')),false);
    await page.evaluate(() => {
      window.reviewSyncFailure = true;
      Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>true});
      window.dispatchEvent(new Event('online'));
    });
    await page.waitForFunction(async owner => {
      const rows = await window.reviewOutbox.pending(owner);
      return rows.length===2 && rows.every(row=>row.status==='failed');
    },id(99));
    const failed = await page.evaluate(owner => window.reviewOutbox.pending(owner),id(99));
    assert.ok(failed.every(row=>row.lastError==='Fallo de sincronización simulado'));
    await page.screenshot({path:`ui-review/evidence/sync-failed-${width}-${theme}.png`,fullPage:true});
    await page.evaluate(() => {
      window.reviewSyncFailure = false;
      window.dispatchEvent(new Event('online'));
    });
    await page.waitForFunction(async owner => (await window.reviewOutbox.pending(owner)).length===0,id(99));
    await pending.waitFor({state:'hidden'});
    const sent = await page.evaluate(() => window.reviewCalls.filter(c=>c.operation==='movement.create').map(c=>c.input));
    assert.equal(sent.length,4);
    assert.deepEqual(sent.slice(0,2).map(row=>row.clientMutationId).sort(),[id(200),id(201)]);
    assert.deepEqual(sent.slice(2).map(row=>row.clientMutationId).sort(),[id(200),id(201)]);
    const otherOwner = await page.evaluate(owner => window.reviewOutbox.pending(owner),id(98));
    assert.equal(otherOwner.length,1);
    assert.equal(otherOwner[0].attempts,0);
    await page.goto('http://127.0.0.1:4184/?screen=cached');
    await page.getByText(/Último resumen guardado/).waitFor();
    await page.getByRole('region',{name:'Panorama patrimonial'}).waitFor();
    await page.locator('.daily-wealth > details > summary').click();
    await page.getByRole('region',{name:'Patrimonio total'}).waitFor();
    results.push({theme,width,ownedOutboxVisible:true,noSyncWhileOffline:true,reconnectFailureVisible:true,retrySynced:true,stableMutationIds:true,otherOwnerUntouched:true,cachedSummaryVisible:true});
    await page.close();
  }
  fs.writeFileSync('ui-review/evidence/offline.json',JSON.stringify(results,null,2));
  console.log(`${results.length} offline/reconnect/failure/retry/owner/cache scenarios passed`);
} finally { await browser.close(); }
