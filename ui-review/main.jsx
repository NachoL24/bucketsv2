import React,{useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import '../src/app/globals.css';
import {ConsentView} from '@/features/connections/consent';
import {ConnectionsView} from '@/features/connections/list';
import {GoogleLinkView} from '@/features/connections/google';
import {MobileShell} from '@/mobile-shell/shell';
import {MovimientosPage} from '@/features/movements/page';
import {MobileOverview} from '@/mobile-shell/overview';
import {OfflineSyncRuntime} from '@/components/offline-sync-runtime';
import {IndexedDbOutboxRepository} from '@/lib/offline/outbox';
import {IndexedDbOverviewSnapshotRepository} from '@/lib/offline/overview-snapshot-repository';
import {DASHBOARD_OVERVIEW_SNAPSHOT_VERSION} from '@/lib/offline/dashboard-overview-adapter';
import {AppearanceProvider} from '@/features/theme/provider';
import {AppNavigation} from '@/features/shell/app-navigation';

import {DashboardOverview} from '@/components/dashboard-overview';

import {SharedMovementForm} from '@/features/movements/shared-form';
import {MovementHistory} from '@/features/movements/history';
import {ContactsWorkspace} from '@/features/contacts/page';
import {RuleReview} from '@/features/rules/review';
import {RulesPage} from '@/features/rules/page';
import {ReportsPage} from '@/features/reports/page';
import {InstallmentsPage} from '@/features/installments/page';
import {NativeAccountCreate,NativeAccountDetail} from '@/mobile-shell/account-workspace';
import {NativeBucketCreate,NativeBucketDetail} from '@/mobile-shell/bucket-workspace';
import {NativeRecurringWorkspace,NativeRecoveryWorkspace} from '@/mobile-shell/recurring-workspace';
import Accounts from '@/app/(dashboard)/cuentas/page';
import Buckets from '@/app/(dashboard)/buckets/page';
import Contacts from '@/app/(dashboard)/contactos/page';
import Recurring from '@/app/(dashboard)/recurrentes/page';
import {AccountDetail} from '@/components/account-detail';
import {BucketDetail} from '@/components/bucket-detail';
import {ContactDetail} from '@/components/contact-detail';
import Login from '@/app/(auth)/login/login-form';
import Signup from '@/app/(auth)/signup/page';
import {NotificationReviewPage} from '@/features/notifications/page';
import {DashboardSettings} from '@/features/dashboard/settings';
import {Toaster} from '@/components/ui/sonner';
import {id,accounts,buckets,overview,options,client,setMode,answer,calls,extraData} from './fixtures';
const routes = {'/':'summary','/cuentas':'accounts','/buckets':'buckets','/movimientos':'movements','/movimientos/nuevo':'register','/historial':'history','/contactos':'contacts','/cuenta-corriente':'current','/recurrentes':'recurring','/reportes':'reports','/reglas':'rules','/cuotas':'installments','/notificaciones':'notifications','/google-link':'google','/oauth/connections':'connections','/oauth/consent':'consent','/login':'login','/signup':'signup','/recuperos':'recoveries'};
const screenForPath = path => routes[path] || (path.startsWith('/accounts/') ? 'account' : path.startsWith('/buckets/') ? path.endsWith(id(15)) ? 'payment' : 'bucket' : path.startsWith('/contactos/') ? 'contact' : null);
const params=new URLSearchParams(location.search);let initial=params.get('screen')||screenForPath(location.pathname)||'summary';
if (initial === 'history') history.replaceState(null,'',`/historial${location.search}`);
// Prevent any production API or authentication traffic. All replies are fixture-only.
window.reviewCalls=calls;
window.fetch=async(_url,init)=>{try{const {operation,input}=JSON.parse(init?.body||'{}');return new Response(JSON.stringify({data:await answer(operation,input)}),{status:200,headers:{'Content-Type':'application/json'}});}catch(error){return new Response(JSON.stringify({error:error.message}),{status:503});}};
if(initial==='offline'||initial==='cached'||initial==='nativeAccounts'){
 Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>false});
 if(initial==='offline'){const outbox=new IndexedDbOutboxRepository();window.reviewOutbox=outbox;await outbox.enqueue({clientMutationId:id(200),payload:{clientMutationId:id(200),type:'expense',amountFrom:'24800',accountFromId:id(1),description:'Compra pendiente de ejemplo'},createdAt:'2026-10-21T12:00:00Z'},id(99));await outbox.enqueue({clientMutationId:id(201),payload:{clientMutationId:id(201),type:'income',amountTo:'100000',accountToId:id(1),description:'Ingreso de ejemplo'},createdAt:'2026-10-21T12:00:00Z'},id(99));await outbox.markFailed(id(201),'Sin conexión de demo',id(99));await outbox.enqueue({clientMutationId:id(202),payload:{type:'income',amountTo:'999',accountToId:id(2),description:'Otro propietario de demo'},createdAt:'2026-10-21T12:00:00Z'},id(98));}
 if(initial==='cached'||initial==='nativeAccounts')await new IndexedDbOverviewSnapshotRepository().save({userId:id(99),version:DASHBOARD_OVERVIEW_SNAPSHOT_VERSION,capturedAt:'2026-10-20T12:00:00Z',payload:overview});
}
function App(){const [screen,setScreen]=useState(initial);const [state,setState]=useState(params.get('state')||'ready');const [registered,setRegistered]=useState(false);const [nativeAccountSelection,setNativeAccountSelection]=useState(null);setMode(state);
const navigate = href => { const url=new URL(href,location.origin);const destination=screenForPath(url.pathname);if(url.origin!==location.origin || !destination)return false;url.searchParams.set('screen',destination);history.pushState(null,'',url.pathname+url.search);setScreen(destination);window.scrollTo(0,0);return true; };
useEffect(()=>{const back=()=>setScreen(new URLSearchParams(location.search).get('screen')||screenForPath(location.pathname)||'summary');window.addEventListener('popstate',back);return()=>window.removeEventListener('popstate',back);},[]);
window.reviewNavigate=navigate;window.reviewPath=screen==='nativeAccounts'?'/cuentas':Object.keys(routes).find(path=>routes[path]===screen)||'/';
const standalone=['login','signup','google','consent','expired','connections','nativeLogin'].includes(screen);const Surface=standalone?'div':'main';
const transport={create:async(command)=>{calls.push({operation:'movementCreate',input:command});setRegistered(true);return 'saved';},previewRules:async()=>({chosen:null,candidates:[]})};
const views={nativeAccounts:()=>nativeAccountSelection?<NativeAccountDetail client={client} id={nativeAccountSelection.id} initialAction={nativeAccountSelection.action} onBack={()=>setNativeAccountSelection(null)} onArchive={()=>setNativeAccountSelection(null)}/>:<MobileOverview route="accounts" userId={id(99)} client={client} onSelectAccount={id=>setNativeAccountSelection({id})} onAccountAction={(id,action)=>setNativeAccountSelection({id,action})}/>,paymentShortfall:()=> <BucketDetail id={id(15)}/>,paymentExcess:()=> <BucketDetail id={id(15)}/>,paymentForeign:()=> <BucketDetail id={id(15)}/>,nativePaymentShortfall:()=> <NativeBucketDetail client={client} id={id(15)} accounts={accounts} buckets={buckets}/>,nativePaymentExcess:()=> <NativeBucketDetail client={client} id={id(15)} accounts={accounts} buckets={buckets}/>,nativePaymentForeign:()=> <NativeBucketDetail client={client} id={id(15)} accounts={accounts} buckets={buckets}/>,movements:()=> <MovimientosPage userId={id(99)}/>,offline:()=> <><OfflineSyncRuntime ownerUserId={id(99)}/><MovimientosPage userId={id(99)}/></>,cached:()=> <MobileOverview route="summary" userId={id(99)} client={client}/>,ruleReview:()=> <RuleReview decision={extraData('rulesPreview')} onApply={()=>calls.push({operation:'ruleApply'})} onBypass={()=>calls.push({operation:'ruleBypass'})} onCancel={()=>setScreen('rules')}/>,consent:()=> <ConsentView authorization={{scopes:['buckets:read','buckets:write'],clientId:'demo-client',resource:'https://demo.buckets.test'}} csrf="demo" accountLabel="persona@example.test"/>,expired:()=> <ConsentView/>,connections:()=> <ConnectionsView grants={[{id:id(80),clientId:'demo-client',scopes:['buckets:read'],createdAt:new Date('2026-10-20'),expiresAt:new Date('2026-11-20'),lastUsedAt:null,csrf:'demo'}]}/>,google:()=> <GoogleLinkView enabled linked={false} email="persona@example.test" action={async()=>{}}/>,nativeLogin:()=> <MobileShell initialRoute="login"/>,summary:()=> <DashboardOverview userId={id(99)} greeting="Demo"/>,register:()=> <><h1 className="mb-6 text-3xl font-semibold">Registrar movimiento</h1>{registered&&<p role="status">Movimiento simulado. No se guardó ningún dato.</p>}<SharedMovementForm options={options} optionsStatus={state==='loading'?'loading':state==='error'?'error':'ready'} onRefresh={()=>setState('ready')} transport={transport}/></>,accounts:()=> <Accounts/>,account:()=> <AccountDetail id={id(1)}/>,buckets:()=> <Buckets/>,bucket:()=> <BucketDetail id={id(10)}/>,payment:()=> <BucketDetail id={id(15)}/>,contacts:()=> <Contacts/>,contact:()=> <ContactDetail id={id(30)}/>,current:()=> <ContactsWorkspace client={client}/>,recurring:()=> <Recurring/>,history:()=> <MovementHistory client={client}/>,reports:()=> <ReportsPage client={client}/>,rules:()=> <RulesPage client={client}/>,installments:()=> <InstallmentsPage client={client}/>,nativeAccount:()=> <><NativeAccountCreate client={client} onCreated={()=>{}}/><NativeAccountDetail client={client} id={id(1)} onBack={()=>{}} onRefresh={()=>{}}/></>,nativeBucket:()=> <><NativeBucketCreate client={client} onCreated={()=>{}}/><NativeBucketDetail client={client} id={id(10)} onBack={()=>{}} onRefresh={()=>{}} accounts={accounts} buckets={buckets}/></>,nativeRecurring:()=> <NativeRecurringWorkspace client={client} accounts={accounts} buckets={buckets} onRefresh={()=>{}}/>,recoveries:()=> <NativeRecoveryWorkspace client={client} userId={id(99)} accounts={accounts} onRefresh={()=>{}}/>,notifications:()=> <NotificationReviewPage overview={{data:overview}} allowOfflineQueue={false} create={{mutateAsync:async(input)=>answer("notificationConfirm",input),isPending:false}} client={client} ownerUserId={id(99)}/>,settings:()=> <DashboardSettings userId={id(99)} client={client}>{()=> <p>Personalizá los módulos de tu resumen.</p>}</DashboardSettings>,login:()=> <Login/>,signup:()=> <Signup/>};
return <AppearanceProvider><span className="review-demo-label">Demo · datos ficticios</span><div className={screen==="summary"?"buckets-web":undefined} onClick={event=>{const anchor=event.target.closest?.('a[href]');if(!event.defaultPrevented && anchor && navigate(anchor.getAttribute('href')))event.preventDefault();}} onSubmit={event=>{if(event.target.getAttribute('action')?.startsWith('/oauth/')){event.preventDefault();calls.push({operation:'demoForm',input:Object.fromEntries(new FormData(event.target,event.nativeEvent.submitter))});}}}>{!standalone && <AppNavigation pathname={window.reviewPath} onSignOut={()=>navigate('/login')} renderLink={({children,href,onClick,group:_group,label:_label,...props})=><a {...props} href={href} onClick={event=>{event.preventDefault();onClick?.();navigate(href);}}>{children}</a>}/>}<Surface className={standalone?"review-standalone":"app-main app-surface"}><div className="mx-auto max-w-7xl">{params.get("inspect")==="1" && <div className="mb-6 flex flex-wrap items-center gap-3 rounded-xl border bg-card p-3"><span className="text-xs text-muted-foreground">Demo · componentes reales</span><label className="text-xs">Vista <select aria-label="Vista" className="ml-2 rounded border p-2" value={screen} onChange={e=>{setScreen(e.target.value);history.replaceState(null,'',`?screen=${e.target.value}`);}}>{Object.keys(views).map(k=><option key={k}>{k}</option>)}</select></label><label className="text-xs">Estado <select aria-label="Estado" className="ml-2 rounded border p-2" value={state} onChange={e=>setState(e.target.value)}>{['ready','empty','loading','error'].map(k=><option key={k}>{k}</option>)}</select></label></div>}<div key={`${screen}-${state}-${location.pathname}`} data-review-content>{(views[screen]||views.summary)()}</div></div></Surface><Toaster/></div></AppearanceProvider>}
createRoot(document.getElementById('root')).render(<App/>);
