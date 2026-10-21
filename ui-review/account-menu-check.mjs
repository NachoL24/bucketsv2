import {chromium} from 'playwright';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {auditRenderedUI} from './audit-browser.mjs';
const browser=await chromium.launch();const results=[];
try{for(const width of [390,1440])for(const theme of ['dark','light'])for(const screen of ['accounts','nativeAccounts']){
 const page=await browser.newPage({viewport:{width,height:900}});page.setDefaultTimeout(6000);page.on('dialog',dialog=>dialog.accept());await page.addInitScript(t=>localStorage.setItem('buckets-theme',t),theme);
 const visit=()=>page.goto(`http://127.0.0.1:4184/?screen=${screen}`);
 await visit();const trigger=page.getByRole('button',{name:'Acciones de Cuenta bancaria',exact:true});await trigger.waitFor();
 assert.equal(await page.getByRole('button',{name:'Ajustar saldo',exact:true}).count(),0);
 const height=await trigger.evaluate(el=>el.closest('[data-slot=card]').getBoundingClientRect().height);assert.ok(height<230,`compact card ${height}`);
 const before=page.url();await trigger.click();const menu=page.getByRole('menu',{name:'Acciones de Cuenta bancaria',exact:true});await menu.waitFor();assert.equal(page.url(),before);
 assert.deepEqual(await menu.getByRole('menuitem').allTextContents(),['Ajustar saldo','Reconciliar','Editar','Archivar']);
 assert.equal(await menu.evaluate(el=>!el.closest('[data-slot=card]')),true);
 const bounds=await menu.boundingBox();assert.ok(bounds.x>=0&&bounds.y>=0&&bounds.x+bounds.width<=width+1&&bounds.y+bounds.height<=901);
 const audit=await page.evaluate(auditRenderedUI);assert.deepEqual(audit.contrastFailures,[]);assert.equal(audit.overflow,false);
 await page.screenshot({path:`ui-review/evidence/account-menu-${screen}-${width}-${theme}.png`,fullPage:true});
 await page.keyboard.press('Escape');await menu.waitFor({state:'hidden'});await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Acciones de Cuenta bancaria');
 await page.keyboard.press('ArrowDown');await menu.waitFor();await page.waitForFunction(()=>document.activeElement?.getAttribute('role')==='menuitem');await page.keyboard.press('End');await page.waitForFunction(()=>document.activeElement?.textContent==='Archivar');await page.keyboard.press('Home');await page.waitForFunction(()=>document.activeElement?.textContent==='Ajustar saldo');await page.keyboard.press('Escape');await menu.waitFor({state:'hidden'});
 await trigger.click();await menu.waitFor();await page.getByRole('heading',{name:'Cuentas',exact:true}).click();await menu.waitFor({state:'hidden'});
 await page.getByRole('button',{name:'Acciones de Visa',exact:true}).click();const creditMenu=page.getByRole('menu',{name:'Acciones de Visa',exact:true});await creditMenu.waitFor();assert.deepEqual(await creditMenu.getByRole('menuitem').allTextContents(),['Editar','Archivar']);await page.keyboard.press('Escape');
 for(const action of ['Editar','Ajustar saldo','Reconciliar','Archivar']){
  await visit();await page.getByRole('button',{name:'Acciones de Cuenta bancaria',exact:true}).click();await page.getByRole('menuitem',{name:action,exact:true}).click();
  const native=screen==='nativeAccounts';let operation;
  if(!native && action!=='Archivar')await page.waitForFunction(()=>document.querySelector('[role=dialog]')?.contains(document.activeElement));
  if(action==='Editar'){operation=native?'accountUpdate':'account.update';await page.getByLabel('Nombre',{exact:true}).fill('Cuenta de prueba');await page.getByRole('button',{name:native?'Guardar nombre':'Guardar',exact:true}).click();}
  if(action==='Ajustar saldo'){operation=native?'accountSetBalance':'account.setBalance';await page.getByLabel('Saldo real',{exact:true}).fill('1199000');await page.getByRole('button',{name:native?'Guardar ajuste':'Ajustar',exact:true}).click();}
  if(action==='Reconciliar'){operation=native?'accountReconcile':'account.reconcile';await page.getByLabel(native?'Saldo del banco':'Saldo en el banco',{exact:true}).fill('1200000');await page.getByRole('button',{name:native?'Guardar conciliación':'Guardar',exact:true}).click();}
  if(action==='Archivar')operation=native?'accountArchive':'account.archive';
  await page.waitForFunction(op=>window.reviewCalls.some(call=>call.operation===op),operation);
 }
 results.push({width,theme,screen,height,keyboard:true,escapeFocus:true,outsideClick:true,portalUnclipped:true,cardLinkSeparate:true,allActions:true,creditRestrictions:true});await page.close();console.log(`${screen} ${theme} ${width}: menu passed`);
}fs.writeFileSync('ui-review/evidence/account-menu.json',JSON.stringify(results,null,2));console.log('8 account-menu scenarios passed');}finally{await browser.close();}
