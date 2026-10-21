import {chromium} from 'playwright';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {auditRenderedUI} from './audit-browser.mjs';
const browser=await chromium.launch();const results=[];
try{for(const width of [390,1440])for(const theme of ['dark','light']){
 const page=await browser.newPage({viewport:{width,height:900}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(t=>localStorage.setItem('buckets-theme',t),theme);
 await page.goto('http://127.0.0.1:4184/?screen=summary');await page.waitForTimeout(350);
 const audit=await page.evaluate(auditRenderedUI);assert.equal(audit.overflow,false);assert.deepEqual(audit.clippedControls,[]);assert.deepEqual(audit.contrastFailures,[]);assert.deepEqual(errors,[]);
 assert.equal(await page.locator('.daily-envelope').count(),4);assert.equal(await page.locator('.daily-foreign').count(),1);
 await page.getByRole('link',{name:'Registrar movimiento',exact:true}).focus();assert.equal(await page.getByRole('link',{name:'Registrar movimiento',exact:true}).evaluate(e=>e===document.activeElement),true);
 await page.getByRole('button',{name:'Más',exact:true}).click();const more=page.getByRole('region',{name:'Más opciones'});for(const name of ['Registrar movimiento','Contactos','Cuenta corriente','Recuperos','Recurrentes','Cuotas','Reglas','Reportes','Vincular Google','Conexiones'])await more.getByRole('link',{name,exact:true}).waitFor();
 await page.getByRole('button',{name:'Más',exact:true}).click();
 await page.screenshot({path:`ui-review/evidence/fidelity/summary-${theme}-${width}.png`,fullPage:true});results.push({width,theme,...audit,errors});await page.close();
}fs.writeFileSync('ui-review/evidence/fidelity/qa.json',JSON.stringify(results,null,2));console.log('4 Summary viewport/theme audits passed; all 10 secondary destinations accessible');}finally{await browser.close();}
