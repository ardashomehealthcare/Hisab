/* ================= RENDER ================= */
function val(id){return document.getElementById(id).value.trim();}
function clear(...ids){ids.forEach(i=>document.getElementById(i).value='');}
function employeeOptionLabel(e,duplicateCount,forEndDuty){
  const name=esc(e.name||'—'),client=String(e.client||'').trim();
  if(forEndDuty)return name+(client?' — '+esc(client):'')+(duplicateCount>1?' ['+esc(String(e.id||'').slice(-4))+']':'');
  return name+(duplicateCount>1?' — '+(client?esc(client):'no client')+' ['+esc(String(e.id||'').slice(-4))+']':'');
}
function fillEmpSelects(){
  const actives=activeEmployees(),activeByName=[],activeKeys=new Set();
  const counts={};DB.employees.forEach(e=>{const k=keyOf(e.name);if(k)counts[k]=(counts[k]||0)+1;});
  actives.forEach(e=>{
    const k=keyOf(e.name);if(!k||activeKeys.has(k))return;
    activeKeys.add(k);activeByName.push(findEmpByName(e.name)||e);
  });
  document.querySelectorAll('.empSelect').forEach(sel=>{
    const cur=sel.value,forEndDuty=sel.id==='cbEmpSel',listed=forEndDuty?actives:activeByName;
    sel.innerHTML='<option value="">— select employee —</option>'+listed.map(e=>{
      const value=forEndDuty?e.id:e.name;
      return `<option value="${esc(value)}">${employeeOptionLabel(e,counts[keyOf(e.name)]||1,forEndDuty)}</option>`;
    }).join('');
    /* Salary Calculator + All Records filter list EVERYONE that is on the app —
       employees whose duty ended too (their past salary stays calculable), and
       every person who appears in Duty & Leave only (a substitute, or someone
       with just a leave row). The leave form keeps active employees only. */
    if(sel.id==='sEmpSel'||sel.id==='fEmp'){
      const known=activeKeys,endedKeys=new Set(),ended=[];
      DB.employees.forEach(e=>{
        const k=keyOf(e.name);if(!k||known.has(k)||endedKeys.has(k)||!isEmployeeEnded(e))return;
        endedKeys.add(k);ended.push(findEmpByName(e.name)||e);
      });
      if(ended.length)sel.insertAdjacentHTML('beforeend',ended.map(e=>`<option value="${esc(e.name)}">${employeeOptionLabel(e,counts[keyOf(e.name)]||1,false)} — duty ended</option>`).join(''));
      const others=[];
      DB.dutyLeave.forEach(r=>{
        const n=String(r.empName||'').trim(),k=keyOf(n);
        if(!k||known.has(k)||endedKeys.has(k))return;
        if(r.type!=='substitute'&&r.type!=='leave'&&r.type!=='duty')return;
        if(!others.includes(n))others.push(n);
      });
      if(others.length)sel.insertAdjacentHTML('beforeend',others.map(n=>`<option value="${esc(n)}">${esc(n)} — not in Employees</option>`).join(''));
    }
    sel.value=[...sel.options].some(o=>o.value===cur)?cur:'';
  });
  // Build the ACTIVE client list from every source (employees, receipts, duty/leave),
  // excluding any client whose duty has ended. The Money Entry client field is an
  // editable text input with a datalist; the client billing calculator uses a real
  // <select>, both populated from this list.
  const clientNames=new Set();
  DB.employees.forEach(e=>{if(e.client&&e.client.trim()&&!isClientEnded(e.client))clientNames.add(e.client.trim());});
  DB.receipts.forEach(r=>{if(r.client&&r.client.trim()&&!isClientEnded(r.client))clientNames.add(r.client.trim());});
  DB.dutyLeave.forEach(r=>{if(r.client&&r.client.trim()&&r.type!=='endClientDuty'&&!isClientEnded(r.client))clientNames.add(r.client.trim());});
  const clientOptions=[...clientNames].sort((a,b)=>a.localeCompare(b));
  document.querySelectorAll('.clientSelect').forEach(sel=>{
    if(sel.tagName!=='SELECT')return;
    const cur=sel.value;
    sel.innerHTML='<option value="">— select client —</option>'+clientOptions.map(n=>`<option value="${esc(n)}">${esc(n)}</option>`).join('');
    sel.value=clientOptions.includes(cur)?cur:'';
  });

  // Keep the editable client inputs' suggestion list in sync as well.
  document.getElementById('clientList').innerHTML=clientOptions.map(n=>`<option value="${esc(n)}">`).join('');
  // keep the leave form in sync (join-duty box vs new-leave fields)
  if(document.getElementById('lEmpSel'))onLeaveEmpChange();
}
function delRec(list,id){
  if(!confirm('Delete this entry?'))return;
  removeRecords(list,id);            // this device now; its own Sheet row goes on the next sync
  if(list==='payments')delPayImg(id);
  renderAll();
  if(isGoogleConnected()){toast('Deleted — removing that row from the Google Sheet…');syncAll();}
  else toast('Deleted — press 🔄 Push app data to Sheet to remove that row from the Sheet too.');
}
function renderEmployees(){
  const tb=document.querySelector('#empTable tbody');tb.innerHTML='';
  const showEnded=document.getElementById('showEnded').checked;
  const rows=DB.employees.filter(e=>showEnded||!isEmployeeEnded(e));
  rows.forEach(e=>{
    const ended=isEmployeeEnded(e);
    tb.insertAdjacentHTML('beforeend',`<tr${ended?' style="opacity:.55;"':''}><td><b>${esc(e.name)||'—'}</b>${ended?' <span class="badge amber">ENDED</span>':''}</td><td>${esc(e.phone)||''}</td>
      <td>${e.wageAmount?fmt(e.wageAmount):''} ${e.wageType==='monthly'?'/ month':e.wageType==='daily'?'/ day':''}</td>
      <td>${e.dutyHours?esc(e.dutyHours)+' hr'+(e.dutyTime?' from '+esc(e.dutyTime):(e.dutyShift==='day'?' • ☀️ day':e.dutyShift==='night'?' • 🌙 night':'')):''}</td><td>${esc(e.joinDate)||''}</td><td>${esc(e.client||e.note)||''}${e.clientDeal?' <span style="color:var(--muted);">₹'+esc(String(e.clientDeal))+'</span>':''}${e.clientPhone?'<br><span style="color:var(--muted);font-size:.76rem;">📞 '+esc(e.clientPhone)+'</span>':''}</td>
      <td style="white-space:nowrap;"><button class="del" style="color:var(--brand-dark);" onclick="editEmployee('${e.id}')" title="Edit this employee">✎</button> ${ended?`<button class="del" style="color:var(--green);" onclick="reactivateEmployee('${e.id}')" title="Re-activate">↩</button> `:''}<button class="del" onclick="delRec('employees','${e.id}')">✕</button></td></tr>`);
  });
  if(!rows.length)tb.innerHTML='<tr><td colspan="7" style="color:var(--muted);">No employees yet — add one above.</td></tr>';
}
function dutyRow(r,list,withActions){
  const open=isOnLeaveRec(r),subOpen=(r.type==='substitute'&&!r.to);
  const rawDays=(open||subOpen)?liveLeaveDays(r):(r.days||'');
  const days=(Number(rawDays)>0&&Math.abs(Number(rawDays)-Math.round(Number(rawDays)))>0.01)
    ?daysHrsTxt(rawDays,(r.fromTime?hoursBetween(r.from,r.fromTime,r.to||todayStr(),r.toTime||r.fromTime):Number(rawDays)*24))
    :rawDays;
  const toTxt=open?'<span style="color:var(--red);font-weight:700;">on leave…</span>'
    :(subOpen?'<i style="color:var(--muted);">till join</i>':esc(r.to)||'');
  /* substitute info lives in the TYPE column: badge + "for <employee>" */
  const noteTxt=(r.reason||r.notes)
    ?`<div style="font-size:.72rem;color:var(--muted);margin-top:3px;">${esc(r.reason||'')}${r.reason&&r.notes?' — ':''}${esc(r.notes||'')}</div>`:'';
  const typeTxt=dutyTypeBadge(r)+(r.forEmp?`<div style="font-size:.7rem;color:#7c3aed;margin-top:3px;font-weight:600;">for ${esc(r.forEmp)}</div>`:'')+noteTxt;
  const joinBtn=(withActions&&open)?`<button class="miniBtn green" onclick="openJoinDuty('${r.id}')" title="Close this leave — employee is back">🤝 Join duty</button> `:'';
  return `<tr><td>${esc(r.empName)||'—'}</td><td>${typeTxt}</td>
    <td>${esc(r.from)||''}${r.fromTime?' '+esc(r.fromTime):''}</td><td>${toTxt}${(!open&&r.toTime)?' '+esc(r.toTime):''}</td><td>${days}</td><td>${esc(r.client||r.note)||''}</td>
    <td style="white-space:nowrap;">${joinBtn}<button class="del" onclick="delRec('${list}','${r.id}')">✕</button></td></tr>`;
}
function renderDuty(){
  const tb=document.querySelector('#dutyTable tbody');
  tb.innerHTML=DB.dutyLeave.slice().reverse().map(r=>dutyRow(r,'dutyLeave',true)).join('')||'<tr><td colspan="7" style="color:var(--muted);">No entries yet.</td></tr>';
}
/* Live "On leave now" panel — join duty / add substitute from here */
function renderOnLeave(){
  const card=document.getElementById('onLeaveCard'),listEl=document.getElementById('onLeaveList');
  const open=DB.dutyLeave.filter(isOnLeaveRec);
  card.style.display=open.length?'':'none';
  listEl.innerHTML=open.map(r=>{
    const subs=DB.dutyLeave.filter(s=>s.type==='substitute'&&s.forEmp===r.empName);
    const days=liveLeaveDays(r);
    /* running salary for each substitute — counted like the covered duty and
       updated live until Join duty closes it (final total from the saved wage) */
    const subHtml=subs.map(s=>{
      const es=s.to?s:effSubRec(s,todayStr());
      const c=substitutePay(es);
      const payTxt=c.pay!=null?' • salary '+(s.to?'':'≈ ')+'<b>'+fmt(c.pay)+'</b>'+(s.to?'':' so far'):'';
      return `<div class="subLine">🤝 <b>${esc(s.empName)}</b> in place of ${esc(r.empName)}${s.client?' at '+esc(s.client):''} — ${esc(s.from)}${s.fromTime?' '+esc(s.fromTime):''} → ${s.to?esc(s.to)+(s.toTime?' '+esc(s.toTime):''):'<i>till join duty</i>'}${s.days?' = <b>'+s.days+'</b> day'+(Number(s.days)===1?'':'s'):''}${payTxt} <button class="del" onclick="delRec('dutyLeave','${s.id}')" title="Remove substitute">✕</button></div>`;
    }).join('');
    return `<div class="onLeaveItem">
      <div class="onLeaveHead"><b>${esc(r.empName)}</b> <span class="badge red">ON LEAVE</span>${r.client?` <span class="badge blue">📍 ${esc(r.client)}</span>`:''}</div>
      <div class="onLeaveMeta">On leave since <b>${esc(r.from)}</b>${r.fromTime?' at <b>'+esc(r.fromTime)+'</b>':''} &nbsp;•&nbsp; <b>${days}</b> day${days===1?'':'s'} so far — counted automatically</div>
      ${subHtml}
      <div class="onLeaveBtns">
        <button class="btn green" onclick="openJoinDuty('${r.id}')">🤝 Join duty</button>
        <button class="btn primary" onclick="toggleCardSub('cs${r.id}')">➕ Add substitute</button>
      </div>
      <div id="cs${r.id}" style="display:none;margin-top:8px;border-top:1px dashed #dfe7f3;padding-top:8px;">
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;">
          <div class="field" style="flex:1;min-width:180px;margin:0;"><label>Substitute (type name)</label>
            <input id="cs${r.id}Name" placeholder="Type any name" oninput="updCardSub('cs${r.id}','${r.id}')" autocomplete="off"></div>
          <div class="field" id="cs${r.id}WageField" style="display:none;margin:0;max-width:130px;"><label>₹ / day</label>
            <input id="cs${r.id}Wage" type="number" inputmode="numeric" placeholder="600" oninput="updCardSub('cs${r.id}','${r.id}')"></div>
          <button class="btn primary" onclick="addCardSub('cs${r.id}','${r.id}')">➕ Add</button>
        </div>
        <div class="hint" id="cs${r.id}Prev" style="margin:6px 0 0;"></div>
      </div>
    </div>`;
  }).join('');
}
function renderRecords(){
  const fe=val('fEmp'),fm=val('fMonth');
  const okEmp=r=>!fe||r.empName===fe;
  const okM=r=>!fm||monthOf(r.date)===fm;
  const okMDuty=r=>!fm||monthOf(r.from)===fm||monthOf(r.to)===fm;
  document.querySelector('#recReceipts tbody').innerHTML=DB.receipts.filter(r=>okM(r)&&(!fe||r.empName===fe)).slice().reverse().map(r=>
    `<tr><td>${esc(r.date)}</td><td>${esc(r.client)}</td><td>${esc(r.invoiceNo)||''}</td><td>${esc(r.empName)}</td><td>${esc(r.mode)}</td><td class="right money pos">${r.amount?fmt(r.amount):''}</td><td style="white-space:nowrap;"><button class="del" style="color:var(--brand-dark);" onclick="openInvoiceFromRecord('${r.id}')" title="Print invoice">🧾</button> <button class="del" onclick="delRec('receipts','${r.id}')">✕</button></td></tr>`).join('')||'<tr><td colspan="7" style="color:var(--muted);">Nothing here.</td></tr>';
  document.querySelector('#recPayments tbody').innerHTML=DB.payments.filter(r=>okEmp(r)&&okM(r)).slice().reverse().map(r=>
    `<tr><td>${r.periodFrom||r.periodTo?`${esc(r.periodFrom)||'—'} to ${esc(r.periodTo)||'—'}`:esc(r.date)}</td><td>${esc(r.empName)}</td><td>${esc(r.payType)}</td><td>${esc(r.mode)}</td><td>${esc(r.invoiceNo)||''}</td><td class="right money neg">${r.amount?fmt(r.amount):''}</td><td style="white-space:nowrap;"><button class="del" style="color:var(--brand-dark);" onclick="openPayInvoiceFromRecord('${r.id}')" title="Print payment receipt">🧾</button> <button class="del" onclick="delRec('payments','${r.id}')">✕</button></td></tr>`).join('')||'<tr><td colspan="7" style="color:var(--muted);">Nothing here.</td></tr>';
  document.querySelector('#recDuty tbody').innerHTML=DB.dutyLeave.filter(r=>okEmp(r)&&okMDuty(r)).slice().reverse().map(r=>dutyRow(r,'dutyLeave')).join('')||'<tr><td colspan="7" style="color:var(--muted);">Nothing here.</td></tr>';
  document.querySelector('#recExpenses tbody').innerHTML=DB.expenses.filter(okM).slice().reverse().map(r=>
    `<tr><td>${esc(r.date)}</td><td>${esc(r.item)}</td><td class="right money">${r.amount?fmt(r.amount):''}</td><td><button class="del" onclick="delRec('expenses','${r.id}')">✕</button></td></tr>`).join('')||'<tr><td colspan="4" style="color:var(--muted);">Nothing here.</td></tr>';
}
function yearOfRecord(r){
  const raw=String((r&&r.date)||'').trim();
  const m=raw.match(/^(\d{4})(?:[-/T]|$)/);
  if(m)return m[1];
  if(raw&&typeof timestampMillis==='function'){
    const ms=timestampMillis(raw);
    if(ms)return String(new Date(ms).getFullYear());
  }
  const saved=String((r&&r.savedAt)||'').trim();
  const sm=saved.match(/^(\d{4})(?:[-/T]|$)/);
  if(sm)return sm[1];
  if(saved&&typeof timestampMillis==='function'){
    const ms=timestampMillis(saved);
    if(ms)return String(new Date(ms).getFullYear());
  }
  return 'Undated';
}
function allTimeByYear(){
  const map=new Map();
  const bucket=y=>{
    if(!map.has(y))map.set(y,{year:y,inn:0,out:0,exp:0});
    return map.get(y);
  };
  DB.receipts.forEach(r=>{bucket(yearOfRecord(r)).inn+=Number(r.amount||0);});
  DB.payments.forEach(r=>{bucket(yearOfRecord(r)).out+=Number(r.amount||0);});
  DB.expenses.forEach(r=>{bucket(yearOfRecord(r)).exp+=Number(r.amount||0);});
  const years=[...map.values()].map(b=>{
    const paidOut=b.out+b.exp;
    return {...b,paidOut,profit:b.inn-paidOut};
  }).sort((a,b)=>{
    if(a.year==='Undated')return 1;
    if(b.year==='Undated')return -1;
    return b.year.localeCompare(a.year);
  });
  const totals=years.reduce((t,y)=>({
    inn:t.inn+y.inn,
    out:t.out+y.out,
    exp:t.exp+y.exp,
    paidOut:t.paidOut+y.paidOut,
    profit:t.profit+y.profit
  }),{inn:0,out:0,exp:0,paidOut:0,profit:0});
  return {years,totals};
}
function renderAllTimeYearCard(cached){
  const {years:allYears,totals:allTotals}=cached||allTimeByYear();
  const sel=document.getElementById('allTimeYearSel');
  let choice='all';
  if(sel){
    const prev=sel.value||'all';
    const validYears=allYears.map(y=>y.year);
    choice=(prev!=='all'&&validYears.includes(prev))?prev:'all';
    const opts=['<option value="all">All Years</option>']
      .concat(allYears.map(y=>`<option value="${esc(y.year)}">${esc(y.year)}</option>`));
    sel.innerHTML=opts.join('');
    sel.value=choice;
  }
  const picked=choice==='all'
    ?allTotals
    :(allYears.find(y=>y.year===choice)||{year:choice,inn:0,out:0,exp:0,paidOut:0,profit:0});
  const scopeLbl=choice==='all'?'All Time':choice;
  const elInAllLbl=document.getElementById('dInAllLbl');if(elInAllLbl)elInAllLbl.textContent=`Received (${scopeLbl})`;
  const elOutAllLbl=document.getElementById('dOutAllLbl');if(elOutAllLbl)elOutAllLbl.textContent=`Paid Out (${scopeLbl})`;
  const elPrAllLbl=document.getElementById('dPrAllLbl');if(elPrAllLbl)elPrAllLbl.textContent=`Profit / Loss (${scopeLbl} - MIX)`;
  const elInAll=document.getElementById('dInAll');if(elInAll)elInAll.textContent=fmt(picked.inn);
  const elOutAll=document.getElementById('dOutAll');if(elOutAll)elOutAll.textContent=fmt(picked.paidOut);
  const elPrAll=document.getElementById('dPrAll');if(elPrAll){elPrAll.textContent=fmt(picked.profit);elPrAll.className='val '+(picked.profit>=0?'pos':'neg');}
}
function renderDash(){
  const ym=todayStr().slice(0,7);
  const {inn,out,exp,profit}=plForMonth(ym);
  document.getElementById('dEmp').textContent=activeEmployees().length;
  document.getElementById('dOnLeave').textContent=DB.dutyLeave.filter(isOnLeaveRec).length;
  document.getElementById('dIn').textContent=fmt(inn);
  document.getElementById('dOut').textContent=fmt(out+exp);
  const pr=document.getElementById('dPr');pr.textContent=fmt(profit);pr.className='val '+(profit>=0?'pos':'neg');
  const sh=document.getElementById('dSh');if(sh){sh.textContent=fmt(profit/2);sh.className='val '+(profit>=0?'pos':'neg');}
  // All Time Total — calendar year-wise dropdown MIX (both partners together, not 50-50 separated) — App only, no Sheet change
  renderAllTimeYearCard();
  const rows=[];
  DB.receipts.forEach(r=>rows.push({d:r.date||r.savedAt,type:'<span class="badge green">IN</span>',det:'Client: '+esc(r.client||'—')+(r.empName?' ('+esc(r.empName)+')':''),amt:r.amount,cls:'pos'}));
  DB.payments.forEach(r=>rows.push({d:r.date||r.savedAt,type:'<span class="badge red">OUT</span>',det:'Paid '+esc(r.empName||'—')+(r.payType?' • '+esc(r.payType):''),amt:r.amount,cls:'neg'}));
  DB.expenses.forEach(r=>rows.push({d:r.date||r.savedAt,type:'<span class="badge amber">EXP</span>',det:esc(r.item||'—'),amt:r.amount,cls:'neg'}));
  DB.dutyLeave.forEach(r=>rows.push({d:r.to||r.from||r.savedAt,type:dutyTypeBadge(r),
    det:esc(r.empName||r.client||'—')
      +(r.forEmp?' (substitute for '+esc(r.forEmp)+')':(r.client&&r.empName?' @ '+esc(r.client):''))
      +(r.type==='endClientDuty'||r.type==='endEmployeeDuty'?' (ended '+esc(r.to||'')+')'
        :isOnLeaveRec(r)?' ('+esc(r.from||'')+' → still on leave)'
        :(r.type==='substitute'&&!r.to)?' ('+esc(r.from||'')+' → till join)'
        :' ('+esc(r.from||'')+' → '+esc(r.to||'')+')'),
    amt:'',cls:''}));
  rows.sort((a,b)=>String(b.d).localeCompare(String(a.d)));
  document.querySelector('#dashTable tbody').innerHTML=rows.slice(0,12).map(r=>
    `<tr><td>${esc(String(r.d).slice(0,10))}</td><td>${r.type}</td><td>${r.det}</td><td class="right money ${r.cls}">${r.amt?fmt(r.amt):''}</td></tr>`).join('')||'<tr><td colspan="4" style="color:var(--muted);">No entries yet — start with the Employees tab.</td></tr>';
}
function renderAll(){fillEmpSelects();renderEmployees();renderOnLeave();renderDuty();renderRecords();renderPLTable();renderDash();updatePushButtons();renderClearNotice();renderSafetyNotice();updateRemindBadge();}

/* ================= DATA THAT SHIPS WITH THE APP ================= */
/* Hisab carries a plain records file — data/hisab-data.json — with the employees,
   duty/leave, payments, receipts and expenses. It is only the rows; the app is not
   connected to any other spreadsheet (config.js names the Sheet it writes into). */
const DATA_FILE='data/hisab-data.json';
const DB_TABS=[['employees','employees'],['dutyLeave','dutyLeave'],['payments','payments'],['receipts','receipts'],['expenses','expenses']];
const DB_LABEL={employees:'Employees',dutyLeave:'Duty / Leave',payments:'Payments',receipts:'Client receipts',expenses:'Expenses'};
function sameDay(a,b){return String(a||'')===String(b||'');}
const keyOf=v=>String(v==null?'':v).trim().toLowerCase();
/* Backups with IDs represent distinct employee records even when their name or
   client is repeated. Older employee rows without IDs still fall back to name. */
function naturalKey(tab,r){
  if(tab==='employees'){
    const name=keyOf(r.name);if(!name)return '';
    return r.id?('emp-id:'+String(r.id)):('emp:'+name);
  }
  if(tab==='dutyLeave')return keyOf(r.empName)&&('dl:'+keyOf(r.empName)+'|'+keyOf(r.type)+'|'+String(r.from||'')+'|'+String(r.to||''));
  if(tab==='payments')return keyOf(r.empName)&&('pay:'+keyOf(r.empName)+'|'+String(r.date||'')+'|'+String(r.amount||''));
  if(tab==='receipts')return keyOf(r.client)&&('rec:'+keyOf(r.client)+'|'+String(r.date||'')+'|'+String(r.amount||''));
  if(tab==='expenses')return keyOf(r.item)&&('exp:'+keyOf(r.item)+'|'+String(r.date||'')+'|'+String(r.amount||''));
  return '';
}
/* What the device has right now — ids and natural keys — taken once before a merge,
   so two identical rows inside the data file are both kept (they are two rows in
   the Sheet too) while anything already on the device is skipped. A row deleted on
   this device that is still waiting to leave the Sheet counts as there: it must not
   come back. */
function dbSnapshot(){
  const snap={},gone=pendingDeletes();
  DB_TABS.forEach(([k])=>{
    const ids=new Set((gone[DB_TO_TAB[k]]||[]).map(String)),keys=new Set(),names=new Set();
    (DB[k]||[]).forEach(r=>{
      if(r&&r.id)ids.add(String(r.id));
      if(k==='employees'&&keyOf(r&&r.name))names.add(keyOf(r.name));
      const nk=r?naturalKey(k,r):'';
      if(nk)keys.add(nk);
    });
    snap[k]={ids,keys,names};
  });
  return snap;
}
function alreadyIn(snap,tab,r){
  const s=snap[tab];if(!s)return false;
  if(r.id&&s.ids.has(String(r.id)))return true;
  if(tab==='employees'&&!r.id)return !!(keyOf(r.name)&&s.names&&s.names.has(keyOf(r.name)));
  const nk=naturalKey(tab,r);
  return !!(nk&&s.keys.has(nk));
}
function includedCounts(data){
  const snap=dbSnapshot(),counts={},fresh={};
  DB_TABS.forEach(([k])=>{
    const rows=(Array.isArray(data[k])?data[k]:[]).filter(r=>r&&typeof r==='object'&&naturalKey(k,r));
    counts[k]=rows.length;                        // rows without a person/client are never shown or added
    fresh[k]=rows.filter(r=>!alreadyIn(snap,k,r)).length;
  });
  return {counts,fresh};
}
function mergeIncludedData(data){
  const snap=dbSnapshot();                    // fixed before the merge: the file's own rows stay
  const added={},total={};
  DB_TABS.forEach(([k])=>{
    if(!Array.isArray(data[k]))return;
    let n=0;
    data[k].forEach(r=>{
      if(!r||typeof r!=='object')return;
      if(!naturalKey(k,r))return;             // no person/client to identify it → not a real record
      if(alreadyIn(snap,k,r))return;
      const rec=Object.assign({},r);
      rec.synced=false;                       // so it reaches the Sheet on the next sync
      if(!rec.id)rec.id=uid();
      DB[k].push(rec);n++;
    });
    added[k]=n;total[k]=(DB[k]||[]).length;
  });
  persist();renderAll();
  return {added,total};
}
/* 📥 Add missing records.
   The app's own records file has been empty since 21 Sept (the books live in the Google
   Sheet), so 📥 asks for a Hisab file on this device instead — a ⬇ backup, or an older copy
   of the records file. The file chooser is opened straight from the tap: a browser refuses
   to open one a moment later. Whether the app's file has records is learnt once at start;
   if it carries records again, those are offered, as before. */
let shippedHasRecords=false;
async function readShippedData(){
  const url=(location.pathname.replace(/[^/]*$/,'')||'')+DATA_FILE+'?_='+Date.now();
  const res=await fetch(url,{cache:'no-store'});
  if(!res||!res.ok)throw new Error('data file not found');
  const txt=await res.text();
  let data;
  try{data=JSON.parse(txt);}catch(e){throw new Error('the data file is not readable');}
  if(!data||!Array.isArray(data.employees))throw new Error('the data file has no records');
  shippedHasRecords=DB_TABS.some(([k])=>Array.isArray(data[k])&&data[k].length>0);
  return data;
}
async function checkShippedData(){try{await readShippedData();}catch(e){shippedHasRecords=false;}}
function loadIncludedData(){
  if(!shippedHasRecords){
    const inp=document.getElementById('addFile');
    if(inp)inp.click();
    return;
  }
  return addShippedData();
}
async function addShippedData(){
  let data;
  try{data=await readShippedData();}
  catch(e){toast('⚠️ Could not read '+DATA_FILE+' — '+(e&&e.message?e.message:'not available on this device')+'.');return false;}
  if(!shippedHasRecords){toast('ℹ️ The app carries no records of its own now — press 📥 Add missing records again to choose a file.');return false;}
  return addMissingRecords(data,'the records that come with Hisab');
}
/* The file picked for 📥. Resolves when the add has finished (or was refused). */
function addRecordsFromFile(inp){
  const f=inp&&inp.files&&inp.files[0];
  if(!f)return Promise.resolve(false);
  return new Promise(resolve=>{
    const rd=new FileReader();
    rd.onload=()=>{
      inp.value='';                                // the same file can be chosen again
      let data=null;
      try{data=JSON.parse(rd.result);}catch(e){data=null;}
      if(!data||!Array.isArray(data.employees)){
        toast('❌ That is not a Hisab records or backup file — nothing was added.');
        resolve(false);return;
      }
      resolve(addMissingRecords(data,'“'+String(f.name||'the file')+'”'));
    };
    rd.onerror=()=>{inp.value='';toast('❌ Could not read that file — nothing was added.');resolve(false);};
    rd.readAsText(f);
  });
}
/* Add only what is missing — and never an old copy over a newer one:
   1) the Google Sheet is read first, so every row it holds is on this device (an old
      copy of a row the Sheet has is then skipped instead of being sent over the Sheet's
      newer one on the next push);
   2) a row already here is skipped — the same id, the same entry under another id
      (legacy employees without IDs by name; other tabs by person/client + date + amount),
      or a row deleted here that is still waiting to leave the Sheet;
   3) the rest is added, marked "not sent yet", for the next 🔄 Push app data to Sheet.
   Nothing is replaced or deleted. If the Sheet cannot be read, nothing is added at all. */
async function addMissingRecords(data,from){
  const sheet=!!(getClientId()&&getSheetId());
  if(sheet){
    if(isDeviceCleared()){
      flash('bkMsg','🧹 Nothing was added: this device was cleared. Press ⬇ Load from Google Sheet first, then 📥 Add missing records again.',false,15000);
      toast('🧹 Nothing added — load the Google Sheet first');
      return false;
    }
    const last=String(storeItem(SYNCED_SHEET_KEY)||'');
    if(last&&last!==String(getSheetId())){
      flash('bkMsg','⚠ Nothing was added: this device was last used with a different Google Sheet. Press ⬇ Load from Google Sheet first, then 📥 Add missing records again.',false,15000);
      toast('⚠ Nothing added — load the Google Sheet first');
      return false;
    }
    flash('bkMsg','Reading your Google Sheet first, so nothing it already has is added twice…',true,15000);
    if(pushPromise){try{await pushPromise;}catch(e){}}   // a push still running finishes first
    try{
      await getAccessToken(false);                   // the sign-in this device already has — no popup
      await ensureTabs();
      mergeSheetData(await fetchSheetData());
      rememberSheet();
    }catch(e){
      reportProblem(e,true);
      flash('bkMsg','❌ Nothing was added: your Google Sheet could not be read (it is read first, so that no record is added twice). Sign in with Google on the Google Sheet tab, then press 📥 Add missing records again.',false,20000);
      toast('❌ Nothing added — the Google Sheet could not be read');
      return false;
    }
  }
  const {counts,fresh}=includedCounts(data);
  const totalNew=DB_TABS.reduce((n,[k])=>n+(fresh[k]||0),0);
  if(!totalNew){
    flash('bkMsg','ℹ️ Nothing to add — every record in '+from+' is already in your books.',true,10000);
    toast('ℹ️ Nothing is missing — every record in '+from+' is already there');
    return true;
  }
  const lines=DB_TABS.filter(([k])=>counts[k]).map(([k])=>DB_LABEL[k]+': '+fresh[k]+' missing (of '+counts[k]+')').join('\n');
  if(!confirm('Add the records that are missing?\n\nFrom '+from+':\n'+lines
    +'\n\nRecords already in your books'+(sheet?' (your Google Sheet was read just now)':'')+' are skipped, and nothing is replaced or deleted.'
    +' The added records go to your Google Sheet on the next 🔄 Push app data to Sheet.')){
    flash('bkMsg','Nothing was added.',true);
    return false;
  }
  const {added}=mergeIncludedData(data);
  const n=DB_TABS.reduce((m,[k])=>m+(added[k]||0),0);
  const sum=DB_TABS.map(([k])=>added[k]?DB_LABEL[k]+' +'+added[k]:'').filter(Boolean).join(' • ');
  flash('bkMsg','✅ Added '+n+' missing record'+(n===1?'':'s')+': '+sum+'. Press 🔄 Push app data to Sheet to put them in your Google Sheet.',true,20000);
  toast('✅ '+n+' missing record'+(n===1?'':'s')+' added — press 🔄 Push app data to Sheet');
  return true;
}
/* On a device that has nothing at all, the included records load by themselves —
   so a new phone starts with the full history instead of an empty app. */
async function autoLoadIncludedDataOnce(){
  if(isDeviceCleared())return;             // a cleared device stays empty
  const empty=DB_TABS.every(([k])=>!(DB[k]||[]).length);
  if(!empty)return;
  if(storeItem('hisabIncludedDataAuto')==='done')return;
  setStoreItem('hisabIncludedDataAuto','done');
  try{
    const res=await fetch((location.pathname.replace(/[^/]*$/,'')||'')+DATA_FILE,{cache:'no-store'});
    if(!res||!res.ok)return;
    const data=await res.json();
    if(!data||!Array.isArray(data.employees))return;
    const total=DB_TABS.reduce((n,[k])=>n+((data[k]||[]).length),0);
    if(!total)return;
    if(isDeviceCleared())return;
    mergeIncludedData(data);
    toast('📥 Loaded the '+total+' records that come with Hisab — press 🔄 Push app data to Sheet to put them in your Google Sheet');
  }catch(e){}
}
/* Records that exist on this device but have not reached the Sheet yet — shown on
   the push buttons so it is obvious how much is waiting. */
function unsentCount(){
  return ['employees','dutyLeave','payments','receipts','expenses']
    .reduce((n,k)=>n+(DB[k]||[]).filter(r=>r&&!r.synced).length,0);
}
function updatePushButtons(){
  const n=unsentCount(),d=pendingDeleteCount();
  const bits=[];
  if(n)bits.push(n+' not sent yet');
  if(d)bits.push(d+' deletion'+(d===1?'':'s')+' to apply');
  const label='🔄 Push app data to Sheet'+(bits.length?' ('+bits.join(', ')+')':'');
  ['btnSyncAll2','btnSyncAll3'].forEach(id=>{const b=document.getElementById(id);if(b)b.textContent=label;});
}
function exportBackup(){
  const a=document.createElement('a');
  a.href='data:application/json,'+encodeURIComponent(JSON.stringify(DB,null,2));
  a.download='hisab-backup-'+todayStr()+'.json';a.click();
}

/* The amber notice on All Records and the Google Sheet tab when a pull found the Sheet
   emptied or wiped. It is text only: the warning itself says what to press
   (🔄 Push app data to Sheet puts the kept rows back). */
function renderSafetyNotice(){
  const html=sheetSafetyWarning
    ?'<span style="white-space:pre-wrap;">'+esc(sheetSafetyWarning)+'</span>'
    :'';
  ['safetyNotice2','safetyNotice3'].forEach(id=>{
    const el=document.getElementById(id);
    if(!el)return;
    el.innerHTML=html;el.className='clearNotice';el.style.display=html?'':'none';
  });
}

/* ================= CLEARING THE APP DATA =================
   "Clear" has to mean clear, and Hisab keeps the books in TWO places: this device
   (IndexedDB, with localStorage fallback) and the Google Sheet the app writes into. The old button emptied
   the device only, so on the next open the automatic pull brought every row back
   from the Sheet and the data looked like it had never been cleared. Now the
   dialog names both places and lets the user choose, and a wiped device is left
   with a dated note (hisabDeviceCleared) that switches the automatic pull off, so
   the books cannot come back by themselves. Deliberate "give me the books back"
   actions — ⬇ Load data FROM Sheet, and the note's own button — switch it on
   again; an imported backup never does, so nothing overwrites it behind the user's
   back. */
const CLEARED_KEY='hisabDeviceCleared';
const INCLUDED_FLAG='hisabIncludedDataAuto';
const clearedOn=()=>storeItem(CLEARED_KEY);
const isDeviceCleared=()=>!!clearedOn();
function setDeviceCleared(on){
  setStoreItem(CLEARED_KEY,on?new Date().toISOString():'');
  renderClearNotice();
}
function totalRecords(){return DB_TABS.reduce((n,[k])=>n+(DB[k]||[]).length,0);}
function perTabCounts(){return DB_TABS.map(([k])=>DB_LABEL[k]+' '+((DB[k]||[]).length)).join(' • ');}
function clearNoticeHtml(){
  const on=clearedOn();
  if(!on)return '';
  const when=(String(on).slice(0,10)||'').split('-').reverse().join('-');   // dd-mm-yyyy
  return '🧹 <b>App data was cleared on this device</b> on <b>'+esc(when)+'</b> — '
    +'pulling the books back from your Google Sheet is <b>off</b>, so nothing comes back by itself. '
    +'The Sheet itself is untouched and still holds every row.'
    +'<br><button class="miniBtn blue" onclick="loadFromSheet()">⬇ Load data FROM Sheet</button>'
    +'<button class="miniBtn green" onclick="turnSyncBackOn()">↩ Turn the automatic pull back on</button>';
}
function renderClearNotice(){
  const html=clearNoticeHtml();
  ['clearNotice2','clearNotice3'].forEach(id=>{
    const el=document.getElementById(id);
    if(!el)return;
    el.innerHTML=html;el.style.display=html?'':'none';
  });
}
function turnSyncBackOn(){
  setDeviceCleared(false);
  toast('↩ Done — the Sheet is read again the next time the app opens.');
  renderAll();
}
/* Everything Hisab keeps on this device, gone: the five tables, the saved receipt
   images, the WhatsApp numbers remembered per person, and the "bundled records
   already loaded" mark so they cannot be pulled in again either. The Google
   account, the Sheet/Client ID settings and the note of which Sheet this device
   belongs to are settings, not books, and stay. */
function clearDeviceOnly(){
  const n=totalRecords();
  DB={employees:[],dutyLeave:[],payments:[],receipts:[],expenses:[]};
  /* Commit the empty books and screenshot clear together in IndexedDB. */
  if(storageManager)storageManager.save(storageSnapshot(),{clear:true});
  try{
    if(!storageManager){localStorage.removeItem(KEY);localStorage.removeItem(PAY_IMG_KEY);}
    Object.keys(localStorage).filter(k=>k.indexOf(WA_NUM_KEY)===0).forEach(k=>localStorage.removeItem(k));
    localStorage.removeItem('hisabSafetyCopy_v1');   // dated copies of the books an earlier build kept (no longer made)
  }catch(e){}
  /* Nothing is left here to delete from the Sheet either: a device-only wipe must not
     leave "this id was deleted" notes behind that would later remove Sheet rows. */
  savePendingDeletes({});
  SHEET_ROWS={};
  setStoreItem(INCLUDED_FLAG,'done');
  setDeviceCleared(true);
  renderAll();updatePushButtons();
  return n;
}
function openClearDialog(){
  const n=totalRecords();
  dlgCtx={kind:'clear'};
  document.getElementById('dlgTitle').innerHTML='🗑 Clear app data';
  document.getElementById('dlgHint').innerHTML='Hisab keeps the books in two places — <b>this device</b> and your <b>Google Sheet</b>. Choose what to empty. Nothing is deleted until you press the red button.';
  document.getElementById('dlgBody').innerHTML=`
    <div class="dlgInfo">On this device right now: <b>${n}</b> record${n===1?'':'s'}
      <div style="font-size:.8rem;color:var(--muted);">${esc(perTabCounts())}</div></div>
    <label style="display:flex;gap:10px;align-items:flex-start;padding:10px 12px;border:1px solid var(--line);border-radius:10px;margin-bottom:8px;cursor:pointer;">
      <input type="radio" name="clearWhat" id="clDev" checked style="margin-top:3px;">
      <span><b>This device only</b>
        <span style="display:block;font-size:.8rem;color:var(--muted);">Every record, saved receipt image and remembered WhatsApp number on this device. Your Google Sheet keeps all its rows — <b>⬇ Load data FROM Sheet</b> brings the books back any time.</span></span>
    </label>
    <label style="display:flex;gap:10px;align-items:flex-start;padding:10px 12px;border:1px solid #f0c2c2;border-radius:10px;background:#fffafa;cursor:pointer;">
      <input type="radio" name="clearWhat" id="clBoth" style="margin-top:3px;">
      <span><b>This device <u>and</u> the Google Sheet</b>
        <span style="display:block;font-size:.8rem;color:var(--muted);">Also deletes every row inside the five tabs of the Sheet (Employees, DutyLeave, EmployeePayments, ClientReceipts, Expenses). The tabs keep only their headings. Recoverable only from Google Sheets → File → Version history.</span></span>
    </label>
    <div class="actions">
      <button class="btn red sm" onclick="doClearAppData()">🗑 Clear app data</button>
      <button class="btn ghost sm" onclick="closeDlg()">✕ Cancel</button>
      <button class="btn ghost sm" onclick="exportBackup()">⬇ Download backup first</button>
    </div>`;
  showDlg();
}
async function doClearAppData(){
  const both=!!(document.getElementById('clBoth')&&document.getElementById('clBoth').checked);
  const n=totalRecords();
  if(!confirm(both
    ?'Delete the '+n+' record'+(n===1?'':'s')+' on this device AND every row inside the five tabs of your Google Sheet?\n\nThe Sheet tabs keep only their headings. Nothing else in the Sheet is touched.'
    :'Delete the '+n+' record'+(n===1?'':'s')+' saved on this device (with the saved receipt images and remembered WhatsApp numbers)?\n\nYour Google Sheet is NOT touched — press ⬇ Load data FROM Sheet whenever you want the books back.'))return;
  if(both&&!confirm('Last check — this also empties the Google Sheet now.\n\nSheet: '+(getSheetId()||'the one in config.js')+'\n\nContinue?'))return;
  closeDlg();
  /* the Sheet is emptied first: if Google refuses, nothing is deleted anywhere */
  if(both){
    if(!getClientId()){flash('clearMsg','❌ Add your Google OAuth Client ID first — see the Google Sheet tab.',false);return;}
    flash('clearMsg','🗑 Emptying the Google Sheet…');
    try{
      await getAccessToken(true);
      await waitForSyncSafety();
      await ensureTabs();
      for(const t of TABS)await sheetJSON(GS_BASE+'/values/'+encodeURIComponent(t)+':clear',{method:'POST',body:{}});
      await sheetJSON(GS_BASE+'/values:batchUpdate',{method:'POST',body:{valueInputOption:'RAW',
        data:TABS.map(t=>({range:t+'!A1',values:[SHEET_COLS[t]]}))}});   // headings back, no rows
      TABS.forEach(t=>{SHEET_HEADERS[t]=SHEET_COLS[t].slice();});
      savePendingDeletes({});SHEET_ROWS={};      // nothing left in the Sheet to delete row by row
      rememberSheet();
    }catch(e){
      const explained=reportProblem(e,true);
      flash('clearMsg',explained?'❌ Google refused the clear — the fix is shown above. Nothing was deleted.':'❌ Could not empty the Sheet: '+((e&&e.message)||e)+' — nothing was deleted.',false);
      toast('⚠ The Sheet could not be emptied — nothing was deleted, here or in the Sheet.');
      updateSheetStatus();
      return;
    }
  }
  clearDeviceOnly();
  try{await waitForStorage();}
  catch(e){flash('clearMsg','⚠ Could not finish clearing this device. Keep this tab open and retry saving.',false,20000);return;}
  const tail=both?' on this device and in the Google Sheet':'(this device only — the Sheet keeps the books until you push)';
  flash('clearMsg','✅ Cleared '+n+' record'+(n===1?'':'s')+tail+'.',true);
  toast('🗑 App data cleared'+(both?' everywhere':' on this device'));
}
