/* ================= CLIENT BILLING CALCULATOR ================= */
let lastClientBill=null;
/* When the client's duty started — the earliest clientDutyStartDate among that
   client's Employees rows (the clientDutyStartDate column). */
function clientDutyStartFor(client){
  const key=String(client||'').trim().toLowerCase();
  if(!key)return '';
  let best='';
  DB.employees.forEach(e=>{
    if(String(e.client||'').trim().toLowerCase()!==key)return;
    [e.clientDutyStartDate,e.joinDate].filter(Boolean).forEach(d=>{if(!best||String(d)<best)best=String(d);});
  });
  return best;
}
/* When a client is chosen in the billing calculator, auto-fill their monthly deal
   amount from the most recent saved receipt (the agreed package rate) and start the
   bill on the day their duty started (clientDutyStartDate). */
function onClientBillClientChange(){
  const client=val('cbClient');
  const dealEl=document.getElementById('cbDeal');
  if(client){
    const last=lastDealForClient(client);
    if(last)dealEl.value=last;
    else if(!dealEl.value)dealEl.value='';
  }
  document.getElementById('cbFrom').value=clientDutyStartFor(client)||todayStr().slice(0,8)+'01';
  if(!val('cbTo'))document.getElementById('cbTo').value=todayStr();
  /* duty times of that client's 24-hour caregiver, and the time the duty ended —
     shown as a starting point; both can be typed over on the form */
  const t=clientDutyTimes(client);
  document.getElementById('cbFromT').value=t.fromTime||'';
  document.getElementById('cbToT').value=t.toTime||'';
}
/* The duty time saved for this client's 24-hour caregiver (start) and the time the
   duty ended on the end row (end) — the two times the hours rule needs. */
function clientDutyTimes(client){
  const key=keyOf(client);
  let fromTime='',toTime='';
  if(!key)return {fromTime,toTime};
  const people=clientDutyPeople(client);
  const p24=people.filter(e=>String(e.dutyHours)==='24'&&String(e.dutyTime||'').trim())
    .sort((a,b)=>String(a.clientDutyStartDate||a.joinDate||'').localeCompare(String(b.clientDutyStartDate||b.joinDate||'')))[0]
    ||people.find(e=>String(e.dutyHours)==='24'&&String(e.dutyTime||'').trim());
  if(p24)fromTime=String(p24.dutyTime).trim();
  const end=clientEndFor(client,people);
  if(end&&end.time)toTime=end.time;
  return {fromTime,toTime};
}
/* ================= 24-HOUR CLIENT DUTY — BILLED ACCORDING TO HOURS =================
   The client's service runs from the day their caregiver's duty started (the
   clientDutyStartDate / joinDate on that client's Employees row) to the day it
   ended (endClientDuty / endEmployeeDuty), at the duty time saved on the row.
   The arithmetic is exactly the employee rule:
        days = hours ÷ 24                (8 AM → next 8 AM = 1 day, 8 AM → 2 PM = 0.25)
        bill = deal ÷ days-in-month × days          (month by month)
   Leave of that caregiver is taken out of the served hours and a substitute who
   covers the same hours puts them back, so a covered leave never cuts the bill.
   With no 24-hour duty time anywhere the old calendar-day rule still applies. */

/* Everyone posted at this client (each row is one posting) */
function clientDutyPeople(client){
  const key=keyOf(client);
  if(!key)return [];
  return DB.employees.filter(e=>e.name&&keyOf(e.client)===key);
}
/* When did the client's service end? Nobody still on duty = the newest end row
   (endClientDuty of this client, or endEmployeeDuty of one of its people). */
function clientEndFor(client,people){
  const key=keyOf(client);
  if(!people||!people.length)return null;
  if(people.some(e=>!isEmployeeEnded(e)))return null;      /* somebody is still on duty */
  let best=null;
  DB.dutyLeave.forEach(r=>{
    if(r.type!=='endClientDuty'&&r.type!=='endEmployeeDuty')return;
    const applies=r.type==='endClientDuty'?keyOf(r.client)===key:people.some(e=>employeeEndApplies(r,e));
    if(!applies)return;
    const d=r.to||r.from;
    if(!d)return;
    if(!best||String(d)>=best.date)best={date:String(d),time:String(r.toTime||r.fromTime||'')};
  });
  return best;
}
/* Duty days of one 24-hour duty window, split by the month each SHIFT STARTS IN.
   A shift belongs to the day it begins on (8 AM → next 8 AM is one day), so a
   full month of duty bills exactly one month of deal — 1 Aug 08:00 → 1 Sep 08:00
   is 31 August days, not 30.67 August days plus 0.33 September days. */
function shiftDaysByMonth(startDate,startTime,endDate,endTime){
  const out={};
  if(!startDate||!endDate)return out;
  const t0=startTime||'00:00',t1=endTime||t0;
  const start=new Date(startDate+'T'+t0),end=new Date(endDate+'T'+t1);
  if(!(start<end))return out;
  for(let d=startDate;d<=endDate;d=addDaysStr(d,1)){
    const s0=new Date(d+'T'+t0),e0=new Date(addDaysStr(d,1)+'T'+t0);
    const a=s0<start?start:s0,b=e0>end?end:e0;
    if(b<=a)continue;
    const ym=monthOf(d);
    out[ym]=(out[ym]||0)+(b-a)/36e5/24;
  }
  Object.keys(out).forEach(k=>{out[k]=round2(out[k]);});
  return out;
}
/* Clock hours of any window (a leave, a substitution), split by the month of each
   calendar day it covers — used to take leave out of a month / add a substitute back. */
function hoursByDayMonth(startDate,startTime,endDate,endTime){
  const out={};
  if(!startDate||!endDate)return out;
  const t0=startTime||'00:00',t1=endTime||t0;
  const start=new Date(startDate+'T'+t0),end=new Date(endDate+'T'+t1);
  if(!(start<end))return out;
  for(let d=startDate;d<=endDate;d=addDaysStr(d,1)){
    const s0=new Date(d+'T'+t0),e0=new Date(addDaysStr(d,1)+'T'+t0);
    const a=s0<start?start:s0,b=e0>end?end:e0;
    if(b<=a)continue;
    const ym=monthOf(d);
    out[ym]=(out[ym]||0)+(b-a)/36e5;
  }
  Object.keys(out).forEach(k=>{out[k]=round2(out[k]);});
  return out;
}
/* The client's 24-hour duty over [from,to] — null when there is no 24-hour duty
   time to count with (the caller then keeps the calendar-day rule). */
function client24For(client,from,to,opts){
  opts=opts||{};
  if(!client||!from||!to||from>to)return null;
  const key=keyOf(client);
  const people=clientDutyPeople(client);
  if(!people.length)return null;
  /* substitute rows of this client: those people are serving a shift, not posting a
     second duty window of their own */
  const subRows=DB.dutyLeave
    .filter(r=>r.type==='substitute'&&overlaps(r,from,to)&&(keyOf(r.client)===key||people.some(e=>keyOf(e.name)===keyOf(r.forEmp))))
    .map(r=>effSubRec(r,to));
  const isSubPerson=e=>subRows.some(r=>keyOf(r.empName)===keyOf(e.name)&&keyOf(r.forEmp)!==keyOf(e.name));
  const staff=people.filter(e=>!isSubPerson(e));
  const pool=staff.length?staff:people;
  /* every start the client has (a replacement caregiver starts a new one) */
  const starts=[];
  pool.forEach(e=>{
    [e.clientDutyStartDate,e.joinDate].filter(Boolean).forEach(d=>{
      starts.push({d:String(d),time:(String(e.dutyHours)==='24'?String(e.dutyTime||''):''),name:e.name});
    });
  });
  if(!starts.length)return null;
  starts.sort((a,b)=>a.d.localeCompare(b.d)||((a.time?0:1)-(b.time?0:1)));
  const isTime=v=>/^\d{1,2}:\d{2}$/.test(String(v||'').trim());   /* a duty TIME, not “day”/“night” */
  const timed=starts.find(s=>isTime(s.time));
  const ownTime=isTime(opts.fromTime)?String(opts.fromTime).trim():'';
  const base=ownTime||(timed?String(timed.time).trim():'');
  if(!base)return null;                                   /* no 24-hr duty time → calendar rule */
  let startDate=starts[0].d;
  let startTime=ownTime||starts[0].time||base;
  const endRec=clientEndFor(client,people);
  let endDate=to,endTime=base;
  if(endRec&&endRec.date&&endRec.date<=to){endDate=endRec.date;endTime=String(opts.toTime||'').trim()||endRec.time||base;}
  else{endTime=String(opts.toTime||'').trim()||base;}
  if(startDate<from)startDate=from;
  if(endDate>to)endDate=to;
  /* served days, month by month (each shift counts in the month it started in) */
  const perMonthDays=shiftDaysByMonth(startDate,startTime,endDate,endTime);
  const dutyHours=round2(hoursBetween(startDate,startTime,endDate,endTime));
  /* the caregiver's own leave comes out of the served hours… */
  const leaveRows=DB.dutyLeave
    .filter(r=>r.type==='leave'&&overlaps(r,from,to)&&pool.some(e=>keyOf(e.name)===keyOf(r.empName)))
    .map(r=>r.to?r:effLeaveRec(r,to));
  /* …and the substitute who covered it puts them back */
  const signRows=[];
  leaveRows.forEach(r=>signRows.push({r,sign:-1}));
  subRows.forEach(r=>signRows.push({r,sign:+1}));
  let leaveHours=0,subHours=0;
  signRows.forEach(({r,sign})=>{
    const s=r.from&&r.from>from?r.from:from;
    const e2=(r.to||to)<to?(r.to||to):to;
    if(!s||!e2||e2<s)return;
    const st=r.fromTime||base,et=r.toTime||r.fromTime||base;
    const m=hoursByDayMonth(s,st,e2,et);
    Object.keys(m).forEach(ym=>{
      if(perMonthDays[ym]===undefined)return;             /* only months the service covers */
      perMonthDays[ym]=round2(Math.max(0,perMonthDays[ym]+sign*round2(m[ym]/24)));
    });
    const h=round2(hoursBetween(s,st,e2,et));
    if(sign<0)leaveHours=round2(leaveHours+h);else subHours=round2(subHours+h);
  });
  const perMonthHours={};
  Object.keys(perMonthDays).sort().forEach(ym=>{perMonthHours[ym]=round2(perMonthDays[ym]*24);});
  const days=round2(Object.keys(perMonthDays).reduce((s,k)=>s+perMonthDays[k],0));
  const hours=round2(days*24);
  const names=[...new Set(pool.map(e=>e.name).filter(Boolean))];
  const rangeTxt=startDate+' '+(startTime||base)+(endDate!==startDate||endTime!==startTime?' → '+endDate+' '+(endTime||base):'');
  const txt='⏱ 24-hr client duty counted in hours: '+rangeTxt+' = '+hrsTxt(dutyHours)
    +(leaveHours>0?' − leave '+hrsTxt(leaveHours):'')
    +(subHours>0?' + substitute '+hrsTxt(subHours):'')
    +' = '+hrsTxt(hours)+' = '+dayWord(days)+' — billed according to hours.';
  return {active:true, people:names, base, startDate, startTime, endDate, endTime,
    dutyHours, leaveHours, subHours, hours, days, perMonthHours, perMonthDays,
    leaveRows, subRows, rangeTxt, txt};
}
/* The bill of one client over [from,to] — hours when a 24-hour duty is known,
   calendar days otherwise. Used by the calculator, the receipt and the reminder. */
function clientBillFor(client,deal,from,to,opts){
  const h24=client24For(client,from,to,opts||{});
  const r=proRateDeal(deal,from,to,h24?h24.perMonthDays:null);
  return {daysPerMonth:r.daysPerMonth,amountPerMonth:r.amountPerMonth,total:r.total,h24};
}
/* Per-month service days + pro-rata deal amount over [from,to].
   Rule per month: deal ÷ days-in-month × service days (same as monthly salary).
   When `dayMap` is given (a 24-hour duty) those day counts — hours ÷ 24, month by
   month — are used instead of one day per calendar date. */
function proRateDeal(deal,from,to,dayMap){
  const daysPerMonth={},amountPerMonth={};let total=0;
  if(!from||!to||!(deal>0))return {daysPerMonth,amountPerMonth,total};
  if(dayMap&&Object.keys(dayMap).length){
    Object.keys(dayMap).sort().forEach(ym=>{
      const d=round2(Number(dayMap[ym]||0));
      daysPerMonth[ym]=d;
      amountPerMonth[ym]=Math.round(deal/daysInMonth(ym)*d);
      total+=amountPerMonth[ym];
    });
    return {daysPerMonth,amountPerMonth,total};
  }
  for(let d=from;d<=to;d=addDaysStr(d,1)){
    const ym=d.slice(0,7);
    daysPerMonth[ym]=(daysPerMonth[ym]||0)+1;
  }
  Object.keys(daysPerMonth).forEach(ym=>{
    amountPerMonth[ym]=Math.round(deal/daysInMonth(ym)*daysPerMonth[ym]);
    total+=amountPerMonth[ym];
  });
  return {daysPerMonth,amountPerMonth,total};
}
function calcClientBill(){
  const client=val('cbClient'),deal=Number(val('cbDeal'))||0,from=val('cbFrom'),to=val('cbTo');
  const box=document.getElementById('cbResult'),saveRow=document.getElementById('cbSaveRow');
  lastClientBill=null;saveRow.style.display='none';
  if(!client){box.style.display='block';box.innerHTML='Please choose a client.';return;}
  if(!deal||deal<=0){box.style.display='block';box.innerHTML='Enter the monthly deal amount for <b>'+esc(client)+'</b> (set it once in Money Entry and it is remembered).';return;}
  if(!from||!to){box.style.display='block';box.innerHTML='Pick the service From and To dates.';return;}
  if(from>to){box.style.display='block';box.innerHTML='From date must be before (or same as) the To date.';return;}
  /* 24-hour duty → the service days of each month are its duty hours ÷ 24,
     exactly like the employee salary. No duty time → calendar days, as before. */
  const h24=client24For(client,from,to,{fromTime:val('cbFromT'),toTime:val('cbToT')});
  const {daysPerMonth,amountPerMonth,total}=proRateDeal(deal,from,to,h24?h24.perMonthDays:null);
  const key=client.trim().toLowerCase();
  const isClient=r=>String(r.client||'').trim().toLowerCase()===key;

  // Split per-month bill and per-month receipts; each month's payments offset that month's bill.
  const monthRows=[];
  let totalBill=0,totalPaid=0,totalBal=0;
  const perMonth={};
  Object.keys(daysPerMonth).sort().forEach(ym=>{
    const days=daysInMonth(ym),svc=round2(daysPerMonth[ym]);
    const svcHrs=h24?round2(svc*24):0;
    const bill=amountPerMonth[ym];
    const pays=DB.receipts.filter(r=>isClient(r)&&monthOf(r.date)===ym)
      .sort((a,b)=>String(a.date).localeCompare(String(b.date)));
    const paid=pays.reduce((s,p)=>s+Number(p.amount||0),0);
    const bal=bill-paid;
    perMonth[ym]={days,svc,bill,paid,bal,pays,hours:svcHrs};
    totalBill+=bill;totalPaid+=paid;totalBal+=bal;
    const svcLine=h24?('<b>'+svc+'</b> of '+days+' days <span style="color:var(--muted);">('+hrsTxt(svcHrs)+')</span>'):(svc+' of '+days+' days');
    const howLine=h24
      ?`${fmt(deal)} ÷ ${days} × ${svc} <span style="color:var(--muted);">(${hrsTxt(svcHrs)} ÷ 24)</span>`
      :`${fmt(deal)} ÷ ${days} × ${svc}`;
    monthRows.push(
      `<tr>
        <td><b>${monthLabel(ym)}</b><div style="font-size:.74rem;color:var(--muted);">${svcLine}</div></td>
        <td class="right money">${fmt(bill)}<div style="font-size:.74rem;color:var(--muted);">${howLine}</div></td>
        <td class="right money pos">${paid?fmt(paid):'—'}</td>
        <td class="right money ${bal>0?'neg':(bal<0?'pos':'')}"><b>${bal?fmt(Math.abs(bal))+(bal<0?' adv':' due'):'—'}</b></td>
      </tr>`);
  });
  const breakdown=`<div class="tableWrap"><table style="margin:6px 0;background:#fff;border-radius:8px;overflow:hidden;">
    <thead><tr><th>Month</th><th class="right">Bill (deal ÷ days × service days)</th><th class="right">Paid this month</th><th class="right">Balance</th></tr></thead>
    <tbody>${monthRows.join('')}
      <tr style="background:var(--soft);">
        <td><b>Total</b></td>
        <td class="right money"><b>${fmt(totalBill)}</b></td>
        <td class="right money pos"><b>${totalPaid?fmt(totalPaid):'—'}</b></td>
        <td class="right money ${totalBal>0?'neg':'pos'}"><b>${totalBal?fmt(Math.abs(totalBal))+(totalBal<0?' advance':' due'):'—'}</b></td>
      </tr>
    </tbody></table></div>`;

  // Detailed list of every receipt that fell in the selected months
  const inRange=DB.receipts.filter(r=>isClient(r)&&r.date>=from&&r.date<=to)
    .sort((a,b)=>String(a.date).localeCompare(String(b.date)));
  const payRows=inRange.length
    ? `<table style="margin:6px 0;background:#fff;border-radius:8px;overflow:hidden;">
        <thead><tr><th>Date</th><th>Month</th><th>Invoice</th><th>Mode</th><th class="right">Amount</th></tr></thead>
        <tbody>${inRange.map(p=>`<tr><td>${esc(p.date)||''}</td><td>${esc(monthLabel(monthOf(p.date)))}</td><td>${esc(p.invoiceNo)||''}</td><td>${esc(p.mode)||''}</td><td class="right money pos">${p.amount?fmt(p.amount):''}</td></tr>`).join('')}
        <tr><td colspan="4"><b>Total received in period</b></td><td class="right money"><b>${fmt(totalPaid)}</b></td></tr></tbody></table>`
    : `<i>No payment received from ${esc(client)} in this period yet.</i><br>`;

  const allPays=DB.receipts.filter(isClient);
  const paidAll=allPays.reduce((s,p)=>s+Number(p.amount||0),0);
  const rangeLabel=from+(from!==to?' → '+to:'');
  const cd=clientDutyStartFor(client);
  box.style.display='block';
  box.innerHTML=`
    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px;">
      <button class="btn green" onclick="copyClientBillMessage()">📋 Copy message</button>
      <span style="font-size:.78rem;color:var(--muted);">Each month: deal ÷ calendar days × service days${h24?' (24-hr duty: hours ÷ 24)':''}, minus what was paid that month.</span>
    </div>
    <div style="border-bottom:1px dashed #b8c7e6;padding-bottom:6px;margin-bottom:6px;">
      <b style="font-size:1.05rem;">${esc(client)}</b> — ${esc(rangeLabel)}<br>
      Monthly deal: <b>${fmt(deal)}</b>${cd?` &nbsp;•&nbsp; Duty started: <b>${esc(cd)}</b> <span style="color:var(--muted);font-size:.76rem;">(Employees row)</span>`:''}
      ${h24?`<br><span style="font-size:.84rem;">${esc(h24.txt)}</span>
      ${h24.people.length?`<br><span style="color:var(--muted);font-size:.76rem;">Caregiver: ${esc(h24.people.join(', '))}</span>`:''}`
      :(clientDutyPeople(client).length
        ?`<br><span style="color:var(--muted);font-size:.8rem;">No 24-hour duty time found for this client — days are counted as calendar days. Save a duty time on the caregiver's Employees row (24 hr duty) to bill part shifts by their hours.</span>`
        :`<br><span style="color:var(--muted);font-size:.8rem;">No caregiver is posted at this client in the Employees tab, so days are counted as calendar days.</span>`)}
    </div>
    ${breakdown}
    <span style="font-size:1.02rem;">Total bill: <b>${fmt(totalBill)}</b> &nbsp;•&nbsp; Received: <b class="pos">${fmt(totalPaid)}</b></span><br>
    <span style="font-size:1.1rem;">Balance ${totalBal>=0?'to collect':'overpaid / advance'}: <b class="${totalBal>0?'neg':'pos'}" style="font-size:1.25rem;">${fmt(Math.abs(totalBal))}</b></span><br>
    <div style="margin-top:8px;"><b>Payments received — ${esc(rangeLabel)}:</b></div>
    ${payRows}
    <span style="color:var(--muted);font-size:.8rem;">Total received from ${esc(client)} till date (all periods): ${fmt(paidAll)} in ${allPays.length} receipt${allPays.length===1?'':'s'}</span>`;
  lastClientBill={client,deal,from,to,total:totalBill,paid:totalPaid,bal:totalBal,perMonth,rangeLabel,
    h24,basis:h24?'hours':'calendar',hours:h24?h24.hours:0,days:h24?h24.days:null,
    fromTime:h24?h24.startTime:'',toTime:h24?h24.endTime:'',dutyTxt:h24?h24.txt:''};
  saveRow.style.display=totalBal!==0?'flex':'none';
  document.querySelector('#cbSaveRow .btn').textContent= totalBal>0
    ? '💰 Record balance '+fmt(totalBal)+' in Money Entry'
    : '💸 Record advance '+fmt(Math.abs(totalBal))+' in Money Entry';
}
/* Plain-text copy message — same style as the salary copy message */
function buildClientBillMessage(b){
  const lines=[];
  lines.push('Client bill — '+b.client);
  lines.push('Service period: '+b.from+' to '+b.to);
  lines.push('Monthly deal: '+fmt(b.deal));
  if(b.h24){
    lines.push('24-hr duty: '+b.h24.rangeTxt+' = '+hrsTxt(b.h24.hours)+' = '+dayWord(b.h24.days));
    if(b.h24.leaveHours>0)lines.push('Leave adjusted: '+hrsTxt(b.h24.leaveHours));
    if(b.h24.subHours>0)lines.push('Substitute covered: '+hrsTxt(b.h24.subHours));
    lines.push('');
    lines.push('Month-wise (deal ÷ days × (hours ÷ 24) − paid):');
  }else{
    lines.push('');
    lines.push('Month-wise (deal ÷ days × service days − paid):');
  }
  Object.keys(b.perMonth).sort().forEach(ym=>{
    const m=b.perMonth[ym];
    const svcTxt=b.h24?(m.svc+'/'+m.days+' days, '+hrsTxt(m.hours||0)):(m.svc+'/'+m.days+' days');
    lines.push('- '+monthLabel(ym)+' ('+svcTxt+'): bill '+fmt(m.bill)+', paid '+fmt(m.paid)+', balance '+fmt(Math.abs(m.bal))+(m.bal<0?' advance':' due'));
  });
  lines.push('');
  lines.push('Total bill: '+fmt(b.total));
  lines.push('Already received: '+fmt(b.paid));
  lines.push(b.bal>=0?('Balance to collect: '+fmt(b.bal)):('Overpaid / advance: '+fmt(Math.abs(b.bal))));
  return lines.join('\n');
}
function copyClientBillMessage(){
  if(!lastClientBill){toast('Calculate the client bill first.');return;}
  copyText(buildClientBillMessage(lastClientBill));
}
/* Load the calculated balance straight into the Money Entry client payment form */
function fillMoneyFromClientBill(){
  if(!lastClientBill){toast('Calculate the client bill first.');return;}
  document.querySelectorAll('nav button').forEach(x=>x.classList.toggle('active',x.dataset.tab==='money'));
  document.querySelectorAll('.tab').forEach(t=>t.classList.toggle('active',t.id==='tab-money'));
  document.getElementById('rClient').value=lastClientBill.client;
  document.getElementById('rDeal').value=lastClientBill.deal;
  document.getElementById('rDate').value=todayStr();
  document.getElementById('rAmt').value=lastClientBill.bal!==0?Math.abs(lastClientBill.bal):'';
  /* the service period the bill was worked out for — the invoice repeats it and
     shows the duty hours the same way the salary receipt does */
  document.getElementById('rFrom').value=lastClientBill.from||'';
  document.getElementById('rTo').value=lastClientBill.to||'';
  document.getElementById('rAddr').value='';
  document.getElementById('rPhone').value='';
  setSelectValue(document.getElementById('rEmpSel'),'');
  setSelectValue(document.getElementById('rMode'),'');
  updateInvoicePreview(true);
  document.getElementById('invoiceCard').scrollIntoView({behavior:'smooth'});
}

/* ================= 15-DAY PAYMENT COLLECTION REMINDER =================
   A plain reminder list — it never writes a payment, never touches the Google
   Sheet and adds no column anywhere. It only reads what is already in the books
   (client duty start date, the agreed monthly deal, and the receipts already
   entered) and says: "this client's 15-day collection point has arrived".

   The cycle is FIXED from the client's duty start date: day 15, 30, 45, 60 …
   whatever has or has not been paid in between. So a client whose duty started
   on the 3rd is always a 18th / 3rd client.

   Cancelling a client only hides them from this list. It is stored on the phone
   in localStorage (same place the WhatsApp numbers are remembered) — deleting it
   changes no record, and the client can be brought back any time. */
const REM_OFF_KEY='hisabRemOff:';          // client cancelled out of the reminder
const REM_SEEN_KEY='hisabRemSeen';         // last date the popup auto-opened
const REM_CYCLE=15;                        // days in one collection cycle

function remIsCancelled(client){const k=keyOf(client);return k?storeItem(REM_OFF_KEY+k)==='1':false;}
function remSetCancelled(client,off){const k=keyOf(client);if(k)setStoreItem(REM_OFF_KEY+k,off?'1':'');}
/* Whole days between two YYYY-MM-DD days, counted on the calendar (not UTC hours). */
function daysBetweenStr(a,b){
  if(!a||!b)return 0;
  const [y1,m1,d1]=String(a).split('-').map(Number),[y2,m2,d2]=String(b).split('-').map(Number);
  if(!y1||!y2)return 0;
  return Math.round((Date.UTC(y2,m2-1,d2)-Date.UTC(y1,m1-1,d1))/86400000);
}
/* Every active client that has a duty start date, with their current collection
   point and the balance standing against them today. */
function collectionReminders(){
  const today=todayStr(),out=[];
  const names=new Set();
  DB.employees.forEach(e=>{if(e.client&&e.client.trim()&&!isClientEnded(e.client))names.add(e.client.trim());});
  DB.receipts.forEach(r=>{if(r.client&&r.client.trim()&&!isClientEnded(r.client))names.add(r.client.trim());});
  DB.dutyLeave.forEach(r=>{if(r.client&&r.client.trim()&&r.type!=='endClientDuty'&&!isClientEnded(r.client))names.add(r.client.trim());});

  [...names].forEach(client=>{
    const start=clientDutyStartFor(client);
    if(!start||start>today)return;                       // duty has not begun yet
    const elapsed=daysBetweenStr(start,today);
    const key=keyOf(client);
    const pays=DB.receipts.filter(r=>keyOf(r.client)===key).sort((a,b)=>String(a.date).localeCompare(String(b.date)));
    const lastPay=pays.length?pays[pays.length-1]:null;
    const lastPayDate=lastPay?String(lastPay.date||''):'';
    /* Walk the fixed 15-day points from the duty start (day 15, 30, 45 …) and find
       the FIRST one that has come and gone with no money collected since. That point
       stays on the list, counting up, until a payment is entered — a missed 15th is
       never quietly rolled forward to the 30th. */
    const pastPoints=Math.floor(elapsed/REM_CYCLE);      // collection points already reached
    let cycleNo=0,dueDate='',missed=0;
    for(let n=1;n<=pastPoints;n++){
      const p=addDaysStr(start,n*REM_CYCLE);
      if(!lastPayDate||lastPayDate<p){                   // nothing received on/after this point
        if(!cycleNo){cycleNo=n;dueDate=p;}
        missed++;
      }
    }
    const paidThisCycle=!cycleNo;                        // every point so far is settled
    if(!cycleNo){                                        // all clear → show the next point ahead
      cycleNo=pastPoints+1;
      dueDate=addDaysStr(start,cycleNo*REM_CYCLE);
    }
    const prevDue=cycleNo>1?addDaysStr(start,(cycleNo-1)*REM_CYCLE):start;
    const daysLeft=daysBetweenStr(today,dueDate);
    /* Balance today = pro-rata bill from duty start to today − everything received.
       Same rule as the Salary Calculator, so the two never disagree. */
    const deal=Number(lastDealForClient(client))||0;
    const billed=deal>0?clientBillFor(client,deal,start,today).total:0;
    const paidAll=pays.reduce((s,p)=>s+Number(p.amount||0),0);
    const balance=billed-paidAll;
    /* due = collection point reached and this cycle not collected yet */
    const state=(daysLeft<=0&&!paidThisCycle)?'due':(daysLeft<=3&&!paidThisCycle?'soon':'ok');
    out.push({client,start,deal,dueDate,prevDue,daysLeft,cycleNo,balance,billed,paidAll,missed,pastPoints,
              lastPayDate,paidThisCycle,state,cancelled:remIsCancelled(client)});
  });
  const rank={due:0,soon:1,ok:2};
  out.sort((a,b)=>(rank[a.state]-rank[b.state])||a.daysLeft-b.daysLeft||a.client.localeCompare(b.client));
  return out;
}
/* Red count on the header button = clients whose collection point has arrived. */
function remDueList(){return collectionReminders().filter(r=>!r.cancelled&&r.state==='due');}
function updateRemindBadge(){
  const btn=document.getElementById('remindBtn'),cnt=document.getElementById('remindCnt');
  if(!btn||!cnt)return;
  const n=remDueList().length;
  cnt.textContent=n;btn.classList.toggle('has',n>0);
  btn.title=n?(n+' client'+(n===1?'':'s')+' due for payment collection'):'15-day payment collection reminder — nothing due';
}
function remWhenText(r){
  if(r.cancelled)return 'reminder off';
  if(r.state==='due'){
    const over=-r.daysLeft;
    return over===0?'due today':(over+' day'+(over===1?'':'s')+' overdue');
  }
  if(r.daysLeft===0)return 'due today';
  return 'in '+r.daysLeft+' day'+(r.daysLeft===1?'':'s');
}
function openCollectionReminder(){
  dlgCtx={kind:'remind'};
  const all=collectionReminders();
  const live=all.filter(r=>!r.cancelled),off=all.filter(r=>r.cancelled);
  const dueN=live.filter(r=>r.state==='due').length;
  document.getElementById('dlgTitle').innerHTML='⏰ Payment collection — every 15 days';
  document.getElementById('dlgHint').innerHTML=
    'Counted from each client\'s <b>duty start date</b> — day 15, 30, 45 and so on. '
    +'This is only a reminder: nothing here records a payment or changes the Google Sheet.';
  const row=r=>{
    const paidLine=r.lastPayDate?('Last payment received: '+esc(r.lastPayDate)):'No payment received yet';
    const balTxt=r.deal>0
      ? '<span class="amt '+(r.balance>0?'neg':'')+'">'+(r.balance>0?fmt(r.balance)+' to collect':(r.balance<0?fmt(Math.abs(r.balance))+' advance':'nothing pending'))+'</span>'
      : '<span class="sub">monthly deal not set — add it in Money Entry to see the amount</span>';
    return '<div class="remRow '+r.state+'">'
      +'<span class="when">'+esc(remWhenText(r))+'</span>'
      +'<div class="nm">'+(r.state==='due'?'🔴 ':r.state==='soon'?'🟠 ':'🟢 ')+esc(r.client)+'</div>'
      +'<div class="sub">Collection point '+r.cycleNo+' (day '+(r.cycleNo*REM_CYCLE)+') • '+esc(r.dueDate)+' • duty started '+esc(r.start)
        +(r.missed>1?' • <b>'+r.missed+' points not collected</b>':'')+'</div>'
      +'<div class="sub">'+paidLine+(r.paidThisCycle&&r.pastPoints>0&&r.lastPayDate?' — points so far are collected':'')+'</div>'
      +'<div>'+balTxt+'</div>'
      +'<button class="remCancel" onclick="remCancelClient(\''+esc(r.client).replace(/'/g,"\\'")+'\')">✕ Cancel reminder</button>'
      +'<div style="clear:both;"></div>'
      +'</div>';
  };
  let body='';
  if(!live.length){
    body+='<div class="dlgInfo">No active client has a duty start date yet, or every reminder is cancelled. '
        +'Set <b>Client duty start date</b> on the employee to switch the 15-day count on.</div>';
  }else{
    body+='<div class="dlgInfo">'+(dueN?('<b>'+dueN+' client'+(dueN===1?'':'s')+'</b> ready for collection today.'):'Nothing due right now — the next collection points are below.')+'</div>'
        +live.map(row).join('');
  }
  if(off.length){
    body+='<div class="sub" style="font-size:.76rem;color:var(--muted);margin:10px 0 6px;"><b>Cancelled reminders</b></div>'
      +off.map(r=>'<div class="remRow ok" style="opacity:.7;">'
        +'<div class="nm">🔕 '+esc(r.client)+'</div>'
        +'<div class="sub">Reminder off — next point would be '+esc(r.dueDate)+'</div>'
        +'<button class="remCancel" onclick="remRestoreClient(\''+esc(r.client).replace(/'/g,"\\'")+'\')">↩︎ Turn back on</button>'
        +'<div style="clear:both;"></div></div>').join('');
  }
  body+='<div class="actions"><button class="btn ghost sm" onclick="closeDlg()">✕ Close</button></div>';
  document.getElementById('dlgBody').innerHTML=body;
  showDlg();
}
function remCancelClient(client){
  remSetCancelled(client,true);updateRemindBadge();openCollectionReminder();
  toast('🔕 Reminder cancelled for '+client+' — no record was changed.');
}
function remRestoreClient(client){
  remSetCancelled(client,false);updateRemindBadge();openCollectionReminder();
  toast('⏰ Reminder switched back on for '+client+'.');
}
/* Open by itself on the first visit of the day when something is due. */
function maybeAutoOpenReminder(){
  const today=todayStr();
  if(storeItem(REM_SEEN_KEY)===today)return;
  if(!remDueList().length)return;
  setStoreItem(REM_SEEN_KEY,today);
  setTimeout(openCollectionReminder,900);
}

/* ================= PROFIT / LOSS ================= */
function plForMonth(ym){
  const inn=DB.receipts.filter(r=>monthOf(r.date)===ym).reduce((s,r)=>s+Number(r.amount||0),0);
  const out=DB.payments.filter(r=>monthOf(r.date)===ym).reduce((s,r)=>s+Number(r.amount||0),0);
  const exp=DB.expenses.filter(r=>monthOf(r.date)===ym).reduce((s,r)=>s+Number(r.amount||0),0);
  return {inn,out,exp,profit:inn-out-exp};
}
function calcPL(){
  const ym=val('plMonth');const box=document.getElementById('plResult');
  if(!ym){box.style.display='block';box.textContent='Choose a month.';return;}
  const {inn,out,exp,profit}=plForMonth(ym);
  const [y,m]=ym.split('-');
  const monthName=new Date(y,m-1,1).toLocaleString('en-IN',{month:'long',year:'numeric'});
  box.style.display='block';
  box.innerHTML=`<b>${monthName}</b><br>
    Client money received: <b class="pos">${fmt(inn)}</b><br>
    Payments to employees: <b class="neg">− ${fmt(out)}</b><br>
    Other expenses: <b class="neg">− ${fmt(exp)}</b><br>
    <span style="font-size:1.05rem;">${profit>=0?'PROFIT':'LOSS'}: <b class="${profit>=0?'pos':'neg'}" style="font-size:1.2rem;">${fmt(Math.abs(profit))}</b></span><br>
    Each partner (50%): <b class="${profit>=0?'pos':'neg'}">${fmt(Math.abs(profit)/2)} ${profit>=0?'profit':'loss'} each</b>`;
}
function renderPLTable(){
  const months=new Set();
  [...DB.receipts,...DB.payments,...DB.expenses].forEach(r=>{const m=monthOf(r.date);if(m)months.add(m);});
  const tb=document.querySelector('#plTable tbody');tb.innerHTML='';
  [...months].sort().reverse().forEach(ym=>{
    const {inn,out,exp,profit}=plForMonth(ym);
    const [y,m]=ym.split('-');
    const label=new Date(y,m-1,1).toLocaleString('en-IN',{month:'short',year:'numeric'});
    tb.insertAdjacentHTML('beforeend',`<tr><td>${label}</td><td class="right money pos">${fmt(inn)}</td><td class="right money">${fmt(out)}</td><td class="right money">${fmt(exp)}</td><td class="right money ${profit>=0?'pos':'neg'}">${fmt(profit)}</td><td class="right money ${profit>=0?'pos':'neg'}">${fmt(profit/2)}</td></tr>`);
  });
  if(!months.size)tb.innerHTML='<tr><td colspan="6" style="color:var(--muted);">No dated money entries yet.</td></tr>';
}

/* ================= END DUTY (active / ended) ================= */
/* "End duty" is saved as a normal Duty/Leave record of type
   'endEmployeeDuty' or 'endClientDuty'. New rows snapshot the affected employee IDs
   in the existing DutyLeave tab, so repeated names and later postings remain separate;
   the ended state survives refresh, Sheet sync and other devices. */
/* End-duty rows carry employee row IDs for new records, so ending one posting does
   not end every same-name entry. Older rows have no snapshot; use their saved time to
   keep later hires/assignments active when they reuse the same name or client. */
function employeeIdsSnapshot(rec){
  if(!rec||!Object.prototype.hasOwnProperty.call(rec,'employeeIds'))return null;
  if(Array.isArray(rec.employeeIds))return rec.employeeIds.map(String);
  const raw=String(rec.employeeIds||'').trim();
  if(!raw)return null;
  try{const ids=JSON.parse(raw);return Array.isArray(ids)?ids.map(String):null;}catch(e){return null;}
}
function timestampMillis(value){
  const raw=String(value||'').trim();if(!raw)return 0;
  if(/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(raw)){
    const iso=Date.parse(raw);return Number.isFinite(iso)?iso:0;
  }
  const m=raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[,\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?)?$/i);
  if(m){
    const a=Number(m[1]),b=Number(m[2]),year=Number(m[3]);
    let lang='';try{lang=String((navigator&&navigator.language)||(Intl.DateTimeFormat().resolvedOptions().locale)||'').toLowerCase();}catch(e){}
    let dayFirst=/(^|[-_])(in|gb|au|nz|za|ie|sg|my)([-_]|$)/.test(lang);
    if(a>12)dayFirst=true;else if(b>12)dayFirst=false;
    const day=dayFirst?a:b,month=dayFirst?b:a;
    let hour=Number(m[4]||0);const minute=Number(m[5]||0),second=Number(m[6]||0),ampm=String(m[7]||'').toLowerCase();
    if(ampm==='pm'&&hour<12)hour+=12;if(ampm==='am'&&hour===12)hour=0;
    const ms=new Date(year,month-1,day,hour,minute,second).getTime();return Number.isFinite(ms)?ms:0;
  }
  const parsed=Date.parse(raw);return Number.isFinite(parsed)?parsed:0;
}
function employeeCreatedAtMillis(e){return timestampMillis(e&&e.createdAt)||timestampMillis(e&&e.savedAt);}
function endEventMillis(r){return timestampMillis(r&&r.createdAt)||timestampMillis(r&&r.savedAt)||timestampMillis(r&&(r.to||r.from));}
function legacyEndApplies(r,e){
  if(!r||!e||(r.type!=='endEmployeeDuty'&&r.type!=='endClientDuty'))return false;
  const created=employeeCreatedAtMillis(e),ended=endEventMillis(r);
  if(created&&ended&&created>ended)return false;
  if(r.type==='endEmployeeDuty')return keyOf(r.empName)===keyOf(e.name);
  return !!(e.client&&keyOf(r.client)===keyOf(e.client));
}
function employeeEndApplies(r,e){
  if(!r||!e)return false;
  const ids=employeeIdsSnapshot(r);
  if(ids!==null)return !!e.id&&ids.includes(String(e.id));
  return legacyEndApplies(r,e);
}
function isClientEnded(name){
  const key=keyOf(name);if(!key)return false;
  const hasEnd=DB.dutyLeave.some(r=>r.type==='endClientDuty'&&keyOf(r.client)===key);
  if(!hasEnd)return false;
  /* A later new posting, or a reactivated employee, makes the client active again. */
  return !DB.employees.some(e=>e.name&&keyOf(e.client)===key&&!isEmployeeEnded(e));
}
function isEmployeeEnded(e){
  if(!e)return false;
  return DB.dutyLeave.some(r=>employeeEndApplies(r,e));
}
function activeEmployees(){return DB.employees.filter(e=>e.name&&!isEmployeeEnded(e));}
/* Reason for ending a duty — stored in the DutyLeave reason column (with the
   matching text in notes), so the Sheet says why a duty ended. */
function askEndReason(def){
  let r='';
  /* a blocked prompt (some in-app browsers) or a cancelled one simply keeps the
     default text — the duty end itself was already confirmed by the user */
  try{r=prompt('Reason for ending the duty?\n(written into the reason column of the DutyLeave tab)',def)||'';}catch(e){r='';}
  return String(r).trim()||def;
}
/* 24-hour duty: the closing shift is paid by its hours too, so ask what time the
   duty ended. Blank (or a full shift) keeps the usual duty time = whole day. */
function askEndTime(empNames){
  const list=String(empNames||'').split('|').map(x=>x.trim().toLowerCase()).filter(Boolean);
  const people=Array.isArray(empNames)?empNames:(empNames&&typeof empNames==='object'?[empNames]:list.map(findEmpByName).filter(Boolean));
  const is24=people.some(e=>e&&String(e.dutyHours)==='24');
  if(!is24)return '';
  let t='';
  try{t=prompt('24-hour duty — what time did it end?\nExample 14:00 or 2 pm. Leave blank for the normal duty time.\n\n(If it ended part-way, that shift is paid by its hours.)','')||'';}catch(e){t='';}
  t=String(t).trim();
  if(!t)return '';
  const m=t.match(/^(\d{1,2})[:.](\d{2})\s*(am|pm)?$/i);
  if(!m)return '';
  let h=Number(m[1]);const mi=m[2],ap=(m[3]||'').toLowerCase();
  if(ap==='pm'&&h<12)h+=12;
  if(ap==='am'&&h===12)h=0;
  if(h>23||Number(mi)>59)return '';
  return String(h).padStart(2,'0')+':'+mi;
}
function endEmployeeDuty(){
  const empId=val('cbEmpSel');
  const emp=DB.employees.find(e=>String(e.id)===String(empId));
  if(!emp){toast('Choose an employee first to end their duty.');return;}
  const empName=emp.name;
  const client=emp.client||val('cbClient')||'';
  if(!confirm('End duty for employee "'+empName+'"'+(client?' at '+client:'')+' as of today?\n\nThey will be hidden from active lists, but every record, salary and invoice is kept.'))return;
  const stamp=new Date();
  const rec={id:uid(),empName,type:'endEmployeeDuty',from:'',to:todayStr(),client,
    employeeIds:[String(emp.id)],createdAt:stamp.toISOString(),
    reason:askEndReason('Assignment completed'),notes:'Employee duty ended',
    toTime:askEndTime(emp),savedAt:stamp.toLocaleString()};
  touchRec(rec);DB.dutyLeave.push(rec);persist();
  sendRecord('DutyLeave',rec);
  renderAll();toast('⏹ Employee duty ended — '+empName);
}
function endClientDuty(){
  const client=val('cbClient');
  if(!client){toast('Choose a client first to end their duty.');return;}
  const clientKey=keyOf(client);
  const emps=DB.employees.filter(e=>e.client&&keyOf(e.client)===clientKey);
  const extra=emps.length?('\n\nThis also ends duty for:\n• '+emps.map(e=>e.name+(e.client?' — '+e.client:'')).join('\n• ')):'';
  if(!confirm('End duty for client "'+client+'" as of today? Records, invoices and accounts stay untouched.'+extra+'\n\nBring employees back from their row in Employees.'))return;
  const stamp=new Date();
  const rec={id:uid(),empName:'',type:'endClientDuty',from:'',to:todayStr(),client:client,
    employeeIds:emps.map(e=>String(e.id)).filter(Boolean),createdAt:stamp.toISOString(),
    reason:askEndReason('Assignment completed'),notes:'Client service ended',
    toTime:askEndTime(emps.filter(e=>!isEmployeeEnded(e))),savedAt:stamp.toLocaleString()};
  touchRec(rec);DB.dutyLeave.push(rec);persist();
  sendRecord('DutyLeave',rec);
  renderAll();toast('🛑 Client duty ended — '+client);
}
function reactivateEmployee(id){
  const e=DB.employees.find(x=>String(x.id)===String(id));
  if(!e)return;
  if(!confirm('Re-activate employee "'+e.name+'"'+(e.client?' at '+e.client:'')+'?'))return;
  const gone=[],changed=[];
  DB.dutyLeave.forEach(r=>{
    if(r.type!=='endEmployeeDuty'&&r.type!=='endClientDuty')return;
    let ids=employeeIdsSnapshot(r);
    if(ids===null){
      if(!legacyEndApplies(r,e))return;
      ids=DB.employees.filter(x=>legacyEndApplies(r,x)).map(x=>String(x.id)).filter(Boolean);
    }
    if(!ids.includes(String(e.id)))return;
    const remaining=ids.filter(x=>x!==String(e.id));
    if(r.type==='endEmployeeDuty'&&!remaining.length)gone.push(r.id);
    else{r.employeeIds=remaining;touchRec(r);changed.push(r);}
  });
  if(gone.length)removeRecords('dutyLeave',gone);
  if(changed.length)persist();
  renderAll();
  if(isGoogleConnected()){
    toast('↩ Re-activated — updating Google Sheet…');syncAll();
  }else if(gone.length||changed.length)toast('↩ Re-activated on this device.');
  else toast('No matching end-duty record was found for this employee.');
}
function dutyTypeBadge(r){
  if(r.type==='duty')return '<span class="badge green">DUTY</span>';
  if(r.type==='leave')return isOnLeaveRec(r)?'<span class="badge red">ON LEAVE</span>':'<span class="badge red">LEAVE</span>';
  if(r.type==='substitute')return '<span class="badge purple">SUBSTITUTE</span>';
  if(r.type==='endEmployeeDuty')return '<span class="badge amber">END EMPLOYEE DUTY</span>';
  if(r.type==='endClientDuty')return '<span class="badge red">END CLIENT DUTY</span>';
  return '<span class="badge">'+esc(String(r.type||'').toUpperCase())+'</span>';
}
