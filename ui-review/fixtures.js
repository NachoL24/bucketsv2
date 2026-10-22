import fxDetails from "./fx-detail-data.json";
export const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
export const accounts=[{id:id(1),name:'Cuenta bancaria',type:'bank',currency:'ARS',balance:'1200000',paymentBucketId:null},{id:id(2),name:'Ahorro en dólares',type:'bank',currency:'USD',balance:'800',paymentBucketId:null},{id:id(3),name:'Visa',type:'credit_card',currency:'ARS',balance:'-200000',paymentBucketId:id(15)}];
export const buckets=[['Comida y compras','450000','600000'],['Transporte','120000','160000'],['Servicios','180000','200000'],['Alquiler','150000','150000'],['Viaje','500','1000'],['Pago Visa','200000',null]].map(([name,amount,target],i)=>({id:id(10+i),name,currency:i===4?'USD':'ARS',available:amount,firm:amount,monthlyTarget:target,goalTarget:null,isPaymentBucket:i===5,funding:[{sourceCurrency:i===4?'USD':'ARS',amount}],slices:[]}));
export const contacts=[{id:id(30),name:'Ana',balances:[{currency:'ARS',amount:'45000',direction:'contact_owes_user'}]}];
export const movements=[{id:id(40),type:'expense',description:'Compra de supermercado',occurredAt:'2026-10-21T12:00:00Z',currencyFrom:'ARS',amountFrom:'24800',currencyTo:null,amountTo:null,amount:'-24800',currency:'ARS',accountFromId:id(1),accountFrom:accounts[0],bucketId:id(10),bucket:buckets[0],sharedWith:null},{id:id(41),type:'income',description:'Ingreso de sueldo',occurredAt:'2026-10-20T12:00:00Z',currencyFrom:null,amountFrom:null,currencyTo:'ARS',amountTo:'900000',amount:'900000',currency:'ARS',accountTo:accounts[0]}];
movements.splice(1,0,{id:id(42),type:'expense',description:'Viaje en subte',occurredAt:'2026-10-21T11:00:00Z',currencyFrom:'ARS',amountFrom:'1200',currencyTo:null,amountTo:null,amount:'-1200',currency:'ARS',accountFromId:id(1),accountFrom:accounts[0],bucketId:id(11),bucket:buckets[1],sharedWith:null});
export const overview={accounts,buckets,toAssign:[{currency:'ARS',amount:'100000'},{currency:'USD',amount:'300'}],reconciliation:[{currency:'ARS',isReconciled:true,realBalance:'1200000',allocations:'1100000',toAssign:'100000',unexplainedDifference:'0'},{currency:'USD',isReconciled:true,realBalance:'800',allocations:'500',toAssign:'300',unexplainedDifference:'0'}],fxRateUsdArs:'1250',netWorth:{assetsByCurrency:[{currency:'ARS',amount:'1200000'},{currency:'USD',amount:'800'}],cardDebtByCurrency:[{currency:'ARS',amount:'200000'}],contactCreditByCurrency:[{currency:'ARS',amount:'45000'}],contactDebtByCurrency:[],legacyRecoveryByCurrency:[],netWorthByCurrency:[{currency:'ARS',amount:'1045000'},{currency:'USD',amount:'800'}],netWorthArs:'2045000',netWorthUsd:'1636'},summary:{totals:[{currency:'ARS',real:'1200000',debt:'-200000',toAssign:'100000'},{currency:'USD',real:'800',debt:'0',toAssign:'300'}],overspentBucketIds:[],reconciliationIssues:[],recoveryTotals:[{currency:'ARS',total:'45000',count:1}],recentMovements:movements}};
export const options={accounts,buckets,contacts,fxRateUsdArs:'1250'};
export const bucketDetail={...buckets[0],goalDeadline:null,history:[{month:'2026-10-01',allocated:'600000',transferred:'0',spent:'150000',available:'450000'}],debt:null,fxRateUsdArs:'1250',movements:movements.map(m=>({...m,firmDelta:m.amount,reserveDelta:null}))};
export const accountDetail={...accounts[0],movements};
export const reports={methodology:'Datos ficticios · importes nominales por moneda',fxRateUsdArs:'1250',totals:[{currency:'ARS',income:'900000',expenses:'211000',net:'689000'}],monthly:[{month:'2026-10',currency:'ARS',income:'900000',expenses:'211000',net:'689000'}],categories:[{bucketId:id(10),name:'Comida y compras',currency:'ARS',amount:'150000',total:'150000'}],worth:[{month:'2026-10',netWorthByCurrency:[{currency:'ARS',amount:'1045000'},{currency:'USD',amount:'800'}],byCurrency:[{currency:'ARS',amount:'1045000'},{currency:'USD',amount:'800'}],convertedArs:'2045000',convertedUsd:'1636'}],bucketTrends:[]};
export function dataFor(operation,input={}){
 if(operation === "bucket.detail" || operation === "bucketDetail") { const detail=Object.values(fxDetails).find(row=>row.id===input.id); if(detail)return detail; }
 const extra=extraData(operation,input);if(extra!==undefined)return extra;
 const values={featureOptions:options,notificationContext:overview,accountDetail:{...accountDetail,...accounts.find(row=>row.id===input.id)},bucketDetail,reports,history:{items:movements,rows:movements.map(m=>({...m,accountFrom:m.accountFrom?.name,accountTo:m.accountTo?.name,bucket:m.bucket?.name})),accounts,buckets,count:3,total:3,page:0,pageSize:50,options:{accounts,buckets,contacts},totals:[]},contactsWorkspace:{contacts:contacts.map(c=>({...c,balances:c.balances.map(b=>({...b,credit:b.amount,debt:'0',net:b.amount}))})),detail:{...contacts[0],entries:[],settlements:[]},legacy:[]},rulesList:[],rulesAudit:[],installmentList:{projection:[],series:[]},recurrentRuleList:[],recurrentRuleListReminders:[{id:id(70),description:'Alquiler',amountExpected:'150000',currency:'ARS',scheduledFor:'2026-10-24T12:00:00Z',status:'pending'},{id:id(71),description:'Tarjeta Visa',amountExpected:'200000',currency:'ARS',scheduledFor:'2026-10-28T12:00:00Z',status:'pending'}],recoveryList:[],recentMovements:movements,notificationList:[],dashboardGet:{version:1,order:['health','money','cards','activity','accounts','recoveries','distribution','worth'],hidden:[]}};
 if(operation==='overview.get')return paymentFixture()?.overview ?? overview;
 if(operation==='account.getReconciliation')return undefined;
 if(operation==='account.detail')return {...accountDetail,...accounts.find(row=>row.id===input.id)};
 if(operation==='bucket.detail')return input.id===id(15)?paymentFixture()?.detail ?? {...bucketDetail,...buckets[5],debt:'200000',slices:[]}:bucketDetail;
 if(operation==='contact.list')return contacts;
 if(operation==='contact.detail')return {...contacts[0],entries:[]};
 if(operation==='movement.list')return movements;
 if(operation==='recovery.list'||operation==='recurrentRule.list'||operation==='recurrentRule.pendingReminders')return [];
 return values[operation]??[];
}
export let mode='ready';export function setMode(value){mode=value;}
export async function answer(operation,input){calls.push({operation,input});if(operation==='movement.create' && globalThis.reviewSyncFailure)throw Error('Fallo de sincronización simulado');if(mode==='error')throw Error('No hay conexión. Reintentá cuando vuelva internet.');if(mode==='loading')return new Promise(()=>{});let data=dataFor(operation,input);if(mode==='empty')data=emptyData(data,operation);return structuredClone(data);}
export const client=new Proxy({}, {get:(_,operation)=>async(input)=>answer(operation,input)});

// Additional projections are synthetic; recorded actions never reach a server.
export const calls=[];
const entries=[{id:id(90),kind:'adjustment',description:'Saldo inicial de ejemplo',amount:'45000',currency:'ARS',balanceAfter:'45000',createdAt:'2026-10-19T12:00:00Z',sourceMovementId:null,settlementId:null,reversesEntryId:null}];
const settlements=[{id:id(91),direction:'receive',amount:'10000',currency:'ARS',reason:'Cobro parcial de ejemplo',reversedAt:null}];
export const rules=[{id:id(92),name:'Supermercado',priority:100,mode:'propose',enabled:true,conditions:{merchantContains:'super',currency:'ARS'},action:{bucketId:id(10)},actions:{bucketId:id(10)}}];
export const recovery={id:id(93),amount:'45000',currency:'ARS',movement:{sharedWith:'Ana',description:'Cena compartida de ejemplo'}};
export const installment={id:id(94),description:'Bicicleta de ejemplo',card:'Visa',cardId:id(3),bucketId:id(11),currency:'ARS',total:'120000',remaining:'80000',count:3,events:[{id:id(99),createdAt:'2026-10-20T12:00:00Z',kind:'created',detail:null}],items:[{id:id(95),number:2,dueDate:'2026-10-28',amount:'40000',status:'planned'}]};
export const candidate={id:id(96),source:'Demo Bank',sources:['Demo Bank'],amount:'24800',currency:'ARS',direction:'expense',confidence:'high',occurredAt:'2026-10-21T12:00:00Z',merchant:'Supermercado de ejemplo',accountHint:'Cuenta bancaria',status:'needs_review'};
export function extraData(operation,input={}){
 if(operation==='bucketDetail' && input.id===id(15))return paymentFixture()?.detail ?? {...bucketDetail,...buckets[5],debt:'200000',slices:[]};
 if(operation==='account.getReconciliation'||operation==='accountReconciliation'||operation==='accountGetReconciliation')return {computedBalance:'1200000',currency:'ARS',latestBankSnapshot:null,movements:[]};
 if(operation==='contactsWorkspace')return {contacts:contacts.map(c=>({...c,balances:c.balances.map(b=>({...b,credit:b.amount,debt:'0',net:b.amount}))})),detail:{...contacts[0],entries,settlements},legacy:[]};
 if(operation==='contact.detail')return {...contacts[0],entries};
 if(operation==='rulesList')return rules;
 if(operation==='rulesPreview')return {explanation:'La regla de ejemplo propone Comida y compras.',chosen:{id:id(92),name:'Supermercado',mode:'propose',version:'demo'},candidates:[],summary:{account:'Cuenta bancaria',bucket:'Comida y compras',ownAmount:'24800',currency:'ARS',sharedWith:null}};
 if(operation==='installmentList')return {projection:[{month:'2026-10',currency:'ARS',total:'40000'}],series:[installment]};
 if(operation==='recoveryList'||operation==='recovery.list')return [recovery];
 if(operation==='recurrentRuleList'||operation==='recurrentRule.list')return [{id:id(97),name:'Alquiler',amountExpected:'150000',currency:'ARS',accountId:id(1),bucketId:id(13),frequency:'monthly',dayOfMonth:24,dayOfWeek:null,active:true,nextRunAt:'2026-10-24T12:00:00Z'}];
 if(operation==='recurrentRule.pendingReminders')return dataFor('recurrentRuleListReminders');
 if(operation==='historyExport')return {csv:'description,amount,currency\nDemo,1000,ARS\n'};
 if(operation==='recoverySettle'){const amount=String(input.amount);return {remaining:String(45000-Number(amount)),settledAmount:amount,currency:'ARS',paymentBucketId:null,reservedAmount:'0',unallocatedAmount:amount,allocationReason:'cash_expense'};}
 if(operation==='contactsCreate')return {...contacts[0],id:id(98)};
 if(/Create|Update|Save|Confirm|Skip|Archive|Settle|Opening|Reverse/.test(operation))return {id:id(98),ok:true};
 return undefined;
}
export function emptyData(data,operation){
 if(Array.isArray(data))return [];
 if(operation==='overview.get')return {...overview,accounts:[],buckets:[],toAssign:[],reconciliation:[],netWorth:{...overview.netWorth,assetsByCurrency:[],cardDebtByCurrency:[],contactCreditByCurrency:[],netWorthByCurrency:[],netWorthArs:null,netWorthUsd:null},summary:{...overview.summary,totals:[],recoveryTotals:[],recentMovements:[]}};
 if(operation==='contactsWorkspace')return {contacts:[],detail:null,legacy:[]};
 if(operation==='installmentList')return {projection:[],series:[]};
 if(operation==='reports')return {...reports,totals:[],monthly:[],categories:[],worth:[],bucketTrends:[]};
 if(operation==='history')return {...data,items:[],rows:[],count:0,total:0};
 return data;
}

// Explicit, internally consistent demo snapshots for reserve branches.
function paymentFixture() {
 const screen = new URLSearchParams(location.search).get('screen') || '';
 if(!/payment(shortfall|excess|foreign)/i.test(screen)) return null;
 const shortfall = /shortfall/i.test(screen), excess = /excess/i.test(screen);
 const payment = {...buckets[5],firm:excess?'250000':'200000',available:excess?'250000':shortfall?'200000':'250000'};
 const detail = {...bucketDetail,...payment,funding:[{sourceCurrency:'ARS',amount:payment.firm}],history:[],movements:[],debt:shortfall?'250000':'200000',slices:!shortfall&&!excess?[{currency:'USD',amount:'40'}]:[]};
 const demoAccounts=accounts.map(row=>row.id===id(3)&&shortfall?{...row,balance:'-250000'}:row);
 const totals=overview.summary.totals.map(row=>row.currency==='ARS'?{...row,debt:shortfall?'-250000':'-200000',toAssign:excess?'50000':'100000'}:{...row,toAssign:!shortfall&&!excess?'260':'300'});
 const toAssign=totals.map(row=>({currency:row.currency,amount:row.toAssign}));
 return {detail,overview:{...overview,accounts:demoAccounts,buckets:buckets.map(row=>row.id===payment.id?payment:row),toAssign,reconciliation:overview.reconciliation.map(row=>({...row,toAssign:toAssign.find(value=>value.currency===row.currency).amount,allocations:row.currency==='ARS'?(excess?'1150000':'1100000'):(!shortfall&&!excess?'540':'500')})),summary:{...overview.summary,totals},netWorth:shortfall?{...overview.netWorth,cardDebtByCurrency:[{currency:'ARS',amount:'250000'}],netWorthByCurrency:[{currency:'ARS',amount:'995000'},{currency:'USD',amount:'800'}],netWorthArs:'1995000',netWorthUsd:'1596'}:overview.netWorth}};
}
