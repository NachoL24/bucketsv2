import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";

test("compact phone content preserves amounts and responsive controls", async ({ page }, info) => {
  test.setTimeout(120_000);
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (!["localhost", "127.0.0.1"].includes(url.hostname) || url.pathname !== "/buckets_test") throw new Error("Isolated QA database required");
  const db = new PrismaClient();
  const email = `compact-${Date.now()}@buckets.app`;
  const password = "synthetic-compact-password";
  try {
    await page.setViewportSize({width:390,height:844});
    await page.goto("/signup");
    await page.getByPlaceholder("Email").fill(email);
    await page.getByPlaceholder("Password (mín. 8)").fill(password);
    await page.getByRole("button", { name: "Crear cuenta" }).click();
    await page.waitForURL("**/login");
    const user = await db.user.update({where:{email}, data:{fxRateUsdArs:"1600"}});
    const bank = await db.account.create({data:{userId:user.id,name:"Banco de prueba",type:"bank",currency:"ARS"}});
    const dollars = await db.account.create({data:{userId:user.id,name:"Dólares de prueba",type:"bank",currency:"USD"}});
    const payment = await db.bucket.create({data:{userId:user.id,name:"Pago Mastercard",currency:"USD"}});
    const card = await db.account.create({data:{userId:user.id,name:"Mastercard",type:"credit_card",currency:"USD",paymentBucketId:payment.id}});
    const bucket = await db.bucket.create({data:{userId:user.id,name:"Alquiler, servicios, expensas e impuestos",currency:"ARS"}});
    const reserve = await db.bucket.create({data:{userId:user.id,name:"Fondo de reserva",currency:"ARS"}});
    await db.bucketPeriod.create({data:{bucketId:reserve.id,allocated:"3200000",sourceCurrency:"ARS",periodStart:new Date("2026-12-01")}});
    // Use independently invented, fictional values only; never copy real transactions or screenshots.
    await db.movement.createMany({data:[
      {userId:user.id,type:"income",accountToId:bank.id,amountTo:"8200000",currencyTo:"ARS",occurredAt:new Date("2026-12-16T15:00:00Z"),description:"Ingreso sintético"},
      {userId:user.id,type:"credit_expense",accountToId:card.id,amountTo:"138.47",currencyTo:"USD",occurredAt:new Date("2026-12-18T23:00:00Z"),bucketId:bucket.id,bucketDelta:"-221552",description:"Comida de ejemplo · CLP 142.396,81 · USD estimados, pendiente conciliar resumen"},
      {userId:user.id,type:"credit_expense",accountToId:card.id,amountTo:"14.62",currencyTo:"USD",occurredAt:new Date("2026-12-17T22:00:00Z"),bucketId:bucket.id,bucketDelta:"-11696",sharedWith:"Contacto prueba",aRecuperar:"7.31",description:"Compra compartida de ejemplo"},
      {userId:user.id,type:"expense",accountFromId:bank.id,amountFrom:"327000",currencyFrom:"ARS",occurredAt:new Date("2026-12-17T20:00:00Z"),description:"Descripción muy larga para probar el ancho de la pantalla",bucketId:bucket.id,bucketDelta:"-327000"},
      {userId:user.id,type:"exchange",accountFromId:bank.id,accountToId:dollars.id,amountFrom:"128000",currencyFrom:"ARS",amountTo:"80",currencyTo:"USD",fxRate:"1600",occurredAt:new Date("2026-12-17T19:00:00Z"),description:"Cambio sintético"},
    ]});
    // Protected balances are synthetic, not user records.
    await db.budgetMonthClose.create({data:{userId:user.id,month:"2026-11",cutoff:new Date("2026-12-01T03:00:00Z"),currency:"ARS",formatVersion:1,previewHash:"0".repeat(64),snapshot:{protectedAccountIds:[],protectedBuckets:[{bucketId:reserve.id}],offsets:[],nativeCashOffsets:[]}}});
    await page.getByPlaceholder("Email").fill(email);
    await page.getByPlaceholder("Password").fill(password);
    await page.getByRole("button",{name:"Entrar"}).click();
    await expect(page.getByRole("heading",{name:"Inicio",exact:true})).toBeVisible();
    await page.getByLabel("Tema",{exact:true}).selectOption("light");
    for(const path of ["/","/buckets","/historial"]){
      await page.goto(path);
      const target = path==="/historial" ? page.locator(".history-row-summary").filter({hasText:"Comida de ejemplo"}) : path==="/buckets" ? page.locator(".budget-row").filter({hasText:"Alquiler, servicios"}) : page.locator(".daily-assignment");
      await expect(target).toBeVisible();
      for(const width of [320,360,390,840,1024]){
        await page.setViewportSize({width,height:844});
        await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
        const overflow = await target.evaluate(e=>e.scrollWidth-e.clientWidth);
        expect(overflow,`${path} at ${width}`).toBeLessThanOrEqual(1);
        if(path==="/historial"){
          const amount=target.locator(".history-row-amount");
          await expect(amount).toContainText("−US$ 138,47");
          const title=await target.locator(".history-row-text").boundingBox();
          const value=await amount.boundingBox();
          expect(value!.x).toBeGreaterThanOrEqual(title!.x+title!.width-1);
        }
      }
      await page.setViewportSize({width:390,height:844});
      await page.mouse.move(0,0);
      await page.screenshot({style:"nextjs-portal{display:none!important}",path:info.outputPath(`compact-${path.replaceAll("/","")||"home"}.png`)});
    }
    const summary=page.locator(".history-row-summary").filter({hasText:"Compra compartida de ejemplo"});
    await expect(summary).toContainText("US$ 7,31");
    await summary.click();
    await expect(page.getByLabel("Detalle del gasto")).toBeVisible();
    const exchange=page.locator(".history-row-summary").filter({hasText:"Cambio sintético"});
    await expect(exchange).toContainText("$ 128.000,00");
    await expect(exchange).toContainText("US$ 80,00");
    await exchange.click();
    await expect(page.getByRole("button",{name:"Convertir asignaciones"})).toBeVisible();
    await page.locator(".history-row-summary").filter({hasText:"Descripción muy larga"}).click();
    await expect(page.getByRole("button",{name:"Corregir pago a tarjeta"})).toBeVisible();
    await page.getByText("Resumen de movimientos",{exact:true}).click();
    await expect(page.getByText(/USD: salidas/)).toBeVisible();
    await page.getByLabel("Tema",{exact:true}).selectOption("dark");
    await expect(page.locator("html")).toHaveClass(/dark/);
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  } finally { await db.$disconnect(); }
});
