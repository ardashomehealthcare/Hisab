/* ================= GOOGLE SHEET SYNC — Google OAuth + the Sheets API ================= */
const TABS=['Employees','DutyLeave','EmployeePayments','ClientReceipts','Expenses'];
const TAB_TO_DB={Employees:'employees',DutyLeave:'dutyLeave',EmployeePayments:'payments',ClientReceipts:'receipts',Expenses:'expenses'};
/* ==== SHEET LAYOUT (start) — the column arrangement of every tab ====
   This is the arrangement the app writes into its own Sheet (and the one the
   5 tabs are created with). Exact header row of every tab (left → right = A, B, C …):

     Employees        id | name | phone | wageType | wageAmount | dutyHours | dutyTime |
                      joinDate | clientDutyStartDate | client | clientPhone | clientDeal | savedAt |
                      createdAt | updatedAt
     DutyLeave        id | empName | type | from | fromTime | to | toTime | days | client | savedAt |
                      forEmp | wageType | wageAmount | reason | notes | employeeIds | createdAt | updatedAt
     EmployeePayments id | empName | date | amount | payType | mode | savedAt | periodFrom |
                      periodTo | invoiceNo | summary | balance | updatedAt
     ClientReceipts   id | client | clientPhone | date | amount | empName | mode | savedAt |
                      clientAddress | invoiceNo | dealAmount | updatedAt | periodFrom | periodTo |
                      serviceDays | serviceHours | billAmount | balance | summary
     Expenses         id | item | date | amount | savedAt | updatedAt

   `updatedAt` is written by the app on every change (an ISO stamp, e.g. 2026-09-25T09:12:33.114Z).
   It is what makes a write SAFE when two partners work on the same books: the Sheet is never
   cleared any more, every write goes to one row by its `id`, and when both phones hold the same
   row the newer `updatedAt` wins. A Sheet that does not have the column yet gets it added by the
   app the first time it writes there.

   A row is a list of cells written left → right, so this order IS the Sheet.
   The app also reads the Sheet's own header row on every load and follows it: if a
   column is inserted or moved in the Sheet, values still land in the right column,
   and a column the app needs but the Sheet lacks is reported, never guessed. */
const SHEET_COLS={
  Employees:['id','name','phone','wageType','wageAmount','dutyHours','dutyTime','joinDate','clientDutyStartDate','client','clientPhone','clientDeal','savedAt','createdAt','updatedAt'],
  DutyLeave:['id','empName','type','from','fromTime','to','toTime','days','client','savedAt','forEmp','wageType','wageAmount','reason','notes','employeeIds','createdAt','updatedAt'],
  EmployeePayments:['id','empName','date','amount','payType','mode','savedAt','periodFrom','periodTo','invoiceNo','summary','balance','updatedAt'],
  ClientReceipts:['id','client','clientPhone','date','amount','empName','mode','savedAt','clientAddress','invoiceNo','dealAmount','updatedAt',
                   'periodFrom','periodTo','serviceDays','serviceHours','billAmount','balance','summary'],
  Expenses:['id','item','date','amount','savedAt','updatedAt']
};
/* columns the app writes but never complains about: a Sheet that does not have them yet
   is not "an old arrangement" — they are added by the app itself on the first write. */
const OPTIONAL_SYNC_COLS=new Set(['updatedAt','createdAt','employeeIds',
  'periodFrom','periodTo','serviceDays','serviceHours','billAmount','balance','summary']);
/* ids of rows deleted on THIS device that may still be sitting in the Sheet. They are
   removed from the Sheet one row at a time (never by clearing the tab), and until that
   has happened the row is not read back in — so a delete cannot undo itself. */
const PENDING_DEL_KEY='hisabPendingDeletes_v1';
const DB_TO_TAB={employees:'Employees',dutyLeave:'DutyLeave',payments:'EmployeePayments',receipts:'ClientReceipts',expenses:'Expenses'};
/* the two end-duty rows read exactly like this in the Sheet */
const END_DUTY_TEXT={
  endEmployeeDuty:{reason:'Assignment completed',notes:'Employee duty ended'},
  endClientDuty:{reason:'Assignment completed',notes:'Client service ended'}
};
let SHEET_HEADERS={};          // the header row actually found in the Sheet, per tab
let SHEET_ROWS={};             // {tab:[{id,row}]} — where each row sits in the Sheet, from the last read
let SHEET_IDS={};              // {tab: sheetId} — the tab's internal number, needed to delete one row
let sheetLayoutWarning='';     // set by fetchSheetData when the arrangement is older
let sheetSafetyWarning='';     // set when the Sheet lost rows and this device kept its own
let sheetSafetyRepair=false;   // true while those rows are waiting to be pushed back
let layoutNotified=false;      // the arrangement notice is worth showing once per start
/* ==== the arrangements this app wrote BEFORE the one above ====
   ClientReceipts moved `clientPhone` from the LAST column to position 3, Employees
   gained clientDutyStartDate / clientPhone / clientDeal in the middle, DutyLeave
   gained wageType / wageAmount / reason / notes at the end. A row written in one of
   those older orders is one place out when it is read with today's headings — which
   is exactly how money received ends up under “Date” and the saved-at date under
   “Mode”. Such a row is recognised by what its cells ARE (a saved-at stamp where a
   payment mode belongs, a name where a date belongs) and read with the arrangement
   it was really written in, so nothing has to be corrected by hand. */
const LEGACY_LAYOUTS={
  Employees:[['id','name','phone','wageType','wageAmount','dutyHours','dutyTime','joinDate','client','savedAt','dutyShift']],
  DutyLeave:[['id','empName','type','from','fromTime','to','toTime','days','client','savedAt','forEmp','byShifts','subWage']],
  ClientReceipts:[['id','client','date','amount','empName','mode','savedAt','clientAddress','invoiceNo','dealAmount','clientPhone']]
};
const cellText=v=>String(v??'').trim();
/* “22-09-2026, 10:47:35 am” — a date AND a time together (what `savedAt` holds) */
const looksSavedAt=v=>{const s=cellText(v);return s.length>5&&/\d{1,2}[:.]\d{2}/.test(s)&&/[-/]/.test(s);};
const looksDate=v=>/^\d{4}-\d{1,2}-\d{1,2}/.test(cellText(v));
/* which arrangement was THIS row written in? null = the one its headings describe */
function legacyLayoutFor(sheet,row,cols){
  const lists=LEGACY_LAYOUTS[sheet];
  if(!lists||!lists.length)return null;
  const at={};cols.forEach((c,i)=>{if(at[c]===undefined)at[c]=i;});
  const cell=n=>(at[n]===undefined?undefined:row[at[n]]);
  if(sheet==='ClientReceipts'){
    /* the mode cell holds the saved-at stamp and the date cell does not hold a date */
    if(looksSavedAt(cell('mode'))&&!looksSavedAt(cell('date'))&&!looksDate(cell('date')))return lists[0];
    return null;
  }
  if(sheet==='Employees'){
    /* the client cell holds the row's saved-at stamp (a name belongs there) */
    if(looksSavedAt(cell('client')))return lists[0];
    /* …or the dutyShift choice landed in the clientPhone cell */
    const ph=cellText(cell('clientPhone')).toLowerCase();
    if((ph==='day'||ph==='night')&&!cellText(cell('clientDeal')))return lists[0];
    return null;
  }
  if(sheet==='DutyLeave'){
    /* wageType holds the old byShifts flag (true/false) instead of daily/monthly */
    const w=cellText(cell('wageType')).toLowerCase();
    if(w&&w!=='daily'&&w!=='monthly'&&/^(true|false|yes|no|1|0)$/.test(w))return lists[0];
    return null;
  }
  return null;
}
/* newest value of one client column (clientPhone / dealAmount) from Money Entry —
   so an employee saved from the app carries the client's phone and deal as well */
function receiptFieldForClient(client,field){
  const key=String(client||'').trim().toLowerCase();
  if(!key||typeof DB==='undefined'||!DB||!DB.receipts)return '';
  let best=null;
  DB.receipts.forEach(r=>{
    if(String(r.client||'').trim().toLowerCase()!==key)return;
    const v=r[field];if(!v)return;
    if(!best||String(r.date||'')>=String(best.date||''))best={date:r.date,value:v};
  });
  return best?best.value:'';
}
/* the app record → the value that belongs in each Sheet column.
   `cols` = the arrangement being written into (defaults to the Sheet's own, else the
   current one) — it decides whether an older Sheet still gets its own columns filled. */
function sheetValues(sheet,rec,cols){
  rec=rec||{};
  const target=(cols&&cols.length)?cols:sheetColsFor(sheet);
  if(sheet==='Employees'){
    const hours=String(rec.dutyHours||'');
    const hasShiftCol=target.indexOf('dutyShift')!==-1;
    return {
      id:rec.id,name:rec.name,phone:rec.phone,wageType:rec.wageType,wageAmount:rec.wageAmount,
      dutyHours:hours,
      /* the new arrangement has no day/night column: a 12-hour duty keeps its ☀️/🌙
         choice in dutyTime (otherwise only the start time of a 24-hour duty). While a
         Sheet still has the older dutyShift column, the choice stays there instead. */
      dutyTime:hours==='12'?(hasShiftCol?'':(rec.dutyShift||'day')):(rec.dutyTime||''),
      joinDate:rec.joinDate,
      clientDutyStartDate:rec.clientDutyStartDate||'',
      client:rec.client,
      clientPhone:rec.clientPhone||receiptFieldForClient(rec.client,'clientPhone'),
      clientDeal:rec.clientDeal||receiptFieldForClient(rec.client,'dealAmount'),
      dutyShift:rec.dutyShift||'',      /* only written while a Sheet still has that column */
      savedAt:rec.savedAt,
      createdAt:rec.createdAt||'',
      updatedAt:rec.updatedAt||''
    };
  }
  if(sheet==='DutyLeave'){
    const end=END_DUTY_TEXT[rec.type],isSub=rec.type==='substitute';
    return {
      id:rec.id,empName:rec.empName,type:rec.type,from:rec.from,fromTime:rec.fromTime,
      to:rec.to,toTime:rec.toTime,days:rec.days,client:rec.client,savedAt:rec.savedAt,
      forEmp:rec.forEmp,
      /* a substitute is paid per day — the app's subWage is the Sheet's wageAmount */
      wageType:rec.wageType||(isSub?'daily':''),
      wageAmount:rec.wageAmount||rec.subWage||'',
      reason:rec.reason||(end?end.reason:''),
      notes:rec.notes||(end?end.notes:''),
      employeeIds:Array.isArray(rec.employeeIds)?JSON.stringify(rec.employeeIds):String(rec.employeeIds||''),
      createdAt:rec.createdAt||'',
      /* only written while a Sheet still has the old columns */
      byShifts:rec.byShifts?true:'',
      subWage:rec.subWage||'',
      updatedAt:rec.updatedAt||''
    };
  }
  const o={};
  SHEET_COLS[sheet].forEach(k=>{o[k]=rec[k]??'';});
  return o;
}
/* one Sheet row → app record; read by column NAME when the header row is known
   (positional only as a fallback), and numeric DATE/TIME cells are turned back into
   yyyy-MM-dd / HH:mm for rows that were typed into the Sheet by hand.
   `info.legacy` is set when the row had to be read with an older arrangement
   (see LEGACY_LAYOUTS) — the Sheet's own cells are still one column out. */
function sheetRowToRec(sheet,row,headers,info){
  row=row||[];
  let cols=(headers&&headers.length)?headers:SHEET_COLS[sheet];
  /* a row that does not fit the arrangement it is being read with is read with the
     one it was really written in — a Sheet in an older layout, or a tab whose
     headings were already rewritten while its rows were not */
  const legacy=legacyLayoutFor(sheet,row,cols);
  if(legacy){cols=legacy;if(info)info.legacy=true;}
  const at={};cols.forEach((c,i)=>{if(at[c]===undefined)at[c]=i;});
  const dates=new Set(DATE_COLS[sheet]||[]);
  const o={synced:true};
  SHEET_COLS[sheet].forEach(c=>{
    const i=at[c];
    let v=(i===undefined?undefined:row[i]);
    if(typeof v==='number'){
      if(dates.has(c))v=serialToDate(v);
      else if(TIME_COLS.has(c))v=serialToTime(v);
    }
    o[c]=v===undefined||v===null?'':String(v);
  });
  /* app-only columns a Sheet may still carry from the older arrangement — read them
     too, so nothing is lost while a tab has not been rewritten yet */
  const LEGACY_EXTRA={Employees:['dutyShift'],DutyLeave:['byShifts','subWage']};
  (LEGACY_EXTRA[sheet]||[]).forEach(c=>{
    const i=at[c];
    if(i===undefined)return;
    let v=row[i];
    if(typeof v==='number'&&TIME_COLS.has(c))v=serialToTime(v);
    o[c]=v===undefined||v===null?'':String(v);
  });
  if(sheet==='Employees'){
    /* dutyTime carries the day/night choice of a 12-hour duty (new arrangement) */
    if(o.dutyHours==='12'&&(o.dutyTime==='day'||o.dutyTime==='night')){o.dutyShift=o.dutyTime;o.dutyTime='';}
    else if(!o.dutyShift)o.dutyShift='';
  }else if(sheet==='DutyLeave'){
    o.subWage=o.wageAmount||o.subWage||'';
    o.byShifts=(o.fromTime||o.toTime)?true:(o.byShifts?true:'');
  }
  return o;
}
/* which columns to write into: the Sheet's own order once it has been read, else the
   fixed layout above (a fresh device, before the first load) */
function sheetColsFor(sheet){const h=SHEET_HEADERS[sheet];return (h&&h.length)?h:SHEET_COLS[sheet];}
/* columns the app needs but the Sheet does not have (reported, never guessed).
   The optional sync columns are excluded: the app adds them itself. */
function missingSheetCols(sheet,headers){
  if(!headers||!headers.length)return [];
  return SHEET_COLS[sheet].filter(c=>headers.indexOf(c)===-1&&!OPTIONAL_SYNC_COLS.has(c));
}
/* the row to append / write — in the Sheet's own column order, or in `cols` when a
   caller knows the arrangement it is writing into (the push writes its own) */
function toSheetRow(sheet,rec,cols){
  const target=(cols&&cols.length)?cols:sheetColsFor(sheet);
  const vals=sheetValues(sheet,rec,target);
  return target.map(c=>vals[c]??'');
}
function rowFor(sheet,rec){return toSheetRow(sheet,rec);}
/* A record that was READ while a Sheet's columns were out of step sits on this
   device one column out as well (money in `date`, the saved-at stamp in `mode`, …).
   The same test that recognises such a Sheet row is applied to the record itself,
   so the books repair themselves instead of being pushed back out wrong. */
function repairShiftedRecord(sheet,rec){
  if(!rec)return false;
  const cols=SHEET_COLS[sheet];
  const row=cols.map(c=>rec[c]);
  const legacy=legacyLayoutFor(sheet,row,cols);
  if(!legacy)return false;
  const fixed=sheetRowToRec(sheet,row,legacy,{});   // read the values with the arrangement they really hold
  delete fixed.synced;
  Object.keys(rec).forEach(k=>{if(!Object.prototype.hasOwnProperty.call(fixed,k))delete rec[k];});
  Object.assign(rec,fixed);
  rec.synced=false;                                // the corrected row must reach the Sheet
  return true;
}
function repairShiftedRecords(){
  const per={};
  [['Employees','employees'],['DutyLeave','dutyLeave'],['ClientReceipts','receipts']].forEach(([sheet,key])=>{
    (DB[key]||[]).forEach(r=>{if(repairShiftedRecord(sheet,r))per[sheet]=(per[sheet]||0)+1;});
  });
  const total=Object.keys(per).reduce((n,k)=>n+per[k],0);
  if(total){persist();renderAll();}
  return {total,per};
}
/* ==== SHEET LAYOUT (end) ==== */

/* ---------- Google Identity Services (sign in with Google) ----------
   The app asks the browser for an access token limited to
   https://www.googleapis.com/auth/spreadsheets. Every Sheets API call
   below carries that token, so Google itself checks that the signed-in
   account may edit the spreadsheet — no shared "Anyone" URL anymore. */
const GS_API='https://sheets.googleapis.com/v4/spreadsheets/';
let GS_BASE=GS_API+SPREADSHEET_ID;
/* `email` is asked for on top of the Sheets permission so the app can SHOW which Google
   account is signed in — the books saved in a browser are shared by everyone who signs in
   there, and a partner signing in with a different account must not look like the same
   person. If Google ever refuses that extra scope, sign-in is retried without it. */
const GS_SCOPES_BASE='https://www.googleapis.com/auth/spreadsheets';
const GS_SCOPES='email '+GS_SCOPES_BASE;
let extraScopeOk=true;
const isScopeError=e=>/invalid_scope|unregistered scope|bad scope|scope.*(not|invalid)/i.test(String((e&&e.code)||'')+' '+String((e&&e.message)||''));
const AUTH_KEY='hisabGoogleAuth_v1';
const CID_KEY='hisabClientId';
const SID_KEY='hisabSheetId';
const ACC_KEY='hisabAccountEmail';      // the Google account last signed in on this device
let AUTH={token:'',expiresAt:0};
let tokenClient=null,tokenClientId='',ensureTabsPromise=null;
let backupSetupId='',backupHeaders={};
let pendingAuth=null,lastGsError=null,alertKey='';
function loadAuth(){try{const a=JSON.parse(localStorage.getItem(AUTH_KEY));if(a&&a.token)AUTH={token:a.token,expiresAt:a.expiresAt||0};}catch(e){}}
function saveAuth(){try{localStorage.setItem(AUTH_KEY,JSON.stringify(AUTH));}catch(e){}}
function clearAuth(){AUTH={token:'',expiresAt:0};ensureTabsPromise=null;try{localStorage.removeItem(AUTH_KEY);}catch(e){}}
function storeItem(k){try{return localStorage.getItem(k)||'';}catch(e){return '';}}
function setStoreItem(k,v){try{v?localStorage.setItem(k,v):localStorage.removeItem(k);}catch(e){}}

/* ---------- the OAuth Client ID: clean it, check it, remember it ----------
   A Client ID with one stray character (a copy-paste through WhatsApp or Notes
   brings non-breaking spaces, quotes and zero-width characters with it) makes
   Google answer "Error 401: invalid_client" — so every value is sanitised here
   and checked BEFORE the Google window is opened. */
function regClientId(s){const m=cleanId(s).match(/^(\d{6,})-([a-zA-Z0-9_-]{16,})\.apps\.googleusercontent\.com$/);return m?cleanId(s):'';}
/* which Client ID is actually in use: a device override always beats config.js
   (that is how you un-block yourself when the value in the file is wrong), and
   "Use the one in config.js" gives the file value back. */
/* Did config.js run at all? A missing / 404 / blocked settings file is the most
   common reason the app ends up signing in with a value saved on the device. */
function settingsFileState(){
  return (window.HISAB_GOOGLE_CLIENT_ID!==undefined||window.HISAB_SPREADSHEET_ID!==undefined)?'loaded':'missing';
}
function idSource(){
  const ov=regClientId(storeItem(CID_KEY));
  if(ov)return {id:ov,from:'device'};
  return GOOGLE_CLIENT_ID?{id:GOOGLE_CLIENT_ID,from:'config.js'}:{id:'',from:'none'};
}
function getClientId(){return idSource().id;}
function checkClientId(raw){
  const id=cleanId(raw);
  if(!id)return {ok:false,what:'empty',
    msg:'No OAuth Client ID is set on this device, and config.js does not have one either'+(settingsFileState()==='missing'?' — in fact config.js never loaded on this page, so Hisab had nothing of its own to sign in with.':'.'),
    title:'No Google OAuth Client ID is set on this device',steps:[
      'Ask whoever set up the Google Sheet for the <b>Client ID</b> (it ends <code>.apps.googleusercontent.com</code>) — or create it in 5 minutes:',
      '<b>console.cloud.google.com</b> → <b>APIs &amp; Services → Library</b> → enable <b>Google Sheets API</b>.',
      '<b>APIs &amp; Services → OAuth consent screen</b> → user type <b>Internal</b> for a Google Workspace account (or <b>External</b> and add each partner email under <b>Test users</b>).',
      '<b>APIs &amp; Services → Credentials → Create credentials → OAuth client ID → Web application</b> → under <b>Authorised JavaScript origins</b> add exactly <b>@@ORIGIN@@</b> → Create → copy the Client ID.',
      'Paste it in this box → <b>💾 Use this Client ID</b> → <b>🔐 Sign in with Google</b>. To keep it for every phone, put the same value in <code>config.js</code> as <code>HISAB_GOOGLE_CLIENT_ID</code>.'
    ].map(x=>x.replace(/@@ORIGIN@@/g,location.origin)).concat(settingsFileState()==='missing'?[
      '⚠ <b>config.js did not load at all</b> on this page — wrong folder, a 404, or a blocked/partial copy. Hisab has to be opened from the address that serves <code>index.html</code> and <code>config.js</code> together (here: <code>'+esc(location.origin+location.pathname.replace(/[^/]*$/,''))+'</code>); a downloaded copy or an old bookmark carries no settings.'
    ]:[])};
  if(/^GOCSPX-/i.test(id))return {ok:false,what:'secret',
    msg:'That is the Client SECRET (Google secrets start with GOCSPX-). Hisab needs the Client ID — the long address in the same Credentials row ending in .apps.googleusercontent.com. The secret is never used by this app, so you do not need to paste it anywhere.',
    title:'You pasted the Client SECRET, not the Client ID',steps:[
      'Google client secrets begin with <code>GOCSPX-</code>. This app only ever needs the <b>Client ID</b> — the long address ending <code>.apps.googleusercontent.com</code>.',
      'In <b>console.cloud.google.com → APIs &amp; Services → Credentials</b>, under <b>OAuth 2.0 Client IDs</b>, open the row of type <b>Web application</b> and copy the value in the <b>Client ID</b> column.',
      'The secret is not needed anywhere in Hisab — never send it to anyone.'
    ]};
  if(!/\.apps\.googleusercontent\.com$/i.test(id))return {ok:false,what:'suffix',
    msg:'A Google Client ID always ends in .apps.googleusercontent.com — this one stops short, so the paste was cut. Copy the whole line from Credentials → OAuth 2.0 Client IDs (row type “Web application”): the number part, the dash, the letters, and the ending.',
    title:'The Client ID is cut short — Google answers 401: invalid_client',steps:[
      'A full Client ID ends with <code>.apps.googleusercontent.com</code>. Half of it is not a valid client, so Google does not recognise it at all.',
      'In <b>console.cloud.google.com → APIs &amp; Services → Credentials → OAuth 2.0 Client IDs</b>, click the row of type <b>Web application</b> and press the <b>copy icon</b> next to <b>Client ID</b> (selecting the text by hand usually copies only part of it).',
      'Paste the whole thing here → <b>💾 Use this Client ID</b> → <b>🔐 Sign in with Google</b>.'
    ]};
  if(!regClientId(id))return {ok:false,what:'format',
    msg:'This is not a valid Client ID shape (it must be: digits, a dash, about 32 letters/numbers, then .apps.googleusercontent.com). Typed by hand it is nearly always one character off — please copy-paste it instead.',
    title:'The Client ID is not in the right shape',steps:[
      'It must look like <code>123456789012-abcdefghijklmnopqrstuvwx1234.apps.googleusercontent.com</code> — digits, a dash, the letters, then the ending. One wrong character and Google answers <b>401: invalid_client</b>.',
      'Copy it with the copy icon in <b>console.cloud.google.com → APIs &amp; Services → Credentials → OAuth 2.0 Client IDs</b> (row <b>Web application</b>) instead of typing it or re-reading it from a photo or a WhatsApp message.',
      'Paste it here → <b>💾 Use this Client ID</b> → <b>🔐 Sign in with Google</b>.'
    ]};
  return {ok:true,what:'ok',msg:'Format is correct. If Google still shows “Error 401: invalid_client” for this ID, that Client ID does not exist any more: it was deleted, its project was deleted, or it belongs to a different Google account. Create a new “Web application” OAuth client ID and paste it in this box.',title:'',steps:null};
}

/* ---------- the spreadsheet ID: clean it, check it, remember it ----------
   Hisab never CREATES a spreadsheet — the Sheets API has no "new file" call, it
   can only add tabs to a file that already exists. So a successful sign-in with
   a wrong, missing or not-shared Sheet ID looks exactly like "signed in, but no
   Sheet appeared in my Drive". Like the Client ID, a value typed on this device
   overrides config.js, so it can be fixed here without re-uploading anything. */
let FILE_SHEET_ID=SPREADSHEET_ID;        // what config.js says, before any device override
function setSheetId(id){
  const n=String(id||'').trim();
  if(n===SPREADSHEET_ID)return;
  SPREADSHEET_ID=n;GS_BASE=GS_API+SPREADSHEET_ID;ensureTabsPromise=null;
}
function sheetLink(id){return 'https://docs.google.com/spreadsheets/d/'+(id||SPREADSHEET_ID||'(missing)')+'/edit';}
function openSheetNow(){
  const id=getSheetId();
  if(!id){flash('shMsg','No Sheet is set yet — paste its address above.',false);return;}
  window.open(sheetLink(id),'_blank','noopener');
}
function newSheetTab(){
  window.open('https://sheet.new','_blank','noopener');
  flash('shMsg','A new empty Sheet is opening — copy the address from the browser bar and paste it above, then press 💾 Use this Sheet.',false);
}
/* accepts a bare ID, a full Sheet URL, or either pasted through WhatsApp with
   stray spaces / quotes around it. A Doc, Slide or Drive-folder link is refused
   here instead of reaching Google, which would only answer 404. */
function cleanSheetRef(s){
  const t=String(s==null?'':s).replace(/[\u00a0\u1680\u2000-\u200d\u2028-\u202f\u205f\u3000\ufeff]/g,'').trim();
  if(!t)return '';
  if(/^(https?:)?\/\//i.test(t)||/docs\.google\.com|drive\.google\.com/i.test(t)){
    const m=t.replace(/\s+/g,'').match(/\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{6,})/i);   // /u/0/ = signed in with several accounts
    return m?m[1]:'';
  }
  return t.replace(/\s+/g,'').replace(/^["'<]+/,'').replace(/["'>,;.\s]+$/,'');
}
function regSheetId(s){const id=cleanSheetRef(s);return /^[A-Za-z0-9_-]{15,}$/.test(id)?id:'';}
function sheetIdSource(){
  const ov=regSheetId(storeItem(SID_KEY));
  if(ov)return {id:ov,from:'device'};
  return FILE_SHEET_ID?{id:FILE_SHEET_ID,from:'config.js'}:{id:'',from:'none'};
}
function getSheetId(){return SPREADSHEET_ID||sheetIdSource().id;}
function sheetProblem(v){return clientProblem(v);}
function checkSheetRef(raw){
  const t=String(raw==null?'':raw).trim(),id=cleanSheetRef(t);
  if(!t)return {ok:false,what:'no_sheet',
    msg:'No Google Sheet is set — Hisab has nowhere to write, so signing in creates no tabs anywhere.',
    title:'No Google Sheet to write into',steps:[
      'Hisab does not create Sheets (Google’s Sheets API cannot make files). Make one once: press <b>🆕 New empty Sheet</b> above, or open <b>sheet.new</b> in a new tab.',
      'Copy the address from the browser bar — the long string between <code>/d/</code> and <code>/edit</code> is the ID.',
      'Paste it in the box above → <b>💾 Use this Sheet</b> → <b>🔐 Sign in with Google</b>. The 5 tabs (Employees, DutyLeave, EmployeePayments, ClientReceipts, Expenses) are created in it straight away.',
      'To keep it for every phone, put the same ID in <code>config.js</code> as <code>HISAB_SPREADSHEET_ID</code> — one shared Sheet for the whole team, each partner signing in with their own Google account.'
    ]};
  if(!id)return {ok:false,what:'not_a_sheet',
    msg:'That address is not a Google Sheet — Hisab needs the Sheet itself, not a document, slide or Drive folder.',
    title:'That address is not a Google Sheet',steps:[
      'A Sheet address looks like <code>https://docs.google.com/<b>spreadsheets</b>/d/1VV5TZy…/edit</code> — the word <code>spreadsheets</code> must be in it.',
      'Open the Sheet itself (not the Drive folder listing, not a Google Doc), then copy the whole address from the browser bar and paste it here.',
      'Only the ID is needed — the string between <code>/d/</code> and <code>/edit</code> — but the full address works too.'
    ]};
  if(!/^[A-Za-z0-9_-]+$/.test(id))return {ok:false,what:'sheet_chars',
    msg:'A Sheet ID is only letters, numbers, - and _. This has something else in it, so the paste picked up part of the address.',
    title:'That is not a Sheet ID',steps:[
      'Paste the <b>whole</b> Sheet address from the browser bar instead of selecting part of it — Hisab takes the ID out of it.',
      'The ID is the string between <code>/d/</code> and <code>/edit</code>, e.g. <code>1VV5TZyNEpBHS6gnaBU7XujuBdtzBEQwqofMmHzmKFAY</code>.'
    ]};
  if(id.length<15)return {ok:false,what:'sheet_short',
    msg:'That is too short to be a Sheet ID (they are about 44 characters) — the paste was cut short.',
    title:'The Sheet ID is cut short',steps:[
      'Copy the address from the browser bar of the open Sheet and paste the whole thing here.',
      'It must be the string between <code>/d/</code> and <code>/edit</code> — roughly 44 letters and numbers.'
    ]};
  return {ok:true,what:'ok',msg:'Looks like a real Sheet ID. Hisab will create its 5 tabs inside it on the next sign-in — and it must be <b>shared with your Google account as Editor</b>, otherwise Google answers “the caller does not have permission”. Open it here: '+sheetLink(id)};
}
function renderSheetIdBox(){
  const src=sheetIdSource(),v=checkSheetRef(src.id);
  const tag=document.getElementById('sidTag'),inp=document.getElementById('sheetId'),hint=document.getElementById('sidHint'),box=document.getElementById('gSheetIdBox');
  const noFile=settingsFileState()==='missing';
  if(tag){tag.textContent=(src.id?(src.from==='device'?'typed on this device':'from config.js'):(noFile?'config.js did not load':'not set'));tag.className='tag '+(v.ok?'ok':'bad');}
  if(inp&&document.activeElement!==inp)inp.value=src.id;
  if(hint)hint.innerHTML=esc(v.msg);
  if(box&&!v.ok)box.open=true;
}
function sheetIdTyped(){
  const inp=document.getElementById('sheetId'),raw=inp?inp.value.trim():'',v=checkSheetRef(raw),hint=document.getElementById('sidHint');
  if(hint)hint.innerHTML=raw?esc(v.msg):esc('Paste the Sheet address (or just its ID) — Hisab creates its 5 tabs inside that Sheet.');
}
/* returns {ok,changed:'override'|'config'|'cleared'|'same'|'none',msg} */
function applySheetIdFromBox(quiet){
  const inp=document.getElementById('sheetId');
  const raw=inp?inp.value.trim():'';
  const cur=regSheetId(storeItem(SID_KEY));
  if(!raw){
    if(cur){setStoreItem(SID_KEY,'');setSheetId(FILE_SHEET_ID);renderSheetIdBox();updateSheetStatus();if(!quiet)flash('shMsg','Sheet box emptied — back to the value in config.js.',false);}
    return {ok:true,changed:cur?'cleared':'none'};
  }
  const v=checkSheetRef(raw);
  if(!v.ok){showSetupAlert(sheetProblem(v));return {ok:false,msg:v.msg};}
  const id=regSheetId(raw);
  if(id===FILE_SHEET_ID){
    if(cur)setStoreItem(SID_KEY,'');
    setSheetId(FILE_SHEET_ID);renderSheetIdBox();updateSheetStatus();
    if(!quiet)flash('shMsg','✅ Same as config.js — nothing extra saved on this device.',true);
    return {ok:true,changed:'config'};
  }
  if(id===cur){renderSheetIdBox();return {ok:true,changed:'same'};}
  setStoreItem(SID_KEY,id);setSheetId(id);renderSheetIdBox();updateSheetStatus();
  if(!quiet)flash('shMsg','✅ Using that Sheet on this device. Now press Sign in with Google to create its tabs.',true);
  return {ok:true,changed:'override'};
}
function saveSheetId(){applySheetIdFromBox(false);}
function resetSheetId(){
  setStoreItem(SID_KEY,'');setSheetId(FILE_SHEET_ID);
  const inp=document.getElementById('sheetId');if(inp)inp.value=FILE_SHEET_ID||'';
  renderSheetIdBox();updateSheetStatus();
  flash('shMsg',FILE_SHEET_ID?'✅ Back to the Sheet in config.js.':'config.js has no Sheet ID yet — paste one in the box above.',!!FILE_SHEET_ID);
}

/* ---------- optional second Sheet used for a backup copy ---------- */
const BID_KEY='hisabBackupSheetId';
const AUTO_BACKUP_KEY='hisabAutoBackup_v1';
let FILE_BACKUP_SHEET_ID=BACKUP_SPREADSHEET_ID;
function setBackupSheetId(id){BACKUP_SPREADSHEET_ID=String(id||'').trim();}
function backupSheetIdSource(){
  const ov=regSheetId(storeItem(BID_KEY));
  if(ov)return {id:ov,from:'device'};
  return FILE_BACKUP_SHEET_ID?{id:FILE_BACKUP_SHEET_ID,from:'config.js'}:{id:'',from:'none'};
}
function getBackupSheetId(){return BACKUP_SPREADSHEET_ID||backupSheetIdSource().id;}
function backupSheetLink(id){return 'https://docs.google.com/spreadsheets/d/'+(id||getBackupSheetId()||'(missing)')+'/edit';}
function checkBackupSheetRef(raw){
  const t=String(raw==null?'':raw).trim(),id=cleanSheetRef(t);
  if(!t)return {ok:true,what:'empty',msg:'No backup Sheet is configured. The main Sheet continues to work normally.'};
  if(!id||!/^[A-Za-z0-9_-]{15,}$/.test(id))return {ok:false,what:'backup_sheet',msg:'Paste a Google Sheet address or its long Sheet ID. This backup setting was not saved.'};
  if(id===getSheetId())return {ok:false,what:'same_sheet',msg:'The backup Sheet must be a different Google Sheet from the main Sheet.'};
  return {ok:true,what:'ok',msg:'Backup Sheet looks ready. It must be shared with the Google account used by Hisab as Editor.'};
}
function renderBackupSheetIdBox(){
  const src=backupSheetIdSource(),v=checkBackupSheetRef(src.id);
  const tag=document.getElementById('bsidTag'),inp=document.getElementById('backupSheetId'),hint=document.getElementById('bsidHint'),box=document.getElementById('gBackupSheetIdBox'),auto=document.getElementById('autoBackup');
  if(tag){tag.textContent=src.id?(src.from==='device'?'typed on this device':'from config.js'):'not configured';tag.className='tag '+(v.ok?'ok':'bad');}
  if(inp&&document.activeElement!==inp)inp.value=src.id;
  if(hint)hint.innerHTML=esc(v.msg);
  if(auto)auto.checked=autoBackupEnabled();
  if(box&&src.id&&!v.ok)box.open=true;
}
function backupSheetIdTyped(){
  const inp=document.getElementById('backupSheetId'),raw=inp?inp.value.trim():'',hint=document.getElementById('bsidHint');
  if(hint)hint.innerHTML=esc(checkBackupSheetRef(raw).msg);
}
function applyBackupSheetIdFromBox(quiet){
  const inp=document.getElementById('backupSheetId'),raw=inp?inp.value.trim():'';
  const cur=regSheetId(storeItem(BID_KEY));
  if(!raw){
    if(cur){setStoreItem(BID_KEY,'');setBackupSheetId(FILE_BACKUP_SHEET_ID);renderBackupSheetIdBox();updateSheetStatus();if(!quiet)flash('backupMsg','Backup box emptied — backup is off until a Sheet is configured.',false);}
    return {ok:true,changed:cur?'cleared':'none'};
  }
  const v=checkBackupSheetRef(raw);
  if(!v.ok){flash('backupMsg',v.msg,false);return {ok:false,msg:v.msg};}
  const id=regSheetId(raw);
  if(id===FILE_BACKUP_SHEET_ID){
    if(cur)setStoreItem(BID_KEY,'');
    setBackupSheetId(FILE_BACKUP_SHEET_ID);renderBackupSheetIdBox();updateSheetStatus();
    if(!quiet)flash('backupMsg','✅ Using the backup Sheet from config.js.',true);
    return {ok:true,changed:'config'};
  }
  if(id===cur){renderBackupSheetIdBox();return {ok:true,changed:'same'};}
  setStoreItem(BID_KEY,id);setBackupSheetId(id);renderBackupSheetIdBox();updateSheetStatus();
  if(!quiet)flash('backupMsg','✅ Backup Sheet saved on this device. Press 💾 Backup app data to second Sheet.',true);
  return {ok:true,changed:'override'};
}
function saveBackupSheetId(){applyBackupSheetIdFromBox(false);}
function resetBackupSheetId(){
  setStoreItem(BID_KEY,'');setBackupSheetId(FILE_BACKUP_SHEET_ID);
  const inp=document.getElementById('backupSheetId');if(inp)inp.value=FILE_BACKUP_SHEET_ID||'';
  renderBackupSheetIdBox();updateSheetStatus();
  flash('backupMsg',FILE_BACKUP_SHEET_ID?'✅ Back to the backup Sheet in config.js.':'Backup is off — add a second Sheet address first.',!!FILE_BACKUP_SHEET_ID);
}
function openBackupSheetNow(){
  const id=getBackupSheetId();
  if(!id){flash('backupMsg','No backup Sheet is set yet — paste its address above.',false);return;}
  window.open(backupSheetLink(id),'_blank','noopener');
}
function newBackupSheetTab(){
  window.open('https://sheet.new','_blank','noopener');
  flash('backupMsg','A new empty Sheet is opening — copy its address, paste it above, then press 💾 Use this backup Sheet.',false);
}
function autoBackupEnabled(){return storeItem(AUTO_BACKUP_KEY)==='1';}
function setAutoBackup(on){
  setStoreItem(AUTO_BACKUP_KEY,on?'1':'');
  if(on&&!getBackupSheetId()){
    setStoreItem(AUTO_BACKUP_KEY,'');
    const cb=document.getElementById('autoBackup');if(cb)cb.checked=false;
    flash('backupMsg','Set a backup Sheet first — automatic backup is still off.',false);
    return;
  }
  flash('backupMsg',on?'✅ Automatic backup is on after successful main-Sheet writes and pushes.':'Automatic backup is off; use the backup button whenever you need a copy.',true);
}

/* A phone can keep serving an OLD cached copy of config.js, and then the app
   signs in with a Client ID that the server no longer has — which Google answers
   with 401 invalid_client. config.js is therefore re-read uncached whenever the
   settings look off, and can always be re-read by hand. */
const CFG_KEY='hisabConfig_v1';
function readStoredConfig(){try{const c=JSON.parse(storeItem(CFG_KEY));return c&&typeof c==='object'?c:null;}catch(e){return null;}}
function applySettings(cid,sid,bid){
  const ch=[],nc=regClientId(cid),ns=regSheetId(sid),nb=bid===undefined?FILE_BACKUP_SHEET_ID:regSheetId(bid);
  if(nc&&nc!==GOOGLE_CLIENT_ID){GOOGLE_CLIENT_ID=nc;tokenClient=null;ch.push('Client ID');}
  /* sid is the value from the FILE — remember it, then let a device override win */
  if(ns&&ns!==FILE_SHEET_ID){FILE_SHEET_ID=ns;ch.push('Google Sheet');}
  const want=regSheetId(storeItem(SID_KEY))||FILE_SHEET_ID;
  if(want&&want!==SPREADSHEET_ID){setSheetId(want);if(!ch.includes('Google Sheet'))ch.push('Google Sheet');}
  if(bid!==undefined&&nb!==FILE_BACKUP_SHEET_ID){FILE_BACKUP_SHEET_ID=nb; if(!regSheetId(storeItem(BID_KEY)))setBackupSheetId(nb); ch.push('backup Sheet');}
  if(ch.length)setStoreItem(CFG_KEY,JSON.stringify({cid:GOOGLE_CLIENT_ID,sid:FILE_SHEET_ID,bid:FILE_BACKUP_SHEET_ID}));
  return ch;
}
function configLooksOff(){const src=idSource();return !src.id||!regClientId(GOOGLE_CLIENT_ID)||src.from==='device'||!SPREADSHEET_ID;}
async function refetchConfigFile(){
  const url=(location.pathname.replace(/[^/]*$/,'')||'')+'config.js?_='+Date.now();
  const res=await fetch(url,{cache:'no-store'});
  if(!res||!res.ok)throw authErr('config_fetch','Could not re-read config.js from the server.');
  const txt=await res.text().catch(()=>'');
  if(!/HISAB_GOOGLE_CLIENT_ID/.test(txt))throw authErr('config_parse','config.js did not come back in a readable form.');
  const cid=(txt.match(/HISAB_GOOGLE_CLIENT_ID\s*=\s*'([^']*)'/)||[])[1]||'';
  const sid=(txt.match(/HISAB_SPREADSHEET_ID\s*=\s*'([^']*)'/)||[])[1]||'';
  const bid=(txt.match(/HISAB_BACKUP_SPREADSHEET_ID\s*=\s*'([^']*)'/)||[])[1]||'';
  return applySettings(cid,sid,bid);
}
async function recheckConfigFile(){
  try{
    const ch=await refetchConfigFile();
    updateSheetStatus();
    if(ch.length){
      flash('shMsg','✅ config.js re-read from the server — this page is now using the updated '+ch.join(' and ')+'. Press Sign in with Google again.',true);
      toast('✅ Settings updated from the server');
    }else{
      flash('shMsg','ℹ️ config.js on the server matches what this page already uses — so the wrong Client ID came from somewhere else (a value typed on this device, or a client ID that no longer exists in Cloud Console).',false);
    }
    return ch;
  }catch(e){flash('shMsg','❌ '+((e&&e.message)||e),false);return null;}
}
function useConfigIdAndRetry(){
  setStoreItem(CID_KEY,'');tokenClient=null;renderClientIdBox();updateSheetStatus();
  flash('shMsg',GOOGLE_CLIENT_ID?'Using the Client ID from config.js — trying again…':'config.js has no Client ID to fall back to.',!!GOOGLE_CLIENT_ID);
  if(GOOGLE_CLIENT_ID)googleSignIn();
}
function shortId(id){
  id=String(id||'');
  if(!id)return '(none)';
  const m=id.match(/^(\d+)-(.+)\.apps\.googleusercontent\.com$/);
  return m?(m[1]+'-'+m[2].slice(0,4)+'…'+m[2].slice(-4)+'.apps.googleusercontent.com'):id.slice(0,10)+'…'+id.slice(-6);
}

/* ---------- errors from Google: turn the code into what to press next ---------- */
function authErr(code,msg){const e=new Error(msg||code);e.code=code;return e;}
function clientProblem(v){const e=authErr(v.what,v.msg);e.title=v.title;e.steps=v.steps;return e;}
function noteError(e){
  lastGsError={msg:String((e&&e.message)||e||''),code:String((e&&e.code)||''),at:new Date().toLocaleString()};
  return e;
}
function googleAdvice(raw){
  if(raw&&raw.title&&raw.steps)return {title:raw.title,steps:raw.steps};   // the app's own precise diagnosis
  const s=String((raw&&raw.message)||raw||'').toLowerCase();
  const origin=location.origin;
  const sheetUrl='https://docs.google.com/spreadsheets/d/'+(SPREADSHEET_ID||'(missing)')+'/edit';
  const has=(...w)=>w.some(x=>s.includes(x));
  if(has('invalid_client','unknown client id','client not found','bad clientid','no_client_id'))
    return {title:'Google does not recognise this OAuth Client ID (Error 401: invalid_client)',steps:[
      'The ID being used here is <b>'+esc(shortId(getClientId()))+'</b> — from <b>'+esc(idSource().from)+'</b>. Google cannot find it, so this is a setup problem, not a wrong password.',
      'Open <b>console.cloud.google.com</b> with the account that created the Hisab project (the same one where the Sheets API was switched on).',
      'Go to <b>APIs &amp; Services → Credentials → OAuth 2.0 Client IDs</b> and look for a row of type <b>Web application</b>. Copy the <b>Client ID</b> column value (ends <code>.apps.googleusercontent.com</code>) — not the secret.',
      'No such row, or a different ID? Press <b>Create credentials → OAuth client ID → Web application</b> and under <b>Authorised JavaScript origins</b> add exactly: <b>'+esc(origin)+'</b>.',
      'Paste the new ID in the “Google OAuth Client ID” box on this page → <b>💾 Use this Client ID</b> → <b>🔐 Sign in with Google</b>. It works at once on this device; after that put the same ID in <code>config.js</code> so the other phone works too.',
      'If the box already shows the exact ID from the console and Google still says invalid: that client (or the whole project) was deleted — make a new one (step 4). A Client ID from another project or another Google account can never work here.',
      'Last case, and a common one after config.js was fixed: this phone is still running an <b>old cached copy of config.js</b>. Press <b>🔄 Re-read config.js</b> below, or hard-reload (desktop: Ctrl+Shift+R / Cmd+Shift+R; Android: Chrome ⋮ → History → Clear browsing data → Cached images and files; iPhone Home-Screen icon: remove it and add the page again). Then sign in once more.'
    ]};
  if(has('origin_mismatch','redirect_uri_mismatch','authorized javascript origins','origin not allowed','unregistered','no registered origin','is not registered','registered origin'))
    return {title:'This web address is not allowed for that Client ID',steps:[
      'Copy this address, exactly as it is: <b>'+esc(origin)+'</b>',
      'In <b>console.cloud.google.com → APIs &amp; Services → Credentials</b>, open your <b>Web application</b> client and paste it under <b>Authorised JavaScript origins</b> → Save.',
      'Testing on your own computer? Add <b>http://localhost:8000</b> as well.',
      'Wait a minute for Google to save it, then press <b>🔐 Sign in with Google</b> again. (Opening <code>index.html</code> straight from your phone/files — a <code>file://</code> address — can never sign in; it must be served over http/https. On-device saving still works.)'
    ]};
  if(has('unauthorized_client'))
    return {title:'That Client ID is not a “Web application” client',steps:[
      'Android / iOS / Desktop / TV client IDs are refused by browser sign-in.',
      'In <b>Credentials → Create credentials → OAuth client ID</b> choose <b>Web application</b>, add <b>'+esc(origin)+'</b> under Authorised JavaScript origins, then paste that new Client ID in the box above → <b>💾 Use this Client ID</b>.'
    ]};
  /* 403 access_denied is NOT an app bug and NOT a wrong address: Google already
     accepted the Client ID and the origin (those answer invalid_client /
     origin_mismatch), it refused the ACCOUNT that tried to sign in. */
  if(has('access_denied','given you access','currently being tested','verified by google','has not been verified','unapproved','app not verified','unverified','test users'))
    return {title:'Google allowed the app but refused this Google account (Error 403: access_denied)',steps:[
      'First, what is NOT wrong: Google <b>recognised</b> the Client ID <b>'+esc(shortId(getClientId()))+'</b> and this web address <b>'+esc(origin)+'</b> — a wrong one of those gives <i>401 invalid_client</i> or <i>origin_mismatch</i> instead. What Google turned down is the <b>Google account</b> that signed in. Nothing was lost: every entry stays saved on this device.',
      '<b>Most likely — the app is still in “Testing”.</b> Open <b>console.cloud.google.com</b> with the account that made the project → <b>APIs &amp; Services → OAuth consent screen</b>. If <b>Publishing status</b> reads <b>Testing</b>, only listed accounts can sign in: press <b>Audience → Test users → + Add users</b>, add <b>every</b> partner’s Google address (100 max), <b>Save</b>, then press <b>🔐 Sign in with Google</b> again. Google’s own wording for this is “The developer hasn’t given you access to this app. It’s currently being tested…”.',
      '<b>Or publish the app:</b> on that same screen press <b>Publish app</b> (“In production”). Any Google account can then sign in — the “Google hasn’t verified this app” warning on the first screen is normal, press <b>Continue</b>. Publishing removes the test-user list entirely.',
      '<b>If the consent screen is Internal</b> (Google Workspace only): that person must sign in with a <b>work address in your organisation</b> — a personal <code>@gmail.com</code> is always refused here. Either use the work address, or change the consent screen to <b>External</b> and add the partners as test users (step 2).',
      '<b>Workspace admins:</b> if <b>Security → Access and data control → API controls → App access control</b> is set to “Trust only apps from your domain” / “only trusted Google OAuth clients”, this client is refused for the whole organisation. Add this Client ID there — <b>'+esc(shortId(getClientId()))+'</b> — or allow all apps.',
      '<b>Tapped Cancel by mistake?</b> Google answers with this same error when <b>Cancel</b> / <b>Deny</b> is pressed on the “Hisab wants access to your Google Sheets” screen. Press <b>🔐 Sign in with Google</b> once more and choose <b>Allow</b>. If an old half-granted permission is stuck, remove it at <b>myaccount.google.com/permissions</b>, then sign in again.'
    ]};
  if(has('idpiframe','cookies are disabled','third-party cookies','failed to set the'))
    return {title:'The browser blocked Google’s sign-in window',steps:[
      'Open the app directly in <b>Chrome</b> (Android) or <b>Safari</b> (iPhone) — the in-app browsers of WhatsApp / Instagram / Facebook cannot open Google sign-in. Tap the ⋮ / Share button on the link and choose “Open in Chrome” / “Open in Safari”.',
      'Allow cookies for this site (do not use Incognito / Private mode for sign-in), then try again.'
    ]};
  if(has('popup_blocked','popup_blocked_by_browser'))
    return {title:'The Google window was blocked',steps:[
      'Allow pop-ups for <b>'+esc(origin)+'</b> (Chrome: click the blocked-window icon at the right of the address bar → Site settings → Pop-ups and redirects → Allow), then press <b>🔐 Sign in with Google</b> once and finish in the new window.'
    ]};
  if(has('popup_closed','closed before','dismissed'))
    return {title:'The Google window was closed before finishing',steps:[
      'Press <b>🔐 Sign in with Google</b> again and complete the sign-in in the small Google window — choose the account, then press <b>Continue</b> / <b>Allow</b> on the “Hisab wants access to your Google Sheets” screen.',
      'Press the button once only; a second press while the Google window is open restarts it.'
    ]};
  if(has('silent_timeout'))
    return {title:'Google did not answer the quiet sign-in check',steps:[
      'Press <b>🔐 Sign in with Google</b> once and finish in the Google window — that gives this device a fresh permission (they last about an hour).',
      'Nothing is lost meanwhile: every entry is already saved on this device and goes to the Sheet on the next submit, or with <b>🔄 Push app data to Sheet</b>.'
    ]};
  if(has('gsi_not_loaded','no_access_token','could not be loaded','check internet'))
    return {title:'Google sign-in did not load on this device',steps:[
      'The Google sign-in script comes from <code>accounts.google.com</code> — check the internet connection, and that nothing (ad-blocker, firewall, school/office filter, DNS blocker like Brave Shields) is blocking it.',
      'Turn the ad-blocker off for this site, reload the page, and try once. Data keeps saving on the device meanwhile, so nothing is lost.'
    ]};
  if(has('insufficient authentication scopes','insufficient','does not have access',' revoked'))
    return {title:'The old permission is still stored on this device',steps:[
      'Press <b>🚪 Sign out</b>, reload the page, then <b>🔐 Sign in with Google</b> and press <b>Allow</b> on the consent screen. This re-issues a fresh permission for the Sheet.'
    ]};
  if(has('has not been used','api not enabled','not been enabled','serviceusage','access not config'))
    return {title:'The Google Sheets API is not switched on in that project',steps:[
      'In <b>console.cloud.google.com</b>, pick the project that owns this Client ID → <b>APIs &amp; Services → Library</b> → search <b>Google Sheets API</b> → <b>Enable</b>.',
      'Wait ~1 minute, reload the app, press <b>🔐 Sign in with Google</b> again. (If it says “project not found / must be enabled”, the Client ID belongs to a project you did not create — use your own project.)'
    ]};
  if(has('does not have permission','permissiondenied','403'))
    return {title:'The signed-in Google account cannot edit this Sheet',steps:[
      'Open the Sheet: <b>'+esc(sheetUrl)+'</b> — if it does not open, that account has no access.',
      'On the Sheet press <b>Share</b> → add the exact email address you signed in with → role <b>Editor</b> → Send.',
      'Then in the app: <b>🚪 Sign out</b> → <b>🔐 Sign in with Google</b> with that same account. Each partner signs in with their own account — every one of them needs Editor access.',
      'Rather make your own Sheet? In the <b>Google Sheet to write into</b> box above press <b>🆕 New empty Sheet</b>, paste its address → <b>💾 Use this Sheet</b> → sign in again. It is then yours alone, so put the same ID in <code>config.js</code> only if the whole team should write into it.'
    ]};
  if(has('not found','404','no such sheet','entity was not found'))
    return {title:'That Google Sheet does not exist — and Hisab cannot create one',steps:[
      'The sign-in worked. What failed is the Sheet <b>'+esc(getSheetId()||'(none)')+'</b> (from <b>'+esc(sheetIdSource().from)+'</b>): it is not a Sheet this account can open. <b>Hisab never creates a Google Sheet</b> — the Sheets API can only add tabs to a file that already exists, so nothing new can appear in Drive until an existing Sheet is named here.',
      'Make one once: in the <b>Google Sheet to write into</b> box above press <b>🆕 New empty Sheet</b> (or open <b>sheet.new</b> in a new tab).',
      'Copy the address from the browser bar → paste it in that box → <b>💾 Use this Sheet</b> → <b>🔐 Sign in with Google</b> again. The 5 tabs are created in it straight away. To keep it on every phone, put the same ID in <code>config.js</code> as <code>HISAB_SPREADSHEET_ID</code>.',
      'Already using the right Sheet? Then it belongs to another Google account: open <b>'+esc(sheetUrl)+'</b> with <i>that</i> account and press <b>Share</b> → add the address you sign in with here → role <b>Editor</b>.'
    ]};
  if(has('failed to fetch','networkerror','net::','err_','offline','load failed'))
    return {title:'No connection to Google right now',steps:[
      'Check the internet (mobile data / WiFi) — turning airplane mode on and off usually clears it.',
      'Nothing is lost: every entry is already saved on this device. Once online, press <b>🔄 Push app data to Sheet</b> to push whatever did not go through.'
    ]};
  return null;
}
function showSetupAlert(raw){
  if(raw)noteError(raw);
  const box=document.getElementById('shAlert');
  if(!box)return;
  const adv=googleAdvice(raw);
  if(!raw||!adv){box.innerHTML='';box.style.display='none';return;}
  box.innerHTML='<h4>❌ '+adv.title+'</h4>'
    +'<div class="said">Google said: “'+esc(String((raw&&raw.message)||raw))+'”</div>'
    +'<ol class="fixList">'+adv.steps.map(s=>'<li>'+s+'</li>').join('')+'</ol>'
    +'<div class="actions"><button class="btn ghost sm" onclick="copyText(document.querySelector(\'#shAlert\').innerText)">📋 Copy this fix</button>'
    +(idSource().from==='device'?'<button class="btn ghost sm" onclick="useConfigIdAndRetry()">↩ Use the config.js Client ID and try again</button>':'')
    +'<button class="btn ghost sm" onclick="recheckConfigFile()">🔄 Re-read config.js</button>'
    +'<button class="btn ghost sm" onclick="closeSetupAlert()">✕ Close</button></div>';
  box.className='alertBox';box.style.display='';alertKey=adv.title;
  if(adv.title.indexOf('Client ID')>=0||adv.title.indexOf('not allowed for that Client')>=0){const d=document.getElementById('gClientIdBox');if(d)d.open=true;}
  if(/No Google Sheet|not a Google Sheet|Sheet ID|Sheet to write into|does not exist|cannot edit this Sheet/i.test(adv.title)){const d=document.getElementById('gSheetIdBox');if(d)d.open=true;}
  try{box.scrollIntoView({behavior:'smooth',block:'nearest'});}catch(e){}
}
function closeSetupAlert(){alertKey='';const b=document.getElementById('shAlert');if(b){b.innerHTML='';b.style.display='none';}}
function renderClientIdBox(){
  const src=idSource(),v=checkClientId(src.id);
  const tag=document.getElementById('cidTag'),inp=document.getElementById('clientId'),hint=document.getElementById('cidHint'),box=document.getElementById('gClientIdBox');
  const noFile=settingsFileState()==='missing';
  if(tag){tag.textContent=(src.id?(src.from==='device'?'typed on this device':'from config.js'):(noFile?'config.js did not load':'not set'))
      +(noFile&&src.from==='device'?' (config.js did not load)':'');tag.className='tag '+(v.ok?'ok':'bad');}
  if(inp&&document.activeElement!==inp)inp.value=src.id;
  if(hint)hint.innerHTML=esc(v.msg);
  if(box&&!v.ok)box.open=true;
}
function clientIdTyped(){
  const raw=cleanId(document.getElementById('clientId').value),v=checkClientId(raw),hint=document.getElementById('cidHint');
  if(hint)hint.innerHTML=raw?esc(v.msg):esc('Paste the Client ID from Google Cloud Console → Credentials → OAuth 2.0 Client IDs (row type “Web application”).');
}
/* returns {ok,changed:'override'|'config'|'cleared'|'same',msg} */
function applyClientIdFromBox(quiet){
  const inp=document.getElementById('clientId');
  const raw=inp?cleanId(inp.value):'';
  const cur=regClientId(storeItem(CID_KEY));
  if(!raw){
    if(cur){setStoreItem(CID_KEY,'');tokenClient=null;renderClientIdBox();updateSheetStatus();if(!quiet)flash('shMsg','Client ID box emptied — back to the value in config.js.',false);}
    return {ok:true,changed:cur?'cleared':'none'};
  }
  const v=checkClientId(raw);
  if(!v.ok){showSetupAlert(clientProblem(v));return {ok:false,msg:v.msg};}
  const id=regClientId(raw);
  if(id===GOOGLE_CLIENT_ID){            // same as the file → no need to keep a device copy
    if(cur){setStoreItem(CID_KEY,'');tokenClient=null;}
    renderClientIdBox();updateSheetStatus();
    if(!quiet)flash('shMsg','✅ Same as config.js — nothing extra saved on this device.',true);
    return {ok:true,changed:'config'};
  }
  if(id===cur){renderClientIdBox();return {ok:true,changed:'same'};}
  setStoreItem(CID_KEY,id);tokenClient=null;
  renderClientIdBox();updateSheetStatus();
  if(!quiet)flash('shMsg','✅ Using that Client ID on this device. Now press Sign in with Google.',true);
  return {ok:true,changed:'override'};
}
function saveClientId(){applyClientIdFromBox(false);}
function resetClientId(){
  setStoreItem(CID_KEY,'');tokenClient=null;
  const inp=document.getElementById('clientId');if(inp)inp.value=GOOGLE_CLIENT_ID||'';
  renderClientIdBox();updateSheetStatus();
  flash('shMsg',GOOGLE_CLIENT_ID?'✅ Back to the Client ID in config.js ('+shortId(GOOGLE_CLIENT_ID)+').':'config.js has no Client ID yet — paste one in the box above.',!!GOOGLE_CLIENT_ID);
}

/* ---------- token requests ---------- */
function gsiReady(){return !!(window.google&&window.google.accounts&&window.google.accounts.oauth2);}
/* connected = a token that is still valid (30 s safety margin) */
function isGoogleConnected(){return !!(AUTH.token&&AUTH.expiresAt>Date.now()+30000);}
function initTokenClient(){
  const id=getClientId();
  if(!id||!gsiReady())return null;
  if(tokenClient&&tokenClientId===id)return tokenClient;
  tokenClientId=id;
  tokenClient=window.google.accounts.oauth2.initTokenClient({
    client_id:id,
    scope:extraScopeOk?GS_SCOPES:GS_SCOPES_BASE,
    callback:resp=>{
      if(resp&&resp.error){finishAuth(noteError(authErr(resp.error,resp.error_description||resp.error)));return;}
      if(!resp||!resp.access_token){finishAuth(noteError(authErr('no_access_token','Google sent back no access token.')));return;}
      /* the token is kept even when the caller already gave up (timed out) */
      AUTH={token:resp.access_token,expiresAt:Date.now()+(Number(resp.expires_in)||3600)*1000};
      saveAuth();updateSheetStatus();
      finishAuth(null,AUTH.token);
    },
    error_callback:err=>{
      finishAuth(noteError(authErr((err&&err.type)||'popup_failed',(err&&(err.type||err.message))||'The Google window was closed before finishing.')));
    }
  });
  return tokenClient;
}
function finishAuth(err,token){
  const p=pendingAuth;pendingAuth=null;
  if(p&&p.timer)clearTimeout(p.timer);
  if(!p)return;                    // already timed out — an auth result still updates AUTH above
  if(err)p.reject(err);else p.resolve(token);
}
function requestToken(interactive){
  if(pendingAuth)return pendingAuth.promise;     // a Google window is already open → join it, never "busy"
  const v=checkClientId(getClientId());
  if(!v.ok)return Promise.reject(noteError(clientProblem(v)));
  const tc=initTokenClient();
  if(!tc)return Promise.reject(noteError(authErr('gsi_not_loaded','Google sign-in could not be loaded on this device.')));
  const p={};
  p.promise=new Promise((res,rej)=>{p.resolve=res;p.reject=rej;});
  pendingAuth=p;
  /* silent refreshes can stay unanswered forever when there is nothing to refresh */
  if(!interactive)p.timer=setTimeout(()=>finishAuth(noteError(authErr('silent_timeout','Google did not answer the silent sign-in — press “Sign in with Google”.') )),9000);
  try{tc.requestAccessToken({prompt:interactive?'consent':''});}
  catch(e){finishAuth(noteError(e));}
  return p.promise;
}
/* interactive=true → account chooser + consent (first sign-in / re-consent).
   interactive=false → silent refresh (needs a recent grant; used for retries
   from button clicks so no full popup is shown). */
async function getAccessToken(interactive){
  if(isGoogleConnected())return AUTH.token;
  const id=getClientId();
  if(!id)throw noteError(clientProblem(checkClientId(id)));
  return requestToken(interactive);
}
function isAuthError(e){return /no_client_id|invalid_client|unauthorized_client|origin_mismatch|redirect_uri|gsi_not_loaded|silent_timeout|no_access_token|popup|access_denied|unauthorized|idpiframe|auth failed|does not look right|not set/i.test(String(((e&&e.message)||e)+' ')+String((e&&e.code)||''));}

/* ---------- Google Sheets API v4 ---------- */
/* Every call carries the signed-in user's token. Tokens are (re)obtained
   silently (prompt:'') so the user never sees a popup unless they press a
   Sign-in button — and only from a click, browsers block the rest. */
async function sheetFetch(url,opts={}){
  const run=async tok=>{
    if(String(opts.method||'GET').toUpperCase()!=='GET')assertCurrentApp();
    return fetch(url,{
      method:opts.method||'GET',
      headers:{Authorization:'Bearer '+tok,'Content-Type':'application/json'},
      body:opts.body!==undefined?JSON.stringify(opts.body):undefined
    });
  };
  let tok=await getAccessToken(false);
  let res=await run(tok);
  if(res.status===401){            // token expired / revoked mid-session → one silent refresh, then one retry
    clearAuth();
    tok=await getAccessToken(false);
    res=await run(tok);
    if(res.status===401)throw authErr('auth_failed','Google refused the new sign-in for this Sheet.');
  }
  return res;
}
async function sheetJSON(url,opts){
  let res;
  try{res=await sheetFetch(url,opts);}
  catch(e){throw noteError(e);}
  const j=await res.json().catch(()=>({}));
  if(!res.ok){
    const e=new Error((j.error&&j.error.message)||('HTTP '+res.status));
    e.status=res.status;e.code=(j.error&&j.error.status)||'';
    throw noteError(e);
  }
  return j;
}
/* One actionable message per Google problem — shown at most once per kind, so
   a background sync failure cannot nag on every submit. */
function reportProblem(e,force){
  noteError(e);
  const adv=googleAdvice(e);
  if(!adv)return false;
  if(!force&&adv.title===alertKey)return false;
  showSetupAlert(e);
  return true;
}
/* Create any missing tab + header row (like the old script did automatically).
   The tab's internal number (sheetId) is remembered here as well: deleting ONE row
   needs it, and every delete in this app is a single row, never a whole tab. */
function ensureTabs(){
  if(ensureTabsPromise)return ensureTabsPromise;
  ensureTabsPromise=(async()=>{
    const meta=await sheetJSON(GS_BASE+'?fields=sheets.properties(title,sheetId)');
    const have=new Set();
    (meta.sheets||[]).forEach(s=>{
      const p=s.properties||{};
      if(!p.title)return;
      have.add(p.title);
      if(p.sheetId!==undefined&&p.sheetId!==null)SHEET_IDS[p.title]=p.sheetId;
    });
    const missing=TABS.filter(t=>!have.has(t));
    if(missing.length){
      await sheetJSON(GS_BASE+':batchUpdate',{method:'POST',body:{requests:missing.map(t=>({addSheet:{properties:{title:t}}}))}});
      await sheetJSON(GS_BASE+'/values:batchUpdate',{method:'POST',body:{
        valueInputOption:'RAW',
        data:missing.map(t=>({range:t+'!A1',values:[SHEET_COLS[t]]}))
      }});
      SHEET_HEADERS={};                       // the tabs were just created → re-read the headings
      const meta2=await sheetJSON(GS_BASE+'?fields=sheets.properties(title,sheetId)');
      (meta2.sheets||[]).forEach(s=>{
        const p=s.properties||{};
        if(p.title&&p.sheetId!==undefined&&p.sheetId!==null)SHEET_IDS[p.title]=p.sheetId;
      });
    }
  })().catch(e=>{ensureTabsPromise=null;throw e;});
  return ensureTabsPromise;
}
/* A column letter from a 0-based index: 0→A, 25→Z, 26→AA … */
function colLetter(i){
  let s='',n=Number(i)+1;
  while(n>0){const r=(n-1)%26;s=String.fromCharCode(65+r)+s;n=Math.floor((n-1)/26);}
  return s;
}
/* the header row of one tab, fetched on demand (before the first append on a fresh
   device, or when a tab is created while the app is running). A tab whose first row
   holds no headings has nothing to follow: the arrangement is then taken from the
   rows that are already there (never guessed), and a tab that is completely empty
   simply gets the current headings written before its first row — so an entry can
   never land one column out. */
async function ensureHeaders(sheet){
  if(SHEET_HEADERS[sheet])return SHEET_HEADERS[sheet];
  try{
    const j=await sheetJSON(GS_BASE+'/values/'+encodeURIComponent(sheet)+'!1:1?valueRenderOption=UNFORMATTED_VALUE');
    const h=((j.values&&j.values[0])||[]).map(v=>String(v??'').trim());
    while(h.length&&h[h.length-1]==='')h.pop();
    if(h.length){SHEET_HEADERS[sheet]=h;return h;}
    /* row 1 is empty — look at what is actually in the tab */
    const k=await sheetJSON(GS_BASE+'/values/'+encodeURIComponent(sheet)+'!A1:Z5?valueRenderOption=UNFORMATTED_VALUE');
    const rows=((k&&k.values)||[]).filter(r=>r.some(v=>String(v??'').trim()!==''));
    if(!rows.length){
      SHEET_HEADERS[sheet]=SHEET_COLS[sheet].slice();          // empty tab → current headings first
      await sheetJSON(GS_BASE+'/values/'+encodeURIComponent(sheet)+'!A1?valueInputOption=RAW',{method:'PUT',body:{values:[SHEET_COLS[sheet]]}});
      return SHEET_HEADERS[sheet];
    }
    /* follow the arrangement those rows are really written in */
    SHEET_HEADERS[sheet]=(legacyLayoutFor(sheet,rows[0],SHEET_COLS[sheet])||SHEET_COLS[sheet]).slice();
  }catch(e){}
  return SHEET_HEADERS[sheet];
}
/* The arrangement a write follows is the Sheet's own header row. New sync metadata
   columns are appended when an older Sheet first receives a write; existing columns
   are never moved. */
async function sheetColsForWrite(sheet){
  const h=(await ensureHeaders(sheet))||SHEET_COLS[sheet].slice();
  const missing=(SHEET_COLS[sheet]||[]).filter(c=>OPTIONAL_SYNC_COLS.has(c)&&h.indexOf(c)===-1);
  if(missing.length){
    const at=colLetter(h.length)+'1';
    await sheetJSON(GS_BASE+'/values/'+encodeURIComponent(sheet)+'!'+at+'?valueInputOption=RAW',{method:'PUT',body:{values:[missing]}});
    h.push(...missing);
    SHEET_HEADERS[sheet]=h.slice();
  }
  return h;
}
async function appendRow(sheet,row){
  const rows=Array.isArray(row)&&Array.isArray(row[0])?row:[row];   // one row or several, in one call
  const url=GS_BASE+'/values/'+encodeURIComponent(sheet)+'!A1:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS';
  const body={values:rows};
  try{await sheetJSON(url,{method:'POST',body});}
  catch(e){
    if(!/parse range/i.test(String(e.message)))throw e;   // tab missing → create it and retry once
    await ensureTabs();
    await sheetJSON(url,{method:'POST',body});
  }
}
/* ==================================================================
   OPTIONAL SECOND SHEET BACKUP
   ==================================================================
   The main Sheet remains the collaborative, row-safe source of truth. A backup is
   a separately configured, upload-only Sheet that receives a complete snapshot when
   the user presses the backup button (or after a primary push when automatic backup is on).
   It uses the same Google sign-in, never changes the main Sheet, and never reads backup
   rows into DB. Existing backup data rows are cleared and replaced with this device's
   current rows; the five tabs and their headings are created automatically. */
function backupBase(){const id=getBackupSheetId();return id?GS_API+id:'';}
async function backupEnsureTabs(base){
  const meta=await sheetJSON(base+'?fields=sheets.properties(title,sheetId)');
  const have=new Set();
  (meta.sheets||[]).forEach(s=>{
    const p=s.properties||{};
    if(!p.title)return;
    have.add(p.title);
    if(p.sheetId!==undefined&&p.sheetId!==null)SHEET_IDS['backup:'+p.title]=p.sheetId;
  });
  const missing=TABS.filter(t=>!have.has(t));
  if(missing.length){
    await sheetJSON(base+':batchUpdate',{method:'POST',body:{requests:missing.map(t=>({addSheet:{properties:{title:t}}}))}});
    await sheetJSON(base+'/values:batchUpdate',{method:'POST',body:{valueInputOption:'RAW',data:missing.map(t=>({range:t+'!A1',values:[SHEET_COLS[t]]}))}});
    const meta2=await sheetJSON(base+'?fields=sheets.properties(title,sheetId)');
    (meta2.sheets||[]).forEach(s=>{
      const p=s.properties||{};
      if(p.title&&p.sheetId!==undefined&&p.sheetId!==null)SHEET_IDS['backup:'+p.title]=p.sheetId;
    });
  }
}
async function backupEnsureHeaders(base,tab){
  const key=backupSetupId+':'+tab;
  if(backupHeaders[key])return backupHeaders[key];
  let h=[];
  try{
    const j=await sheetJSON(base+'/values/'+encodeURIComponent(tab)+'!1:1?valueRenderOption=UNFORMATTED_VALUE');
    h=((j.values&&j.values[0])||[]).map(v=>String(v??'').trim());
    while(h.length&&h[h.length-1]==='')h.pop();
  }catch(e){h=[];}
  if(!h.length){
    h=SHEET_COLS[tab].slice();
    await sheetJSON(base+'/values/'+encodeURIComponent(tab)+'!A1?valueInputOption=RAW',{method:'PUT',body:{values:[h]}});
  }
  /* A backup must be restorable, so add any current app column that an older backup
     does not have. Existing columns keep their order; nothing is moved. */
  const missing=SHEET_COLS[tab].filter(c=>h.indexOf(c)===-1);
  if(missing.length){
    const old=h.length;
    h=h.concat(missing);
    await sheetJSON(base+'/values:batchUpdate',{method:'POST',body:{valueInputOption:'RAW',data:missing.map((c,i)=>({range:tab+'!'+colLetter(old+i)+'1',values:[[c]]}))}});
  }
  backupHeaders[key]=h.slice();
  return backupHeaders[key];
}
async function backupAppendRows(base,tab,rows,headers){
  if(!rows.length)return;
  await sheetJSON(base+'/values/'+encodeURIComponent(tab)+'!A1:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS',{method:'POST',body:{values:rows.map(r=>toSheetRow(tab,r,headers))}});
}
/* Upload only: this deliberately does not call values:batchGet for backup data. It
   clears rows 2 onward in each app tab, keeps the heading row, and writes the
   current device rows. Nothing from the backup can enter DB or be merged locally. */
async function backupSnapshot(){
  const base=backupBase();
  if(!base)throw new Error('No backup Sheet is configured.');
  const done={uploaded:0,tabs:0};
  for(const tab of TABS){
    const headers=backupHeaders[backupSetupId+':'+tab]||SHEET_COLS[tab];
    await sheetJSON(base+'/values/'+encodeURIComponent(tab)+'!A2:ZZ:clear',{method:'POST',body:{}});
    const local=(DB[TAB_TO_DB[tab]]||[]).filter(r=>r&&r.id);
    if(local.length)await backupAppendRows(base,tab,local,headers);
    done.uploaded+=local.length;
    done.tabs++;
  }
  return done;
}
let backupPromise=null,backupQueued=false;
async function backupToSheet({interactive=false,silent=false}={}){
  if(backupPromise)return backupPromise;
  const id=getBackupSheetId();
  if(!id){if(!silent)flash('backupMsg','Set a different backup Google Sheet first.',false);return false;}
  const check=checkBackupSheetRef(id);
  if(!check.ok){if(!silent)flash('backupMsg',check.msg,false);return false;}
  backupPromise=(async()=>{
    try{
      if(!silent)flash('backupMsg','Preparing the backup Sheet…');
      await getAccessToken(interactive);
      await waitForSyncSafety();
      const base=backupBase();
      const changed=backupSetupId!==id;
      backupSetupId=id;
      if(changed)backupHeaders={};
      await backupEnsureTabs(base);
      for(const tab of TABS)await backupEnsureHeaders(base,tab);
      if(!silent&&!confirm('Upload the current data on this device to the upload-only backup Sheet?\n\nThe backup Sheet is never imported into the app. Its existing app rows will be replaced by this device snapshot.'))return false;
      const done=await backupSnapshot();
      const msg='✅ Upload-only backup Sheet updated — '+done.uploaded+' row'+(done.uploaded===1?'':'s')+' uploaded across '+done.tabs+' tabs.';
      if(!silent){flash('backupMsg',msg,true);toast('✅ Backup copied to second Google Sheet');}
      return true;
    }catch(e){
      if(!silent)flash('backupMsg','❌ Backup failed: '+((e&&e.message)||e),false);
      if(!silent)toast('❌ Backup Sheet was not updated; the main Sheet and device are unchanged.');
      return false;
    }finally{backupPromise=null;}
  })();
  return backupPromise;
}
function backupNow(){
  if(!applyBackupSheetIdFromBox(true).ok)return;
  backupToSheet({interactive:true});
}
async function maybeAutoBackup(){
  if(!autoBackupEnabled()||!getBackupSheetId())return false;
  if(backupPromise){
    backupQueued=true;
    const first=await backupPromise;
    /* A second record may have been saved while the first snapshot was in flight. */
    if(backupQueued){
      backupQueued=false;
      return backupToSheet({interactive:false,silent:true});
    }
    return first;
  }
  return backupToSheet({interactive:false,silent:true});
}
async function sendRecord(sheet,rec){
  if(!AUTH.token){toast('💾 Saving on device — sign in on the Google Sheet tab to sync');updateSheetStatus();return;}
  /* This row is being written at this very moment, so a push running in the same moment must
     not write it a second time (that would make two rows in the Sheet for one entry). */
  rec._sending=true;
  try{
    await waitForSyncSafety();
    const cols=await sheetColsForWrite(sheet);       // follow the Sheet's own columns
    touchRec(rec);                                   // this row is newer than anything in the Sheet
    await appendRow(sheet,toSheetRow(sheet,rec,cols));
    rec.synced=true;persist();
    toast('✅ Saved & sent to Google Sheet');
    closeSetupAlert();
    /* Optional second copy: a backup failure never changes the successful primary write. */
    maybeAutoBackup();
  }catch(e){
    if(e&&e.name==='HisabStorageError'){toast('⚠ Not sent — save on this device first. See the storage warning.');return;}
    if(e&&e.name==='HisabAppUpdateRequired'){toast('⚠ Update this tab before sending to the Google Sheet.');return;}
    if(reportProblem(e)||alertKey)toast('💾 Saved on device — the fix is shown on the Google Sheet tab');
    else if(isAuthError(e))toast('💾 Saved on device — sign in on the Google Sheet tab to sync');
    else toast('💾 Saved on device — not sent to the Sheet, retry with 🔄 Push app data to Sheet');
  }finally{
    delete rec._sending;                             // never stored, never left behind
  }
  updateSheetStatus();
}
/* ==================================================================
   THE SAFE SYNC ENGINE — one row at a time, never a whole tab
   ==================================================================
   Every write in this app now goes to ONE row, found by its `id`:

     a new entry     → append one row            (values:append)
     an edited entry → rewrite only that row     (values:update, that row's number)
     a deleted entry → remove only that row      (deleteDimension, that row's number)

   `values:clear` is NEVER used again. That was the bug: a push cleared all five
   tabs and rewrote them from one phone's memory, so a phone holding 3 rows could
   wipe the 500 rows in the Sheet it had never read — "the whole Sheet went empty"
   the moment the other partner signed in or pressed a button.

   Before anything is written the Sheet is read and merged first, so nothing another
   partner entered can be lost, and every row carries an `updatedAt` stamp: when both
   phones hold the same row, the newer one wins.

   Nothing here ever deletes a row that this device has not read.
   ================================================================== */

/* ---------- rows deleted on this device, waiting to leave the Sheet ---------- */
let PENDING_DELETE_STATE=(function(){
  try{const m=JSON.parse(storeItem(PENDING_DEL_KEY)||'{}');return (m&&typeof m==='object'&&!Array.isArray(m))?m:{};}catch(e){return {};}
})();
function pendingDeletes(){return JSON.parse(JSON.stringify(PENDING_DELETE_STATE));}
function savePendingDeletes(m){
  PENDING_DELETE_STATE=(m&&typeof m==='object')?JSON.parse(JSON.stringify(m)):{};
  if(storageManager)persist();
  else setStoreItem(PENDING_DEL_KEY,Object.keys(PENDING_DELETE_STATE).length?JSON.stringify(PENDING_DELETE_STATE):'');
}
function addPendingDelete(tab,id){
  if(!tab||!id)return;
  const m=pendingDeletes(),list=m[tab]||[];
  if(list.indexOf(String(id))===-1)list.push(String(id));
  m[tab]=list;savePendingDeletes(m);
}
function dropPendingDelete(tab,id){
  const m=pendingDeletes(),list=(m[tab]||[]).filter(x=>x!==String(id));
  if(list.length)m[tab]=list;else delete m[tab];
  savePendingDeletes(m);
}
function isPendingDelete(tab,id){
  const m=pendingDeletes();
  return (m[tab]||[]).indexOf(String(id))!==-1;
}
function pendingDeleteCount(){
  const m=pendingDeletes();
  return Object.keys(m).reduce((n,k)=>n+(m[k]||[]).length,0);
}
/* a record that changed on this device: newer than the Sheet's copy, not sent yet */
function touchRec(rec){
  if(!rec)return rec;
  rec.updatedAt=new Date().toISOString();
  rec.synced=false;
  return rec;
}
/* ISO stamps compare as plain strings; rows written before this column existed have none */
const stampOf=rec=>String((rec&&rec.updatedAt)||'');
const sheetCopyNewer=(mine,theirs)=>{const a=stampOf(mine),b=stampOf(theirs);return !!b&&(!a||b>a);};
function markAllSynced(){
  /* a row that is being written right now is not marked as sent: if that write failed, it must
     still count as "not sent yet" — otherwise the next pull would read it as a row that another
     device deleted, and drop it. */
  [...DB.employees,...DB.dutyLeave,...DB.payments,...DB.receipts,...DB.expenses].forEach(x=>{if(x&&!x._sending)x.synced=true;});
  persist();updatePushButtons();
}
/* Delete records HERE (this device) and remember their ids so their own rows leave
   the Sheet as well. This is what the ✕ / re-activate / "End duty" paths use: one
   row disappears instead of the whole Sheet being rewritten from this phone. */
function removeRecords(list,ids){
  const tab=DB_TO_TAB[list];
  const gone=(Array.isArray(ids)?ids:[ids]).map(String).filter(Boolean);
  if(!gone.length)return 0;
  const set=new Set(gone);
  DB[list]=(DB[list]||[]).filter(r=>!set.has(String(r.id)));
  gone.forEach(id=>addPendingDelete(tab,id));
  persist();updatePushButtons();
  return gone.length;
}

/* 🔄 Push app data to Sheet — "make the Sheet match these books", safely:
   1) read the Sheet        2) merge it with this device   3) write only what differs.
   One push runs at a time: a button pressed twice (or a delete that also syncs) joins the
   push already running instead of racing it — two overlapping pushes could delete a row
   that the first one had already shifted. */
let pushPromise=null;
async function syncAll(){
  if(pushPromise)return pushPromise;
  pushPromise=runPush().then(v=>{pushPromise=null;return v;},e=>{pushPromise=null;throw e;});
  return pushPromise;
}
async function runPush(){
  if(!getClientId()){flash('shMsg','Add your Google OAuth Client ID first (see the box above).',false);showSetupAlert(clientProblem(checkClientId(getClientId())));return false;}
  /* A device that was deliberately emptied must never be the one that defines the books:
     the old code asked "overwrite anyway?" and did the wipe. Now it simply refuses. */
  if(isDeviceCleared()){
    flash('shMsg','🧹 This device was cleared on '+String(clearedOn()).slice(0,10)+' — nothing was written. Press ⬇ Load data FROM Sheet to bring the books back (or ↩ Turn the automatic pull back on), then push.',false);
    toast('🧹 Nothing was sent — this device was cleared. Load the Sheet first.');
    return false;
  }
  flash('shMsg',isGoogleConnected()?'Reading the Sheet, then writing only what changed…':'Signing in…');
  try{
    await getAccessToken(true);       // pressing the button IS the user gesture
    await waitForSyncSafety();
    await ensureTabs();
    const fresh=await fetchSheetData();          // 1) READ   — fills SHEET_HEADERS + SHEET_ROWS
    const plan=mergeSheetData(fresh);            // 2) MERGE  — the Sheet's rows + this device's rows
    await waitForSyncSafety();                    // never push a snapshot that failed to save
    const did=await writePlan(plan);             // 3) WRITE  — append / update / delete, one row at a time
    markAllSynced();
    await waitForSyncSafety();
    const backupRequested=autoBackupEnabled()&&!!getBackupSheetId();
    const backupOk=backupRequested?await maybeAutoBackup():true;
    if(sheetSafetyRepair){sheetSafetyRepair=false;sheetSafetyWarning='';}   // the rows are back in the Sheet
    rememberSheet();
    closeSetupAlert();
    renderSafetyNotice();
    const parts=[];
    if(did.added)parts.push(did.added+' new row'+(did.added===1?'':'s')+' added');
    if(did.updated)parts.push(did.updated+' row'+(did.updated===1?'':'s')+' updated');
    if(did.deleted)parts.push(did.deleted+' deleted row'+(did.deleted===1?'':'s')+' removed');
    if(backupRequested&&!backupOk)parts.push('⚠ backup Sheet was not updated');
    const msg=parts.length?('✅ '+parts.join(' • ')+'.'):'✅ The Sheet already matches this device — nothing to write.';
    flash('shMsg',msg,true);
    toast('✅ Google Sheet updated');
    return true;
  }catch(e){
    if(e&&e.name==='HisabStorageError'){flash('shMsg','⚠ Device storage failed. Keep this tab open and retry saving before syncing; some changes may already have reached the Sheet.',false,20000);return false;}
    if(e&&e.name==='HisabAppUpdateRequired'){flash('shMsg','⚠ Update this tab before syncing. Some changes may already have reached the Sheet.',false,20000);return false;}
    const explained=reportProblem(e,true);
    flash('shMsg',explained?'❌ Google refused the write — the fix is shown above.':'❌ Could not write to the Sheet: '+((e&&e.message)||e),false);
    toast('❌ Could not reach Google Sheet — nothing is lost, it is still on this device.');
    return false;
  }finally{
    updateSheetStatus();
  }
}
/* Columns that may hold real DATE / TIME cells: rows written before this app
   wrote through the Sheets API were auto-parsed by Google Sheets and come back
   from the API as serial numbers. Convert them back to yyyy-MM-dd / HH:mm. Rows written
   by this app go in as plain text (valueInputOption=RAW) and round-trip
   exactly as typed — which also kills the old "1899-12-30" time bug. */
const DATE_COLS={Employees:['joinDate','clientDutyStartDate'],DutyLeave:['from','to'],EmployeePayments:['date','periodFrom','periodTo'],ClientReceipts:['date','periodFrom','periodTo'],Expenses:['date']};
const TIME_COLS=new Set(['dutyTime','fromTime','toTime']);
const SHEET_EPOCH=Date.UTC(1899,11,30); // Google Sheets serial 0
const serialToDate=v=>new Date(SHEET_EPOCH+Math.round(v*86400000)).toISOString().slice(0,10);
const serialToTime=v=>{const m=Math.round((v%1)*24*60);return String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');};
async function fetchSheetData(){
  const url=GS_BASE+'/values:batchGet?valueRenderOption=UNFORMATTED_VALUE&'+TABS.map(t=>'ranges='+encodeURIComponent(t)).join('&');
  let j;
  try{j=await sheetJSON(url);}                     // response order matches the requested ranges
  catch(e){
    if(!/parse range/i.test(String(e.message)))throw e;   // a tab is missing → create it and retry once
    await ensureTabs();
    j=await sheetJSON(url);
  }
  const warn=[],shifted=[],where={},shiftedIds={};
  const map=(sheet,i)=>{
    const rows=((j.valueRanges||[])[i]&&j.valueRanges[i].values)||[];
    /* row 1 is the header — remember it, so every write follows the Sheet's own order */
    const headers=(rows[0]||[]).map(v=>String(v??'').trim());
    while(headers.length&&headers[headers.length-1]==='')headers.pop();
    if(headers.length)SHEET_HEADERS[sheet]=headers;
    const missing=missingSheetCols(sheet,headers);
    if(missing.length)warn.push(sheet);
    const out=[],at=[];
    rows.forEach((row,n)=>{
      if(n===0)return;                                     // row 1 = the headings
      if(!row.some(v=>String(v??'').trim()!==''))return;    // ignore trailing blank rows
      const info={};
      const rec=sheetRowToRec(sheet,row,headers,info);
      if(info.legacy){                                      // row was written in the older order
        shifted.push(sheet);
        (shiftedIds[sheet]=shiftedIds[sheet]||[]).push(String(rec.id||''));
      }
      out.push(rec);
      /* WHERE this row physically sits in the tab (1-based, counting the heading row).
         Updates and deletes need it; blank rows are skipped above, so it is the row's
         real position, not the number of rows the app has. */
      at.push({id:String(rec.id||''),row:n+1});
    });
    where[sheet]=at;
    return out;
  };
  const data={
    employees:map('Employees',0),
    dutyLeave:map('DutyLeave',1),
    payments:map('EmployeePayments',2),
    receipts:map('ClientReceipts',3),
    expenses:map('Expenses',4)
  };
  SHEET_ROWS=where;
  SHEET_SHIFTED=shiftedIds;
  const shiftedTabs=[...new Set(shifted)];
  const sentences=[];
  if(warn.length)sentences.push('This Sheet is still in the old arrangement on: '+warn.join(', ')+'.');
  if(shiftedTabs.length)sentences.push(shiftedTabs.join(', ')+' has rows written in the older column order'
    +' — that is why money can show under Date and the saved-at date under Mode; they are read correctly here.');
  sheetLayoutWarning=sentences.length?('⚠ '+sentences.join(' ')+' Press 🔄 Push app data to Sheet once to bring the whole Sheet into the current column layout (rows are rewritten in place, nothing is deleted).'):'';
  return data;
}
/* Read the Sheet + this device, keep BOTH sides, and say exactly what has to be written:
     • a row on both sides   → this device's copy wins if it changed here and is not older
                               than the Sheet's (the `updatedAt` rule); else the Sheet's wins
     • a row only here, unsent → append it (it never reached the Sheet)
     • a row only here, sent   → it was deleted on another phone → drop it here too
     • a row only in the Sheet → add it here, unless THIS device deleted it just now
   An empty tab deletes nothing: if the Sheet comes back empty on a tab that has rows
   here, this device keeps its books and marks them unsent, so the next push puts them
   back. This is the case that used to empty the whole Sheet for everybody. */
/* ==================================================================
   A MISSING ROW IS NOT ALWAYS A DELETED ROW
   ==================================================================
   A row this device sent but the Sheet no longer has used to be read as
   "deleted on the other phone" and dropped here — which is right for one row,
   and a catastrophe for a hundred. That is exactly what the reported wipe was:
   another partner's phone (on the old build) emptied the tabs and wrote its few
   rows back, so every other phone was told its whole book had been deleted and
   threw its own copy away.

   So the two cases are told apart by SIZE. A handful of missing rows is still
   what it always was — an entry deleted on the other phone. A tab that lost
   most of its rows in one go was emptied by the app, and nothing is deleted
   here: those rows are kept, marked "not sent yet", and the next
   🔄 Push app data to Sheet puts them back in the Sheet.

   Deleting a whole block on purpose still works: delete it here as well
   (the ✕ button on a row), and only then does it leave the Sheet.          */
const WIPE_MIN_ROWS=6;                        // six or more rows missing at once…
const WIPE_SHARE=0.3;                         // …and a good part of the tab → a wipe
function looksLikeWipe(deviceRows,missingRows){
  return missingRows>=WIPE_MIN_ROWS && missingRows>=Math.ceil(deviceRows*WIPE_SHARE);
}
function mergeSheetData(fresh){
  const plan={updates:{},appends:{},dropped:0,added:0,empty:[],wiped:[],wipedRows:0};
  TABS.forEach(tab=>{
    const key=TAB_TO_DB[tab];
    const fromSheet=fresh[key]||[];
    const local=(DB[key]||[]).slice();
    const where=SHEET_ROWS[tab]||[];
    const byId=new Map();
    fromSheet.forEach((rec,i)=>{
      const id=String(rec.id||'');
      if(id)byId.set(id,{rec,row:(where[i]&&where[i].row)||0});
    });
    /* ---- the Sheet has NOTHING on this tab, but this device does ---- */
    if(!fromSheet.length){
      if(local.length){
        plan.empty.push(tab);
        local.forEach(r=>{r.synced=false;});
        const queued=local.filter(r=>!r._sending);   // one being written right now is not queued twice
        if(queued.length)plan.appends[tab]=queued;
      }
      DB[key]=local;
      return;
    }
    const out=[],seen=new Set(),updates=[],appends=[];
    const missing=[];                                // sent from here, no longer in the Sheet
    local.forEach(rec=>{
      const id=String(rec.id||'');
      const at=id?byId.get(id):null;
      if(at){
        seen.add(id);
        if(rec.synced===false){
          /* changed here: this copy wins unless the Sheet's copy was changed even later */
          if(stampOf(rec)&&sheetCopyNewer(rec,at.rec))out.push(Object.assign({},at.rec));
          else{updates.push({row:at.row,rec});out.push(rec);}
        }else{
          if(sheetCopyNewer(rec,at.rec))out.push(Object.assign({},at.rec));
          else out.push(rec);
        }
        return;
      }
      if(!id)rec.id=uid();
      /* Only a row this device KNOWS it sent can have been deleted elsewhere. Anything
         that was never confirmed as sent is written to the Sheet instead of being
         thrown away — a pushed row can be removed, a row that never arrived cannot. */
      if(rec._sending){                              // being written right now → not a second time
        out.push(rec);
      }else if(!id||rec.synced!==true){
        appends.push(rec);out.push(rec);
      }else{
        missing.push(rec);                           // decided below: a deletion, or a wipe
      }
    });
    /* One row gone is an entry deleted on the other phone. A whole block gone is the
       Sheet having been emptied by the app — see the note above the function. */
    if(missing.length&&looksLikeWipe(local.length,missing.length)){
      missing.forEach(r=>{r.synced=false;out.push(r);appends.push(r);});
      plan.wiped.push(tab);plan.wipedRows+=missing.length;
    }else{
      plan.dropped+=missing.length;
    }
    fromSheet.forEach((rec,i)=>{
      const id=String(rec.id||'');
      if(id&&seen.has(id))return;
      if(id&&isPendingDelete(tab,id))return;         // this device deleted it — it must not come back
      out.push(rec);plan.added++;
    });
    /* Rows the Sheet still holds in an older column order (money under Date, the saved-at
       date under Mode) are written again in the Sheet's own current order by the same push
       — one row at a time, nothing cleared. A row changed here keeps the local values. */
    (SHEET_SHIFTED[tab]||[]).forEach(id=>{
      const at=byId.get(String(id));
      if(!at||!at.row)return;
      if(updates.some(u=>u.row===at.row))return;
      updates.push({row:at.row,rec:at.rec});
    });
    DB[key]=out;
    if(updates.length)plan.updates[tab]=updates;
    if(appends.length)plan.appends[tab]=appends;
  });
  persist();renderAll();updatePushButtons();
  const warn=[];
  if(plan.empty.length)warn.push('The Sheet came back EMPTY on: '+plan.empty.join(', ')
    +' — nothing on this device was deleted; its rows are kept and go back to the Sheet on the next 🔄 Push app data to Sheet.'
    +' (If other phones held rows too, the Sheet itself can be brought back from Google Sheets → File → Version history.)');
  if(plan.wiped.length)warn.push('The Sheet LOST most of this device’s rows on: '+plan.wiped.join(', ')
    +' ('+plan.wipedRows+' row'+(plan.wipedRows===1?'':'s')+' gone at once — that is a wipe, not a deletion). '
    +'Nothing was deleted here: those rows are kept and marked “not sent yet”. Press 🔄 Push app data to Sheet to put them back. '
    +'(If they really were deleted on the other phone, delete them here as well — the ✕ button on the row.)');
  if(plan.dropped)warn.push(plan.dropped+' row'+(plan.dropped===1?'':'s')+' had been deleted on another device and were removed here.');
  sheetSafetyWarning=warn.length?('⚠ '+warn.join(' ')):'';
  sheetSafetyRepair=!!(plan.empty.length||plan.wiped.length);
  return plan;
}
/* Write the plan — one row at a time, in the Sheet's own column order. */
async function writePlan(plan){
  const done={added:0,updated:0,deleted:0};
  const pending=pendingDeletes();
  for(const tab of TABS){
    const ups=plan.updates[tab]||[];
    const aps=plan.appends[tab]||[];
    /* a tab with nothing to add, change or delete is not touched at all */
    if(!ups.length&&!aps.length&&!(pending[tab]||[]).length)continue;
    const cols=await sheetColsForWrite(tab);
    if(ups.length){
      await sheetJSON(GS_BASE+'/values:batchUpdate',{method:'POST',body:{
        valueInputOption:'RAW',
        data:ups.map(u=>{
          touchRec(u.rec);                                        // this row is newer than the Sheet's
          return {range:tab+'!A'+u.row,values:[toSheetRow(tab,u.rec,cols)]};
        })
      }});
      done.updated+=ups.length;
    }
    if(aps.length){
      aps.forEach(r=>touchRec(r));
      await appendRow(tab,aps.map(r=>toSheetRow(tab,r,cols)));
      done.added+=aps.length;
    }
  }
  done.deleted=await deletePendingRows();
  SHEET_ROWS={};                                                 // row numbers moved — re-read next time
  return done;
}
/* Remove the rows this device deleted. The row is found by its own `id` in the Sheet
   immediately before it is removed (column A, or wherever the `id` heading sits), so a
   row that moved in the meantime — another phone adding or removing rows — can never
   make the app delete the wrong row. Rows are removed from the bottom up. */
async function deletePendingRows(){
  const m=pendingDeletes();
  if(!Object.keys(m).length)return 0;
  let done=0;
  for(const tab of TABS){
    const list=m[tab]||[];
    if(!list.length)continue;
    const headers=SHEET_HEADERS[tab]||SHEET_COLS[tab];
    const at=headers.indexOf('id');
    const C=colLetter(at<0?0:at);
    let col=[];
    try{
      const j=await sheetJSON(GS_BASE+'/values/'+encodeURIComponent(tab)+'!'+C+'2:'+C+'?valueRenderOption=UNFORMATTED_VALUE');
      col=((j.values||[]).map(r=>String((r&&r[0])??'').trim()));
    }catch(e){
      if(!/parse range/i.test(String(e.message)))throw e;   // tab missing → nothing to delete there
    }
    const rows=[];
    list.forEach(id=>{const i=col.indexOf(String(id));if(i!==-1)rows.push(i+2);});
    if(rows.length){
      const sid=SHEET_IDS[tab];
      if(sid===undefined||sid===null)throw new Error('Could not read the tab number (sheetId) of '+tab+' — press 🔐 Sign in with Google again and retry.');
      rows.sort((a,b)=>b-a);
      await sheetJSON(GS_BASE+':batchUpdate',{method:'POST',body:{requests:rows.map(r=>({deleteDimension:{range:{sheetId:sid,dimension:'ROWS',startIndex:r-1,endIndex:r}}}))}});
      done+=rows.length;
    }
    list.forEach(id=>dropPendingDelete(tab,id));      // gone from the Sheet (or it never reached it)
  }
  return done;
}
/* Read the Sheet and use it here. Rows saved on this device that were never sent are
   kept (they are shown as "not sent yet"), and an empty Sheet never wipes this device. */
async function loadFromSheet(){
  if(!getClientId()){flash('shMsg','Add your Google OAuth Client ID first (see the box above).',false);showSetupAlert(clientProblem(checkClientId(getClientId())));return;}
  const lastSheet=String(storeItem(SYNCED_SHEET_KEY)||'');
  const otherSheet=lastSheet&&lastSheet!==String(getSheetId()||'');
  if(!confirm('Read the Google Sheet and use it here?\n\nEvery row in the Sheet is taken as it is. Rows you added on this device that were never sent are kept.'
    +(otherSheet?'\n\n⚠ This device was synced with a DIFFERENT Sheet until now — what is saved here will be replaced by the new Sheet\'s data. Press ⬇ Download backup (JSON) in All Records first if you are not sure.':'')))return;
  flash('shMsg','Loading from Sheet…');
  try{
    await getAccessToken(true);
    await waitForSyncSafety();
    await ensureTabs();
    const data=await fetchSheetData();
    mergeSheetData(data);
    rememberSheet();
    setDeviceCleared(false);            // a deliberate load ends the "cleared" state — pulling resumes
    closeSetupAlert();
    const note=sheetSafetyWarning||sheetLayoutWarning;
    flash('shMsg',note||'✅ Data loaded from Google Sheet.',!note);
    toast(sheetSafetyWarning?'⚠ Check the Sheet — details above':(sheetLayoutWarning?'⚠ Check the Sheet columns — details above':'✅ Data loaded from Google Sheet.'));
  }catch(e){
    const explained=reportProblem(e,true);
    flash('shMsg',explained?'❌ Could not load — the fix is shown above.':'❌ Could not load from the Sheet: '+((e&&e.message)||e),false);
    toast('❌ Could not load from Google Sheet.');
  }
  updateSheetStatus();
}
/* The device remembers which Sheet it last synced with. If the app is pointed at a
   DIFFERENT spreadsheet (config.js changed, or a new address typed in the box), the
   entries already on this device are kept and marked "not yet sent" instead of
   silently disappearing when the new Sheet is loaded. */
const SYNCED_SHEET_KEY='hisabSyncedSheetId';
function noteSheetSwitch(){
  const cur=String(getSheetId()||''),prev=String(storeItem(SYNCED_SHEET_KEY)||'');
  if(!cur||!prev||prev===cur)return false;
  ['employees','dutyLeave','payments','receipts','expenses'].forEach(k=>(DB[k]||[]).forEach(r=>{r.synced=false;}));
  persist();
  return true;
}
function rememberSheet(){const cur=String(getSheetId()||'');if(cur)setStoreItem(SYNCED_SHEET_KEY,cur);}
/* On every app start, silently pull the latest data from the Google Sheet
   so the interface always shows what is in the Sheet — on any device.
   Local entries that were never synced are kept and merged in. Nothing is written. */
async function autoLoadFromSheet(){
  if(isDeviceCleared())return;             // the user cleared this device on purpose — do not pull the books back
  if(!getClientId()||!AUTH.token)return;   // never signed in on this device → stay local
  try{
    await waitForSyncSafety();
    await ensureTabs();
    const data=await fetchSheetData();
    if(isDeviceCleared())return;            // cleared while the Sheet was being read → keep it cleared
    const switched=noteSheetSwitch();
    mergeSheetData(data);
    rememberSheet();
    const notice=sheetSafetyWarning||sheetLayoutWarning;
    if(switched)toast('⚠ Different Google Sheet — entries saved on this device were kept, not sent yet');
    else if(notice){if(!layoutNotified){layoutNotified=true;toast(notice);}}
    else toast('✅ Data refreshed from Google Sheet');
    closeSetupAlert();
  }catch(e){
    const explained=reportProblem(e);
    toast(explained?'⚠ Sheet not reachable — the fix is on the Google Sheet tab. Data from this device is shown':'⚠ Could not reach Google Sheet — showing data saved on this device');
  }
  updateSheetStatus();
}
async function googleSignIn(){
  /* whatever is typed in the box is used straight away — and a Client ID that
     cannot be right is reported here instead of by Google's error page */
  if(!applyClientIdFromBox(true).ok){flash('shMsg','❌ That Client ID is not in the right shape — see the fix above.',false);updateSheetStatus();return;}
  if(!getClientId()){flash('shMsg','Add your Google OAuth Client ID first (see the box above).',false);showSetupAlert(clientProblem(checkClientId(getClientId())));return;}
  /* the Sheet box is applied straight away too — a Sheet ID that cannot be right is
     reported here, because Google would only answer 404 after a full sign-in */
  if(!applySheetIdFromBox(true).ok){flash('shMsg','❌ That Sheet address is not right — see the fix above.',false);updateSheetStatus();return;}
  if(!getSheetId()){flash('shMsg','Add the Google Sheet to write into first (see the box above) — Hisab cannot create a Sheet itself.',false);showSetupAlert(sheetProblem(checkSheetRef('')));return;}
  if(window._gsiFailed){reportProblem(authErr('gsi_not_loaded','Google sign-in script could not be loaded.'),true);flash('shMsg','❌ Could not load Google sign-in (check internet / blockers).',false);return;}
  if(!gsiReady()){flash('shMsg','Google sign-in is still loading — wait a second and try again.',false);return;}
  try{
    flash('shMsg','Waiting for Google…');
    await signInFinish();
  }catch(e){
    /* the optional "show which account is signed in" permission was refused → sign in
       again with just the Sheets permission, so the app keeps working either way */
    if(isScopeError(e)&&extraScopeOk){
      extraScopeOk=false;tokenClient=null;tokenClientId='';
      try{await signInFinish();updateSheetStatus();return;}catch(e2){e=e2;}
    }
    if(await retryWithConfigId(e)){updateSheetStatus();return;}   // a bad ID saved on this device, cleared + retried
    const explained=reportProblem(e,true);
    flash('shMsg',explained?'❌ Sign-in failed — the fix is shown above.':'❌ Sign-in failed: '+((e&&e.message)||e),false);
  }
  updateSheetStatus();
}
/* Which Google account is signed in. Shown on the Google Sheet tab, and the app says so
   when a DIFFERENT account signs in on a device that already holds books: the copy saved
   in a browser is shared by everyone who uses that browser, it is not split per account. */
async function rememberAccount(){
  try{
    const res=await fetch('https://www.googleapis.com/oauth2/v3/userinfo',{headers:{Authorization:'Bearer '+AUTH.token}});
    if(!res||!res.ok)return '';
    const j=await res.json();
    const em=String((j&&j.email)||'').trim();
    if(!em)return '';
    const prev=String(storeItem(ACC_KEY)||'');
    setStoreItem(ACC_KEY,em);
    if(prev&&prev.toLowerCase()!==em.toLowerCase()&&totalRecords())
      toast('⚠ Signed in as '+em+' — this browser held the books of '+prev+' before. One browser has ONE copy of the books, shared by whoever signs in.');
    return em;
  }catch(e){return '';}
}
async function signInFinish(){
  await getAccessToken(true);
  await rememberAccount();
  updateSheetStatus();
  const tabsErr=await ensureTabs().then(()=>null).catch(e=>e);   // create missing tabs + header rows
  if(tabsErr){
    reportProblem(tabsErr,true);
    flash('shMsg','⚠ Signed in — but the Sheet itself is not reachable: '+((tabsErr&&tabsErr.message)||tabsErr)+'. Hisab creates the 5 tabs inside an existing Sheet; it cannot create the Sheet file.',false);
    toast('⚠ Signed in — check the fix shown on the Google Sheet tab');
  }else{
    closeSetupAlert();
    flash('shMsg','✅ Signed in — every submit now goes straight to your Google Sheet.');
    toast('✅ Signed in to Google');
  }
  autoLoadFromSheet();
}
/* Google rejected the Client ID saved on this device while config.js carries a
   different one → clear the device value and sign in with the file's ID, so an
   old value typed before config.js was fixed cannot keep blocking the phone. */
async function retryWithConfigId(e){
  if(String((e&&e.code)||'')!=='invalid_client')return false;
  const bad=getClientId();
  if(idSource().from!=='device'||!regClientId(GOOGLE_CLIENT_ID))return false;
  setStoreItem(CID_KEY,'');tokenClient=null;renderClientIdBox();updateSheetStatus();
  toast('↩ That ID was refused — trying the one in config.js');
  try{
    await signInFinish();
    flash('shMsg','✅ Signed in with the Client ID from config.js. The value saved on this device ('+shortId(bad)+') was the one Google rejected, so it has been cleared here.',true);
  }catch(e2){
    reportProblem(e2,true);
    flash('shMsg','❌ Neither Client ID works — see the fix above.',false);
  }
  return true;
}
function googleSignOut(){
  const tok=AUTH.token;
  clearAuth();
  if(gsiReady()&&tok){try{window.google.accounts.oauth2.revoke(tok,()=>{});}catch(e){}}
  closeSetupAlert();
  flash('shMsg','Signed out. Data keeps saving on this device.');
  updateSheetStatus();
}
function updateSheetStatus(){
  const s=document.getElementById('sheetStatus'),t=document.getElementById('sheetStatusTxt');
  const cid=getClientId(),noFile=settingsFileState()==='missing';
  const v=checkClientId(cid);
  const connected=isGoogleConnected();
  const acc=String(storeItem(ACC_KEY)||'');
  t.textContent=connected?('Google Sheet: connected'+(acc?' — signed in as '+acc:'')):(noFile?'Google: config.js did not load — signing in with the ID saved on this device':(!cid?'Google: not configured':(!v.ok?'Google: Client ID needs fixing':(!getSheetId()?'Google: no Sheet to write into — see the box below':(AUTH.token?('Google: sign-in expired — press Sign in'+(acc?' ('+acc+')':'')):('Google: not signed in'+(acc?' — last account: '+acc:'')))))));
  if(s)s.classList.toggle('ok',connected&&v.ok);
  /* what the sync engine is doing with the two copies of the books */
  const safe=document.getElementById('syncSafeLine');
  if(safe){
    const d=pendingDeleteCount(),n=unsentCount();
    safe.innerHTML=(sheetSafetyWarning?'<span style="color:var(--amber);font-weight:600;">'+esc(sheetSafetyWarning)+'</span><br>':'')
      +'🛡 Writes are per row: '+(n?n+' change'+(n===1?'':'s')+' waiting':'nothing waiting')
      +(d?' • '+d+' deleted row'+(d===1?'':'s')+' still to remove from the Sheet':'')
      +'. A push reads the Sheet first and writes only what differs — it can no longer clear your tabs.'
      +(getBackupSheetId()?(autoBackupEnabled()?' Automatic backup is ON.':' Backup is configured; press 💾 Backup app data to second Sheet whenever needed.'):'');
  }
  /* which copy of the app this phone is running — compare it with the other phone */
  const buildLine=document.getElementById('appBuildLine');
  if(buildLine)buildLine.innerHTML='📱 App version <b>'+esc(APP_BUILD)+'</b> on this phone. Both phones should show the <b>same</b> version — a phone showing an older one is still running a cached copy: reload the page (or close the app and open it again) <b>before</b> pressing 🔄 Push app data to Sheet.';
  renderClientIdBox();
  renderSheetIdBox();
  renderBackupSheetIdBox();
  show('btnSignIn',!connected);show('btnSignOut',connected);
  show('btnSyncAll3',true);                 // pushing can sign in first, so it is always available
  show('btnLoad3',connected);               // loading replaces device data → only while signed in
  show('btnSyncAll2',connected);show('btnLoad2',connected);
  updatePushButtons();
  function show(id,on){const el=document.getElementById(id);if(el)el.style.display=on?'':'none';}
}
/* ---------- 🩺 setup check: one plain report the admin can fix from ---------- */
let diagText='';
async function checkGoogleSetup(){
  const src=idSource(),v=checkClientId(src.id),L=[];
  L.push('HISAB — Google Sheet setup check');
  L.push(new Date().toLocaleString());
  L.push('');
  L.push('• App version on this phone: '+APP_BUILD);
  L.push('   The other phone must show the same version. An older one is a cached copy of');
  L.push('   cached app shell — apply any waiting update or reload before writing to the Sheet.');
  L.push('• App address: '+location.origin);
  L.push('   This exact address must be listed in Cloud Console → Credentials →');
  L.push('   your “Web application” client → Authorised JavaScript origins.');
  if(window._gsiFailed)L.push('❌ Google sign-in script: BLOCKED (internet / ad-blocker / network filter)');
  else if(!gsiReady())L.push('⚠ Google sign-in script: still loading — check again in a second');
  else L.push('✅ Google sign-in script: loaded');
  if(window._apiFailed)L.push('❌ Google API script (gapi): BLOCKED (internet / ad-blocker / network filter)');
  else if(!window.gapi)L.push('⚠ Google API script (gapi): still loading — check again in a second');
  else L.push('✅ Google API script (gapi): loaded');
  const cfgOk=settingsFileState()==='loaded'&&(GOOGLE_CLIENT_ID||SPREADSHEET_ID);
  L.push((cfgOk?'✅ ':'❌ ')+'settings file config.js: '+(settingsFileState()==='missing'
      ?'NOT LOADED — this page has no settings of its own, so any Client ID saved on this device was used instead (and that is what Google refuses). Open the app from the address that serves index.html together with config.js.'
      :'loaded — Client ID '+(GOOGLE_CLIENT_ID?'set':'EMPTY in the file')+', spreadsheet ID '+(SPREADSHEET_ID?'set':'EMPTY in the file')));
  L.push((v.ok?'✅ ':'❌ ')+'OAuth Client ID: '+(src.id?shortId(src.id)+'  (source: '+(src.from==='device'?'typed on this device':'config.js')+')':'none on this device')
    +(v.ok?'\n   Shape is correct. If Google still answers 401 invalid_client, this Client ID does not exist in your project any more — create a new “Web application” client.':'\n   '+v.msg));
  L.push((SPREADSHEET_ID?'✅ ':'❌ ')+'Google Sheet: '+(SPREADSHEET_ID?sheetLink(SPREADSHEET_ID)+'  (source: '+(sheetIdSource().from==='device'?'typed on this device':'config.js')+')'
      :'NONE — Hisab has nowhere to write. Make one at sheet.new and paste its address in the “Google Sheet to write into” box.'));
  L.push((getBackupSheetId()?'✅ ':'ℹ️ ')+'Backup Sheet: '+(getBackupSheetId()?backupSheetLink(getBackupSheetId())+'  (source: '+(backupSheetIdSource().from==='device'?'typed on this device':'config.js')+')':'not configured — optional; use the backup box when you need a second copy.'));
  L.push('   Backup mode: upload-only — backup data rows are never imported into the app automatically; only the current device snapshot is uploaded.');
  L.push('   Hisab never creates a Sheet file (the Sheets API cannot) — it creates the 5 tabs inside each configured Sheet.');
  L.push((isGoogleConnected()?'✅ ':'⚠ ')+'Sign-in: '+(isGoogleConnected()?'connected on this device, access lasts till '+new Date(AUTH.expiresAt).toLocaleTimeString()
        :(AUTH.token?'an old sign-in is stored but expired — press “Sign in with Google”':'not signed in on this device')));
  L.push('   Google account: '+(String(storeItem(ACC_KEY)||'')||'(not recorded yet — sign in once while online to record it)'));
  L.push('   ⚠ One browser holds ONE copy of the books: whoever signs in on this device sees and');
  L.push('     edits the same saved data. It is not split per Google account — use one device each.');
  L.push('• Safe sync (this version): every write touches a single row — a new entry is');
  L.push('   appended, an edit rewrites its own row, a delete removes its own row. Tabs are');
  L.push('   never cleared, so pushing from a phone that holds fewer rows cannot empty the Sheet.');
  L.push('   Waiting here: '+unsentCount()+' row(s) not sent yet, '+pendingDeleteCount()+' deletion(s) to apply');
  if(isGoogleConnected()){
    L.push('');
    L.push('Checking the Sheet with your access…');
    try{
      const meta=await sheetJSON(GS_BASE+'?fields=properties.title,sheets.properties.title');
      const have=new Set((meta.sheets||[]).map(x=>x.properties&&x.properties.title));
      const missing=TABS.filter(t=>!have.has(t));
      L.push('✅ Sheet reachable: “'+((meta.properties&&meta.properties.title)||'untitled')+'”');
      L.push(missing.length?'⚠ Tabs not there yet (created automatically on first sign-in / write): '+missing.join(', '):'✅ All 5 tabs present: '+TABS.join(', '));
    }catch(e){L.push('❌ Sheet check failed: '+((e&&e.message)||e));}
  }
  if(lastGsError){
    const adv=googleAdvice(lastGsError.msg);
    L.push('');
    L.push('❌ Last Google error: '+lastGsError.msg+'   ('+lastGsError.at+')');
    if(adv){
      L.push('   FIX — '+adv.title);
      adv.steps.forEach((st,i)=>L.push('   '+(i+1)+'. '+st.replace(/<\s*b\s*>|<\s*\/\s*b\s*>|<\s*i\s*>|<\s*\/\s*i\s*>|<[^>]+>/g,'')
        .replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'")));
    }
  }
  diagText=L.join('\n');
  const rep=document.getElementById('diagRep'),card=document.getElementById('diagCard');
  if(rep)rep.textContent=diagText;
  if(card){card.style.display='';try{card.scrollIntoView({behavior:'smooth',block:'nearest'});}catch(e){}}
  toast('🩺 Setup check ready');
}
