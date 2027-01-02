/* ================= STORAGE ================= */
function cleanId(s){
  return String(s==null?'':s)
    .replace(/[\u00a0\u1680\u2000-\u200d\u2028-\u202f\u205f\u3000\ufeff]/g,'')
    .replace(/\s+/g,'')
    .replace(/^["'<]+/,'').replace(/["'>,;.]+$/,'');
}
/* Google OAuth client ID + main/backup spreadsheet IDs live in config.js - easy to edit. */
let GOOGLE_CLIENT_ID=cleanId(window.HISAB_GOOGLE_CLIENT_ID);   // stray spaces / quotes from a copy-paste would make Google answer 401: invalid_client
let SPREADSHEET_ID=String(window.HISAB_SPREADSHEET_ID||'').trim();
let BACKUP_SPREADSHEET_ID=String(window.HISAB_BACKUP_SPREADSHEET_ID||'').trim();
/* Which copy of the app a phone is running. Bump this on every release that changes the
   app itself (it is shown on the Google Sheet tab and in the 🩺 setup check), so two
   phones can be compared: a phone showing an older version is still serving a cached
   copy of index.html and has to reload before it presses anything that writes. */
const APP_BUILD='2027-01-02 build 2 (Year dropdown & hide partner share on Dashboard)';
const KEY='hisabData_v1';
let DB=load();
function load(){
  /* A synchronous legacy view is used only until IndexedDB finishes opening.
     Never rewrite the old copy here: migration validates and commits it first. */
  try{
    const d=JSON.parse(localStorage.getItem(KEY));
    if(d&&Array.isArray(d.employees))return {employees:d.employees,dutyLeave:d.dutyLeave||[],payments:d.payments||[],receipts:d.receipts||[],expenses:d.expenses||[]};
  }catch(e){}
  return {employees:[],dutyLeave:[],payments:[],receipts:[],expenses:[]};
}
let storageManager=null,appVersionStale=false;
function storageSnapshot(){return {books:DB,deletions:pendingDeletes()};}
/* The in-memory books are snapshotted immediately; IndexedDB commits them in
   order. _sending must not survive a reload. Local fallback stays synchronous. */
function persist(){
  if(storageManager){storageManager.save(storageSnapshot());return;}
  try{localStorage.setItem(KEY,JSON.stringify(DB,(k,v)=>k==='_sending'?undefined:v));}
  catch(e){showStorageState({state:'error',error:e});}
}
function showStorageState(info){
  const box=document.getElementById('storageStatus'),text=document.getElementById('storageStatusText');
  const retry=document.getElementById('storageRetry'),backup=document.getElementById('storageExport');
  if(!box||!text)return;
  const fallback=storageManager&&storageManager.backend==='localStorage';
  box.hidden=false;box.className='storageStatus';
  if(retry)retry.hidden=true;if(backup)backup.hidden=true;
  if(info.state==='saving')text.textContent='Saving changes on this device…';
  else if(info.state==='saved'){
    text.textContent=fallback?'⚠ Using limited browser storage; keep a backup.':'✓ Saved on this device';
    if(fallback)box.className+=' warning';
    updateStorageEstimate();
  }else{
    box.className+=' error';
    text.textContent=info.state==='conflict'
      ?'⚠ Another Hisab tab changed these records. Download your current records, close other tabs, then reload. Do not continue syncing.'
      :'⚠ Could not save on this device. Keep this tab open, download records, free storage and retry. The JSON backup does not include screenshots.';
    if(retry)retry.hidden=info.state==='conflict';
    if(backup)backup.hidden=false;
  }
}
let storageEstimateTimer=null;
function updateStorageEstimate(){
  const wrap=document.getElementById('storageUsage');
  if(!wrap)return;
  if(!storageManager||storageManager.backend!=='indexeddb'||!navigator.storage||!navigator.storage.estimate){wrap.hidden=true;return;}
  clearTimeout(storageEstimateTimer);
  storageEstimateTimer=setTimeout(async()=>{
    try{
      const estimate=await navigator.storage.estimate(),used=Number(estimate.usage),quota=Number(estimate.quota);
      if(!Number.isFinite(used)||!Number.isFinite(quota)||quota<=0){wrap.hidden=true;return;}
      const percent=Math.min(100,Math.max(0,used/quota*100));
      const size=n=>n>=1024*1024*1024?(n/(1024*1024*1024)).toFixed(1)+' GB':(n/(1024*1024)).toFixed(1)+' MB';
      document.getElementById('storageUsageText').textContent=(percent>=90?'⚠ Storage nearly full: ':'Site storage (approx.): ')+size(used)+' / '+size(quota);
      const meter=document.getElementById('storageUsageMeter');meter.value=percent;meter.setAttribute('aria-valuetext',percent.toFixed(1)+' percent of the estimated site quota');
      wrap.className='storageUsage'+(percent>=90?' nearFull':'');
      wrap.title='Approximate browser estimate for site data and cached files; it may not include everything and can change.';
      wrap.hidden=false;
    }catch(e){wrap.hidden=true;}
  },500);
}
async function waitForStorage(){
  if(!storageManager)return;
  try{await storageManager.flush();}catch(e){const problem=new Error('Device storage could not save the current changes.');problem.name='HisabStorageError';throw problem;}
}
function assertCurrentApp(){
  if(appVersionStale){const e=new Error('A newer Hisab version is active. Update this tab before syncing.');e.name='HisabAppUpdateRequired';throw e;}
}
async function waitForSyncSafety(){assertCurrentApp();await waitForStorage();assertCurrentApp();}
async function retryStorage(){
  if(!storageManager)return;
  persist(); // re-snapshot the latest books as well as any queued image changes
  try{await storageManager.retry();toast('✅ Changes saved on this device');}
  catch(e){/* The persistent warning remains visible. */}
}
if(window.addEventListener)window.addEventListener('beforeunload',e=>{
  if(storageManager&&storageManager.dirty()){e.preventDefault();e.returnValue='';}
});
function importBackup(inp){
  const f=inp.files[0];if(!f)return;
  const rd=new FileReader();
  rd.onload=()=>{try{
      const d=JSON.parse(rd.result);
      if(!d||!Array.isArray(d.employees))throw 0;
      if(!confirm('Replace all data on this device with the backup file?'
        +'\n\nEverything on this device is replaced by the file. Records changed after the backup was made go back to'
        +' the backup\'s version when you push, and entries typed in again since then are sent twice.'
        +' To add only what is missing, press Cancel and use 📥 Add missing records instead.'))return;
      DB={employees:d.employees||[],dutyLeave:d.dutyLeave||[],payments:d.payments||[],receipts:d.receipts||[],expenses:d.expenses||[]};
      /* Every imported row counts as "not sent yet". The backup was made on some other device,
         so this app cannot know these rows are in the Sheet — and a row that is not in the Sheet
         must never be read as "another phone deleted it" and thrown away (see mergeSheetData).
         A row that IS already in the Sheet is matched by its id and updated in place, never
         duplicated; a row the Sheet no longer has is put back by the next push. */
      ['employees','dutyLeave','payments','receipts','expenses'].forEach(k=>(DB[k]||[]).forEach(r=>{
        if(!r||typeof r!=='object')return;
        if(!r.id)r.id=uid();
        r.synced=false;
      }));
      savePendingDeletes({});       // the imported books are the truth now — no leftover deletions
      persist();renderAll();updatePushButtons();
      toast('✅ Backup imported — press 🔄 Push app data to Sheet to put it back in the Sheet');
    }catch(e){toast('❌ Not a valid Hisab backup file.');}
    inp.value='';};
  rd.readAsText(f);
}
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,7);
const todayStr=()=>{const t=new Date();return t.getFullYear()+'-'+String(t.getMonth()+1).padStart(2,'0')+'-'+String(t.getDate()).padStart(2,'0');};  // local calendar day (not UTC)
const fmt=n=>'₹'+Number(n||0).toLocaleString('en-IN',{maximumFractionDigits:0});
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function toast(t){const el=document.getElementById('toast');el.textContent=t;el.classList.add('show');clearTimeout(el._t);el._t=setTimeout(()=>el.classList.remove('show'),2600);}
function flash(id,txt,ok=true,ms=4000){const el=document.getElementById(id);el.textContent=txt;el.className='msg '+(ok?'ok':'err');clearTimeout(el._t);el._t=setTimeout(()=>el.textContent='',ms);}

/* ================= NAV ================= */
function showTab(name){
  document.querySelectorAll('nav button').forEach(x=>x.classList.toggle('active',x.dataset.tab===name));
  document.querySelectorAll('#bottomNav button').forEach(x=>x.classList.toggle('active',x.dataset.tab===name));
  document.querySelectorAll('.tab').forEach(t=>t.classList.toggle('active',t.id==='tab-'+name));
  const ov=document.getElementById('moreOverlay');
  if(ov)ov.classList.remove('show');
  renderAll();
}
document.getElementById('nav').addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b)return;
  showTab(b.dataset.tab);
});

/* ================= UI SHELL — light/dark theme, phone tab bar, short hints =================
   Pure presentation: nothing here touches the books or the Sheet. */
const THEME_KEY='hisabTheme_v1';
function applyTheme(t){
  const dark=t==='dark';
  document.documentElement.setAttribute('data-theme',dark?'dark':'light');
  try{localStorage.setItem(THEME_KEY,dark?'dark':'light');}catch(e){}
  const meta=document.querySelector('meta[name="theme-color"]');
  if(meta)meta.setAttribute('content',dark?'#0b1220':'#2563eb');
  const b=document.getElementById('themeBtn');
  if(b){b.textContent=dark?'☀️':'🌙';b.setAttribute('aria-label',dark?'Switch to light theme':'Switch to dark theme');}
  const mb=document.getElementById('themeMoreBtn');
  if(mb)mb.innerHTML='<span class="mIcon">'+(dark?'☀️':'🌙')+'</span><span>'+(dark?'Light theme':'Dark theme')+'</span>';
}
function toggleTheme(){applyTheme(document.documentElement.getAttribute('data-theme')==='dark'?'light':'dark');}
/* Back to the main page — the logo/title in the header is a Home button */
function goHome(){
  showTab('dash');
  try{window.scrollTo({top:0,behavior:'smooth'});}catch(e){}
}
const NAV_SVG={
  dash:'<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3.5" width="7" height="7" rx="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2"/><rect x="13.5" y="13.5" width="7" height="7" rx="2"/></svg>',
  emp:'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.8"/><path d="M4.5 20.5c0-3.9 3.4-6.2 7.5-6.2s7.5 2.3 7.5 6.2"/></svg>',
  duty:'<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M8 3v4M16 3v4M3.5 10h17"/></svg>',
  money:'<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="6" width="19" height="12" rx="3"/><circle cx="12" cy="12" r="2.6"/><path d="M6 10.5v3M18 10.5v3"/></svg>',
  salary:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3.5h8.5L19 8v12.5H6z"/><path d="M9 12h6M9 15.5h6M9 8.5h3"/></svg>',
  more:'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="18" cy="12" r="1.5"/></svg>'
};
function setupBottomNav(){
  if(document.getElementById('bottomNav'))return;
  const wrap=document.createElement('div');wrap.id='bottomNav';
  [['dash','Home'],['emp','Staff'],['duty','Leave'],['money','Money'],['salary','Salary']].forEach(pair=>{
    const b=document.createElement('button');b.type='button';b.dataset.tab=pair[0];
    b.innerHTML=(NAV_SVG[pair[0]]||'')+'<span>'+pair[1]+'</span>';
    b.addEventListener('click',()=>{showTab(pair[0]);try{window.scrollTo({top:0,behavior:'smooth'});}catch(e){}});
    wrap.appendChild(b);
  });
  const more=document.createElement('button');more.type='button';more.dataset.tab='more';
  more.innerHTML=NAV_SVG.more+'<span>More</span>';
  more.addEventListener('click',openMoreSheet);
  wrap.appendChild(more);
  document.body.appendChild(wrap);

  const ov=document.createElement('div');ov.id='moreOverlay';
  ov.innerHTML='<div id="moreSheet" role="dialog" aria-modal="true" aria-label="More sections">'
    +'<h3>More</h3>'
    +'<button type="button" data-go="pl"><span class="mIcon">⚖️</span><span>Profit / Loss</span></button>'
    +'<button type="button" data-go="records"><span class="mIcon">🗂️</span><span>All records</span></button>'
    +'<button type="button" data-go="sheet"><span class="mIcon">🔗</span><span>Google Sheet</span></button>'
    +'<hr>'
    +'<button type="button" id="themeMoreBtn"><span class="mIcon">🌙</span><span>Dark theme</span></button>'
    +'<button type="button" data-go="close"><span class="mIcon">✕</span><span>Close</span></button>'
    +'</div>';
  document.body.appendChild(ov);
  ov.addEventListener('click',e=>{
    if(e.target===ov){ov.classList.remove('show');return;}
    const b=e.target.closest?e.target.closest('button'):null;if(!b)return;
    if(b.id==='themeMoreBtn'){toggleTheme();return;}
    ov.classList.remove('show');
    if(b.dataset.go&&b.dataset.go!=='close')showTab(b.dataset.go);
  });
}
function openMoreSheet(){const ov=document.getElementById('moreOverlay');if(ov)ov.classList.add('show');}
/* Long paragraphs start folded (2 lines) with a "Show more" under them, so a form
   is never pushed below the fold. Only static card hints; live messages are left alone. */
function setupHints(){
  document.querySelectorAll('.card > .hint').forEach(h=>{
    if(!h||h.id||h.dataset.clampDone)return;
    const txt=(h.textContent||'').trim();
    if(txt.length<170)return;
    h.dataset.clampDone='1';h.classList.add('hintClamp');
    const b=document.createElement('button');
    b.type='button';b.className='hintMore';b.textContent='Show more';
    b.addEventListener('click',()=>{const open=h.classList.toggle('open');b.textContent=open?'Show less':'Show more';});
    if(h.parentNode&&h.parentNode.insertBefore)h.parentNode.insertBefore(b,h.nextSibling);
  });
}
function setupUI(){
  try{
    let t='';
    try{t=localStorage.getItem(THEME_KEY)||'';}catch(e){}
    if(!t){try{t=(window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches)?'dark':'light';}catch(e){t='light';}}
    applyTheme(t==='dark'?'dark':'light');
    setupBottomNav();setupHints();
    const d=document.getElementById('dashDate');
    if(d){try{d.textContent=new Date().toLocaleDateString('en-IN',{weekday:'short',day:'numeric',month:'short',year:'numeric'});}catch(e){}}
  }catch(e){}
}
