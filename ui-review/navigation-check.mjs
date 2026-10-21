import {chromium} from 'playwright';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const browser=await chromium.launch();const results=[];
try{for(const width of [390,1440])for(const theme of ['dark','light']){
 const page=await browser.newPage({viewport:{width,height:900}});await page.addInitScript(t=>localStorage.setItem('buckets-theme',t),theme);
 await page.goto('http://127.0.0.1:4184/?screen=summary');
 await page.getByRole('link',{name:'Registrar movimiento',exact:true}).click();await page.getByRole('heading',{name:'Registrar movimiento',exact:true}).waitFor();assert.match(page.url(),/movimientos\/nuevo/);
 await page.goBack();await page.getByRole('heading',{name:'Tu día, en orden.'}).waitFor();
 const nav=page.getByRole('navigation',{name:'Navegación principal'});
 for(const [name,heading] of [['Cuentas','Cuentas'],['Sobres','Buckets'],['Historial','Buscar movimientos']]){
   await nav.getByRole('link',{name,exact:true}).click();await page.getByRole('heading',{name:heading,exact:true}).waitFor();assert.equal(await nav.getByRole('link',{name,exact:true}).getAttribute('aria-current'),'page');
 }
 for(const [name,heading] of [['Registrar movimiento','Movimientos'],['Contactos','Contactos'],['Cuenta corriente','Cuenta corriente compartida'],['Recuperos','Movimientos'],['Recurrentes','Recurrentes'],['Cuotas','Cuotas y compromisos'],['Reglas','Reglas por comercio'],['Reportes','Reportes financieros'],['Vincular Google','Google y tu cuenta Buckets'],['Conexiones','Conexiones con ChatGPT']]){
   if(await nav.count()===0)await page.goto('http://127.0.0.1:4184/?screen=summary');
   await nav.getByRole('button',{name:'Más',exact:true}).click();await page.getByRole('region',{name:'Más opciones'}).getByRole('link',{name,exact:true}).click();await page.getByRole('heading',{name:heading,exact:true}).waitFor();assert.equal(await page.getByRole('region',{name:'Más opciones'}).count(),0);
 }
 await page.getByRole('link',{name:'Volver a Buckets',exact:true}).click();
 await nav.getByRole('link',{name:'Cuentas',exact:true}).click();await page.getByRole('link',{name:/Cuenta bancaria/}).click();await page.getByRole('heading',{name:'Cuenta bancaria',exact:true}).waitFor();assert.match(page.url(),/accounts\//);
 await nav.getByRole('link',{name:'Sobres',exact:true}).click();await page.getByRole('link',{name:/Comida y compras/}).click();await page.getByRole('heading',{name:'Comida y compras',exact:true}).waitFor();assert.match(page.url(),/buckets\//);
 await page.getByRole('link',{name:'Avisos',exact:true}).click();await page.getByRole('button',{name:'Completar movimiento'}).waitFor();
 results.push({width,theme,primary:true,allSecondary:true,details:true,back:true,activeState:true});await page.close();
}fs.writeFileSync('ui-review/evidence/navigation.json',JSON.stringify(results,null,2));console.log('4 navigation scenarios passed (all destinations, detail links, back, active state)');}finally{await browser.close();}
