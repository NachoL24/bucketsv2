import {chromium} from 'playwright';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {auditRenderedUI} from './audit-browser.mjs';
const browser=await chromium.launch();const results=[];
try{for(const [width,height] of [[390,844],[834,1194],[1194,834],[1280,716],[1440,900]])for(const theme of ['dark','light']){
 const page=await browser.newPage({viewport:{width,height}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(t=>localStorage.setItem('buckets-theme',t),theme);
 await page.goto('http://127.0.0.1:4184/?screen=summary');await page.waitForTimeout(350);
 const audit=await page.evaluate(auditRenderedUI);assert.equal(audit.overflow,false);assert.deepEqual(audit.clippedControls,[]);assert.deepEqual(audit.contrastFailures,[]);assert.deepEqual(errors,[]);
 const envelopes=page.locator('.daily-envelope');
 assert.equal(await envelopes.count(),4);
 assert.equal(await envelopes.filter({hasText:/Viaje.*USD 500/}).count(),1);
 assert.equal(await page.locator('.daily-movement').count(),3);
 const register=page.getByRole('link',{name:'Registrar movimiento',exact:true});
 const content=await page.locator('main').boundingBox();
 assert.ok(content.y+content.height <= (await register.boundingBox()).y);
 const themeSelect=page.getByRole('combobox',{name:'Tema'});
 assert.equal(await themeSelect.isVisible(),width>=1024);
 await page.getByRole('link',{name:'Registrar movimiento',exact:true}).focus();assert.equal(await page.getByRole('link',{name:'Registrar movimiento',exact:true}).evaluate(e=>e===document.activeElement),true);
 await page.getByRole('button',{name:'Más',exact:true}).click();const more=page.getByRole('region',{name:'Más opciones'});for(const name of ['Contactos','Cuenta corriente','Recuperos','Recurrentes','Cuotas','Reglas','Reportes','Vincular Google','Conexiones'])await more.getByRole('link',{name,exact:true}).waitFor();
 assert.ok(await themeSelect.isVisible());
 await themeSelect.selectOption(theme==='dark'?'light':'dark');
 await themeSelect.selectOption(theme);
 await page.getByRole('button',{name:'Más',exact:true}).click();
 await page.screenshot({path:`ui-review/evidence/fidelity/summary-${theme}-${width}.png`,fullPage:true});results.push({width,theme,...audit,errors});await page.close();
}fs.writeFileSync('ui-review/evidence/fidelity/qa.json',JSON.stringify(results,null,2));console.log(`${results.length} Summary viewport/theme audits passed`);}finally{await browser.close();}
