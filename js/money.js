/* ================= MONEY ================= */
let invoiceNoOverride='';
/* Next invoice number: highest saved number + 1 (INV-0001, INV-0002, …) */
function nextInvoiceNo(){
  let max=0;
  DB.receipts.forEach(r=>{const m=String(r.invoiceNo||'').match(/(\d+)\s*$/);if(m)max=Math.max(max,parseInt(m[1],10));});
  return 'INV-'+String(max+1).padStart(4,'0');
}
/* Amount in words — Indian numbering (thousand / lakh / crore) */
function amountInWords(n){
  n=Math.round(Number(n)||0);
  if(n===0)return 'Zero Rupees Only';
  const ones=['','One','Two','Three','Four','Five','Six','Seven','Eight','Nine','Ten','Eleven','Twelve','Thirteen','Fourteen','Fifteen','Sixteen','Seventeen','Eighteen','Nineteen'];
  const tens=['','','Twenty','Thirty','Forty','Fifty','Sixty','Seventy','Eighty','Ninety'];
  const two=x=>x<20?ones[x]:tens[Math.floor(x/10)]+(x%10?' '+ones[x%10]:'');
  const three=x=>{const h=Math.floor(x/100),r=x%100;return (h?ones[h]+' Hundred':'')+(h&&r?' ':'')+(r?two(r):'');};
  const crore=Math.floor(n/10000000);n%=10000000;
  const lakh=Math.floor(n/100000);n%=100000;
  const thousand=Math.floor(n/1000);n%=1000;
  const parts=[];
  if(crore)parts.push(two(crore)+' Crore');
  if(lakh)parts.push(two(lakh)+' Lakh');
  if(thousand)parts.push(two(thousand)+' Thousand');
  if(n)parts.push(three(n));
  return parts.join(' ')+' Rupees Only';
}
/* Date for the stamp, e.g. 2026-08-20 → 20 AUG 2026 */
function formatStampDate(dateStr){
  const d=new Date((dateStr||todayStr())+'T12:00:00');
  return d.toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'}).toUpperCase().replace(/,/g,'');
}
/* When the user picks/types a client, auto-fill the deal amount from that client's
   last saved receipt (their agreed monthly package), so it only has to be entered once. */
function onClientNameChange(){
  const client=val('rClient');
  const dealEl=document.getElementById('rDeal');
  if(client && !dealEl.value){
    const last=lastDealForClient(client);
    if(last)dealEl.value=last;
  }
  /* remember the address + WhatsApp number from the client's most recent receipt */
  if(client){
    const k=client.trim().toLowerCase();
    const prev=DB.receipts.filter(r=>r.client&&String(r.client).trim().toLowerCase()===k).slice(-1)[0];
    if(prev){
      if(prev.clientAddress&&!val('rAddr'))document.getElementById('rAddr').value=prev.clientAddress;
      if(prev.clientPhone&&!val('rPhone'))document.getElementById('rPhone').value=prev.clientPhone;
    }
    /* a known client: the service period continues from the last receipt (or starts
       on the duty start for a first payment), so a 24-hour duty is billed by its
       hours for exactly the stretch this payment covers. Both dates stay editable. */
    if(!val('rFrom')&&!val('rTo')&&(prev||DB.employees.some(e=>e.client&&keyOf(e.client)===k))){
      const st=clientServiceResume(client)||clientDutyStartFor(client);
      if(st)document.getElementById('rFrom').value=st;
      document.getElementById('rTo').value=todayStr();
    }
  }
}
/* The day a client's next service period starts: the day after the last receipt's
   service period ended (else the day after that receipt), so every invoice bills the
   stretch it is actually for. Empty when the client has never paid. */
function clientServiceResume(client){
  const key=keyOf(client);
  if(!key)return '';
  const mine=DB.receipts.filter(r=>keyOf(r.client)===key&&(r.periodTo||r.date))
    .sort((a,b)=>String(b.periodTo||b.date).localeCompare(String(a.periodTo||a.date)));
  if(!mine.length)return '';
  const last=mine[0].periodTo||mine[0].date;
  return last?addDaysStr(last,1):'';
}
/* The agreed monthly deal for a client: the newest dealAmount in ClientReceipts,
   else the clientDeal saved on that client's Employees row. */
function lastDealForClient(client){
  const fromReceipts=receiptFieldForClient(client,'dealAmount');
  if(fromReceipts)return fromReceipts;
  const key=String(client||'').trim().toLowerCase();
  if(!key)return '';
  let best=null;
  DB.employees.forEach(e=>{
    if(String(e.client||'').trim().toLowerCase()!==key)return;
    if(!(Number(e.clientDeal||0)>0))return;
    const d=String(e.clientDutyStartDate||e.joinDate||'');
    if(!best||d>=String(best.date||''))best={date:d,value:e.clientDeal};
  });
  return best?best.value:'';
}
/* Client receipt status pill — derived from the balance row already on the
   invoice (display only; nothing extra is saved or synced) */
function refreshInvStatus(){
  const st=document.getElementById('invStatus');if(!st)return;
  const row=document.getElementById('invBalRow'),lbl=document.getElementById('invBalLabel');
  const due=row&&row.style.display!=='none'&&lbl&&lbl.textContent==='Balance due';
  st.textContent=due?'● Partially Paid':'● Received';
  st.className='invStatus '+(due?'partial':'paid');
}
/* Live invoice preview — auto-fills from the payment form; only client name & address are editable */
function updateInvoicePreview(force){
  const card=document.getElementById('invoiceCard');
  const client=val('rClient'),amt=val('rAmt'),date=val('rDate'),deal=val('rDeal');
  if(!force&&!client&&!amt&&!date&&!deal){card.style.display='none';return;}
  card.style.display='';
  document.getElementById('invNo').textContent=invoiceNoOverride||nextInvoiceNo();
  document.getElementById('invDate').textContent=date||todayStr();
  document.getElementById('invStampDate').textContent=formatStampDate(date);
  document.getElementById('invClient').textContent=client||'—';
  document.getElementById('invAddr').textContent=val('rAddr')||'—';
  const cFrom=val('rFrom'),cTo=val('rTo');
  document.getElementById('invPeriod').textContent=(cFrom||cTo)?((cFrom||'—')+' → '+(cTo||'—')):'—';
  const emp=val('rEmpSel'),mode=val('rMode');
  const nDeal=Number(deal)||0,nAmt=Number(amt)||0;
  const bill=clientBillSummary(client,cFrom,cTo,nDeal);

  const descEl=document.getElementById('invDesc'),billAmtEl=document.getElementById('invBillAmt');
  const dealRow=document.getElementById('invDealRow'),dealAmtEl=document.getElementById('invDealAmt');
  const amtRow=document.getElementById('invAmtRow'),amtEl=document.getElementById('invAmt');
  const balRow=document.getElementById('invBalRow'),balEl=document.getElementById('invBal'),balLbl=document.getElementById('invBalLabel');
  const detailsEl=document.getElementById('invDetails'),totalLbl=document.getElementById('invTotalLabel');

  if(bill){
    /* 24-hour duty: the invoice states what was served and bills it by its hours,
       exactly like the employee salary receipt */
    descEl.textContent='Caretaker services — '+bill.svcTxt+(emp?' — attendant: '+emp:'');
    billAmtEl.textContent=fmt(bill.bill);
    amtRow.style.display='';
    amtEl.textContent=nAmt?fmt(nAmt):'—';
    if(nAmt!==bill.bill){
      const diff=bill.bill-nAmt;
      balRow.style.display='';
      balLbl.textContent=diff>0?'Balance due':'Advance / overpayment';
      balEl.textContent=fmt(Math.abs(diff));
      balEl.className='right money '+(diff>0?'neg':'pos');
    }else balRow.style.display='none';
    detailsEl.style.display='';
    detailsEl.innerHTML=bill.html;
    totalLbl.textContent='Total received';
  }else{
    let desc='Caretaker services'+(emp?' — attendant: '+emp:'');
    if(deal)desc+=' — payment against monthly deal';
    descEl.textContent=desc;
    billAmtEl.textContent=amt?fmt(amt):'—';
    amtRow.style.display='none';
    detailsEl.style.display='none';
    detailsEl.innerHTML='';
    totalLbl.textContent='Total';
    if(nDeal>0){
      dealRow.style.display='';
      dealAmtEl.textContent=fmt(nDeal);
      if(nAmt>0 && nAmt<nDeal){
        balRow.style.display='';
        balLbl.textContent='Balance due';
        balEl.textContent=fmt(nDeal-nAmt);
        balEl.className='right money neg';
      }else if(nAmt>nDeal){
        balRow.style.display='';
        balLbl.textContent='Advance / overpayment';
        balEl.textContent=fmt(nAmt-nDeal);
        balEl.className='right money pos';
      }else{
        balRow.style.display='none';
      }
    }else{
      dealRow.style.display='none';
      balRow.style.display='none';
    }
  }
  if(bill&&nDeal>0){dealRow.style.display='';dealAmtEl.textContent=fmt(nDeal);}

  const amtTxt=amt?fmt(amt):'—';
  document.getElementById('invTotal').textContent=amtTxt;
  document.getElementById('invWords').textContent=amt?amountInWords(amt):'—';
  document.getElementById('invMode').textContent=mode||'—';
  refreshInvStatus();
}
/* ---- A client receipt's duty block (same shape as the salary receipt) ----
   Returns null when the period is empty, the deal is missing, or the client has no
   24-hour duty time — the invoice then stays on the plain (calendar) layout. */
function clientBillSummary(client,from,to,deal){
  const d=Number(deal)||0;
  if(!client||!from||!to||from>to||!(d>0))return null;
  const b=clientBillFor(client,d,from,to);
  if(!b.h24)return null;
  const h=b.h24;
  const sameMonth=monthOf(from)===monthOf(to);
  const svcTxt=sameMonth
    ?(round2(h.days)+' of '+daysInMonth(monthOf(from))+' days ('+hrsTxt(h.hours)+')')
    :(round2(h.days)+' duty days ('+hrsTxt(h.hours)+')');
  return {h24:h,bill:b.total,days:h.days,hours:h.hours,svcTxt,sameMonth,
    html:clientDutyHtml(h),text:clientDutyText(h)};
}
function dutySpanTxt(date,time,endDate,endTime){
  let s=date+(time?' '+time:'');
  if(endDate&&(endDate!==date||(endTime&&endTime!==time)))s+=' → '+endDate+(endTime?' '+endTime:'');
  return s;
}
function clientDutyHtml(h){
  const L=[];
  L.push('<b>Duty (24-hour):</b>');
  L.push('&nbsp;&nbsp;• '+esc(dutySpanTxt(h.startDate,h.startTime,h.endDate,h.endTime))
    +(h.people.length?' <i>('+esc(h.people.join(', '))+')</i>':''));
  if(h.subRows&&h.subRows.length){
    h.subRows.forEach(r=>{
      const hrs=round2((rowDaysInRange(r,h.startDate,h.endDate,h.base)||0)*24);
      L.push('&nbsp;&nbsp;• substitute '+esc(r.empName||'')+' '+esc(dutySpanTxt(r.from,r.fromTime,r.to,r.toTime))+' ('+hrsTxt(hrs)+')');
    });
  }
  L.push('Total duty days: <b>'+dayWord(h.days)+'</b> <span style="color:var(--muted);">('+hrsTxt(h.hours)+' ÷ 24)</span><br>');
  L.push('<b>Leave:</b>');
  if(h.leaveRows&&h.leaveRows.length){
    h.leaveRows.forEach(r=>{
      const hrs=round2((rowDaysInRange(r,h.startDate,h.endDate,h.base)||0)*24);
      L.push('&nbsp;&nbsp;• '+esc(dutySpanTxt(r.from,r.fromTime,r.to,r.toTime))+' ('+hrsTxt(hrs)+')');
    });
  }else{
    L.push('&nbsp;&nbsp;• none');
  }
  return L.join('<br>');
}
function clientDutyText(h){
  const lines=[];
  lines.push('Duty (24-hour):');
  lines.push('- '+dutySpanTxt(h.startDate,h.startTime,h.endDate,h.endTime)+(h.people.length?' ('+h.people.join(', ')+')':''));
  lines.push('Total duty days: '+dayWord(h.days)+' ('+hrsTxt(h.hours)+' ÷ 24)');
  lines.push('Leave:');
  if(h.leaveRows&&h.leaveRows.length){
    h.leaveRows.forEach(r=>lines.push('- '+dutySpanTxt(r.from,r.fromTime,r.to,r.toTime)));
  }else lines.push('- none');
  return lines.join('\n');
}
function printInvoice(){
  const card=document.getElementById('invoiceCard');
  if(card.style.display==='none'){toast('Fill the client payment details first — the invoice preview appears automatically.');return;}
  document.body.classList.add('printClient');
  window.print();
  setTimeout(()=>document.body.classList.remove('printClient'),300);
}
function closeInvoice(){document.getElementById('invoiceCard').style.display='none';}
/* ================= WHATSAPP SHARE (invoice / receipt as image) ================= */
/* Clean a phone number for WhatsApp (keep digits only). */
function waDigits(phone){return String(phone||'').replace(/[^0-9]/g,'');}
/* Country code added to numbers saved as 10 digits (India) — wa.me only opens the
   RIGHT chat with the full international number, e.g. 9876543210 → 919876543210. */
const WA_DEFAULT_CC='91';
/* A number in international form: 9876543210 / 098765 43210 / +91 98765 43210 /
   919876543210 all become 919876543210. Empty when no usable number remains. */
function waNumber(phone){
  let p=waDigits(phone);
  if(!p)return '';
  if(p.slice(0,2)==='00')p=p.slice(2);        // 00 international dial-out prefix
  while(p.slice(0,1)==='0')p=p.slice(1);      // 0 trunk prefix (098765 43210)
  if(p.length===10)p=WA_DEFAULT_CC+p;         // local 10-digit mobile → +91…
  return (p.length>=10&&p.length<=13)?p:'';
}
/* WhatsApp click-to-chat link. With a number the chat opens on that exact
   client / employee; without one WhatsApp shows the contact chooser. */
function waLink(phone,text){
  const p=waNumber(phone),t=encodeURIComponent(text||'');
  return p?('https://wa.me/'+p+'?text='+t):('https://api.whatsapp.com/send?text='+t);
}
function openWhatsAppChat(text,phone){window.open(waLink(phone,text),'_blank');}
/* Remember the number typed for a person without a saved one (a substitute, for
   example) — the next invoice / receipt to them fills it in by itself. */
const WA_NUM_KEY='hisabWaNum:';
function rememberWaNumber(name,phone){
  const p=waNumber(phone),k=keyOf(name);
  if(p&&k)setStoreItem(WA_NUM_KEY+k,p);
}
function rememberedWaNumber(name){
  const k=keyOf(name);
  return k?storeItem(WA_NUM_KEY+k):'';
}
/* No saved number? Ask once — type it and the chat still opens on THEM directly;
   skip it and the share sheet / WhatsApp chooser picks the chat instead. */
function askWhatsAppNumber(name,cb){
  dlgCtx={kind:'waPhone',cb,name:String(name||'')};
  document.getElementById('dlgTitle').innerHTML='📲 '+(name?esc(name)+' — ':'')+'WhatsApp number';
  document.getElementById('dlgHint').innerHTML='Their WhatsApp opens straight on their chat with the message already typed — just attach the saved image and send. With or without <b>91</b> in front is both fine.';
  document.getElementById('dlgBody').innerHTML=
    '<div class="field"><label>WhatsApp number (leave empty to pick a chat yourself)</label>'
    +'<input id="waPhoneInp" type="tel" inputmode="numeric" placeholder="e.g. 98765 43210" value="'+esc(rememberedWaNumber(name))+'"></div>'
    +'<div class="actions"><button class="btn green sm" onclick="waPhoneUse()">📲 Open their chat</button>'
    +'<button class="btn ghost sm" onclick="waPhoneSkip()">No number — choose a chat</button>'
    +'<button class="btn ghost sm" onclick="closeDlg()">✕ Cancel</button></div>';
  showDlg();
  setTimeout(()=>{const i=document.getElementById('waPhoneInp');if(i)i.focus();},60);
}
function waPhoneUse(){
  if(!dlgCtx||dlgCtx.kind!=='waPhone')return;
  const cb=dlgCtx.cb,name=dlgCtx.name,n=val('waPhoneInp'),p=waNumber(n);
  if(!p){toast('❌ That number does not look right — check it once (10 digits, with or without 91).');return;}
  rememberWaNumber(name,p);
  closeDlg();cb(p);
}
function waPhoneSkip(){
  if(!dlgCtx||dlgCtx.kind!=='waPhone')return;
  const cb=dlgCtx.cb;closeDlg();cb('');
}
/* ============== RENDER INVOICE / RECEIPT TO AN IMAGE (stamp included) ==============
   html2canvas has no SVG painter: for an inline <svg> it builds a data:image/svg+xml
   copy and draws that as an image. For the round stamp that copy (position / right /
   bottom / transform all stuffed into the root's style, shapes still saying
   stroke="currentColor") makes the browser paint NOTHING — which is why the RECEIVED /
   PAID stamp was missing from every saved image while the print / PDF copy showed it.
   The stamps are therefore painted by hand onto the finished canvas, at exactly the
   place, size, angle and opacity they occupy on screen. */
const STAMP_CSS_PROPS=['color','fill','stroke','stroke-width','stroke-linecap','stroke-linejoin','stroke-dasharray','fill-opacity','stroke-opacity','opacity','font-family','font-size','font-weight','font-style','letter-spacing','text-anchor','paint-order'];
/* A standalone copy of the stamp SVG: no page CSS, no page layout properties, every
   value taken from what the browser itself computed — something it can rasterize. */
function stampSvgDataUri(svg){
  const clone=svg.cloneNode(true);
  const src=[svg].concat(Array.prototype.slice.call(svg.querySelectorAll('*')));
  const dst=[clone].concat(Array.prototype.slice.call(clone.querySelectorAll('*')));
  src.forEach((el,i)=>{
    const cs=getComputedStyle(el),st=[];
    STAMP_CSS_PROPS.forEach(p=>{
      if(i===0&&p==='opacity')return;          // the root's opacity is applied with globalAlpha
      const v=cs.getPropertyValue(p);if(v)st.push(p+':'+v);
    });
    dst[i].removeAttribute('class');
    dst[i].setAttribute('style',st.join(';'));
  });
  const cs=getComputedStyle(svg),r=svg.getBoundingClientRect();
  const vb=svg.viewBox&&svg.viewBox.baseVal?svg.viewBox.baseVal:{};
  const w=parseFloat(cs.width)||vb.width||r.width||200;   // un-rotated size
  const h=parseFloat(cs.height)||vb.height||r.height||200;
  clone.setAttribute('xmlns','http://www.w3.org/2000/svg');
  clone.setAttribute('width',String(w));
  clone.setAttribute('height',String(h));
  return 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(clone));
}
/* The angle an element is rotated by, in degrees (from its computed transform) */
function rotationDegrees(cs){
  const t=String(cs.transform||cs.webkitTransform||'');
  const m=t.match(/matrix\(([^)]*)\)/);
  if(!m)return 0;
  const p=m[1].split(',').map(Number);
  return Math.atan2(p[1],p[0])*180/Math.PI;
}
function loadStampImage(uri){
  return new Promise((res,rej)=>{const img=new Image();img.onload=()=>res(img);img.onerror=()=>rej(new Error('stamp'));img.src=uri;});
}
/* Paint every stamp inside `node` onto the canvas html2canvas produced. A default
   transform-origin rotates an element about its centre, so the rotated box measured
   on screen is centred on the un-rotated stamp — which is where this draws it.
   Returns how many stamps were painted; one that cannot be painted is skipped. */
async function paintStamps(node,canvas){
  const stamps=Array.prototype.slice.call(node.querySelectorAll('svg.stamp'));
  if(!stamps.length)return 0;
  const nr=node.getBoundingClientRect();
  if(!nr.width||!nr.height)return 0;
  const ctx=canvas.getContext('2d');
  if(!ctx)return 0;
  const kx=canvas.width/nr.width,ky=canvas.height/nr.height;
  let done=0;
  for(let i=0;i<stamps.length;i++){
    const svg=stamps[i],r=svg.getBoundingClientRect();
    if(!r.width||!r.height)continue;
    const cs=getComputedStyle(svg);
    const vb=svg.viewBox&&svg.viewBox.baseVal?svg.viewBox.baseVal:{};
    const w=parseFloat(cs.width)||vb.width||r.width;      // un-rotated size
    const h=parseFloat(cs.height)||vb.height||r.height;
    let img;
    try{img=await loadStampImage(stampSvgDataUri(svg));}catch(e){continue;}
    const cx=(r.left+r.width/2-nr.left)*kx,cy=(r.top+r.height/2-nr.top)*ky;
    ctx.save();
    ctx.setTransform(1,0,0,1,0,0);            // html2canvas leaves its own scale/offset on the context
    ctx.globalAlpha=Math.max(0,Math.min(1,parseFloat(cs.opacity)||1));
    ctx.translate(cx,cy);
    ctx.rotate(rotationDegrees(cs)*Math.PI/180);
    ctx.drawImage(img,-w*kx/2,-h*ky/2,w*kx,h*ky);
    ctx.restore();
    done++;
  }
  return done;
}
/* Render an element (invoice / receipt) to a PNG image — the stamp included. */
async function renderNodeToBlob(nodeId){
  const node=document.getElementById(nodeId);
  if(!node)throw new Error('not ready');
  if(!window.html2canvas)throw new Error(window._h2cFailed?'noload':'loading');
  const canvas=await window.html2canvas(node,{scale:2,backgroundColor:'#ffffff',useCORS:true});
  try{await paintStamps(node,canvas);}catch(e){/* the invoice itself still saves */}
  const blob=await new Promise(res=>canvas.toBlob(res,'image/png'));
  if(!blob)throw new Error('render failed');
  return blob;
}
/* Download a blob as a file (invoice / receipt image). */
function downloadBlob(blob,filename){
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);a.download=filename;a.click();
  setTimeout(()=>{try{URL.revokeObjectURL(a.href);}catch(e){}},5000);
}
/* 🖼 Save as image */
async function saveNodeImage(nodeId,filename){
  let blob;
  try{blob=await renderNodeToBlob(nodeId);}
  catch(e){toast(e.message==='not ready'?'Generate the invoice / receipt first.':(e.message==='loading'?'⏳ Image engine still loading — try again in a second.':'❌ Could not prepare the image.'));return;}
  downloadBlob(blob,filename);
  toast('🖼 Image saved: '+filename);
}
function saveInvoiceImage(){
  if(document.getElementById('invoiceCard').style.display==='none'){toast('Generate the invoice first (🧾 Generate invoice).');return;}
  const no=String(document.getElementById('invNo').textContent).replace(/[^A-Za-z0-9-]/g,'');
  saveNodeImage('invoicePrintArea','Invoice-'+no+'.png');
}
function savePayInvoiceImage(){
  if(!payImageReady())return;
  if(!payInvData||document.getElementById('payInvCard').style.display==='none'){toast('Generate the payment receipt first.');return;}
  const no=String(payInvData.no).replace(/[^A-Za-z0-9-]/g,'');
  saveNodeImage('payInvoicePrintArea','Salary-receipt-'+no+'.png');
}
/* Can this browser put a FILE into the share sheet? (Android Chrome / iPhone
   Safari yes, most desktops no.) Never throws — false on anything unexpected. */
function canShareFile(file){
  try{return !!(navigator.canShare&&navigator.canShare({files:[file]}));}catch(e){return false;}
}
/* Hand a file to the device's share sheet with the message as its caption.
   Resolves 'shared' (sent somewhere), 'cancelled' (sheet closed) or
   'unsupported' (no file sharing here — caller falls back to the chat link). */
function shareFileToApps(file,text){
  return new Promise(res=>{
    let p;
    try{p=navigator.share({files:[file],text});}
    catch(e){res('unsupported');return;}
    if(!p||typeof p.then!=='function'){res('unsupported');return;}
    p.then(()=>res('shared'),err=>res(err&&err.name==='AbortError'?'cancelled':'unsupported'));
  });
}
/* 📲 Send on WhatsApp. WhatsApp's click-to-chat link (wa.me/…?text=) carries
   TEXT ONLY — no picture can be attached through it. So on phones that can
   share files (Android Chrome, iPhone Safari) the app opens the device's share
   sheet with the invoice / receipt image ALREADY ATTACHED and the message as
   the caption under it: pick WhatsApp → the person → press Send. A copy of the
   image is saved to the device as usual, and nothing is sent until Send is
   pressed. Devices without file sharing (desktop, old browsers) keep the other
   way: image saved, then WhatsApp opens DIRECTLY on the client's / employee's /
   substitute's chat with the message already typed. No saved number there? The
   app asks for one on the spot — type it and their chat still opens by itself —
   or skip to go through the WhatsApp chooser. */
async function sendNodeOnWhatsApp(nodeId,text,phone,filename,askName){
  let blob;
  try{blob=await renderNodeToBlob(nodeId);}
  catch(e){toast(e.message==='not ready'?'Generate the invoice / receipt first.':(e.message==='loading'?'⏳ Image engine still loading — try again in a second.':'❌ Could not prepare the image.'));return;}
  let saved=false;
  const saveCopy=()=>{if(!saved){downloadBlob(blob,filename);saved=true;}};
  let file=null;
  try{file=new File([blob],filename,{type:'image/png'});}catch(e){}
  if(file&&canShareFile(file)){
    saveCopy();                               // copy saved to the device first
    const outcome=await shareFileToApps(file,text);
    if(outcome==='shared'){
      toast('✅ Image attached with the message — pick WhatsApp'+(askName?' → '+askName:'')+', then press Send. A copy is saved in Downloads.');
      return;
    }
    if(outcome==='cancelled')return;          // share sheet closed by the user
    /* 'unsupported' → fall through to the chat link below */
  }
  if(waNumber(phone)){
    saveCopy();                               // image saved, ready to attach
    openWhatsAppChat(text,phone);             // straight to their WhatsApp chat
    toast('✅ Image saved — attach it in the chat that just opened');
    return;
  }
  askWhatsAppNumber(askName,chosen=>{
    if(waNumber(chosen)){
      saveCopy();                             // image saved, ready to attach
      openWhatsAppChat(text,chosen);          // straight to their WhatsApp chat
      toast('✅ Image saved — attach it in the chat that just opened');
      return;
    }
    saveCopy();
    openWhatsAppChat(text+'\n\n(Number not saved — you can type it next)',''); // WhatsApp chooser — pick any chat
  });
}
/* Client invoice → WhatsApp image. Number: the field, else the number remembered
   on the client's most recent receipt, else the client phone saved on the
   employee's row — the chat then opens directly on the client. */
async function shareInvoiceWhatsApp(){
  if(document.getElementById('invoiceCard').style.display==='none'){toast('Generate the invoice first (🧾 Generate invoice).');return;}
  const client=document.getElementById('invClient').textContent;
  const no=document.getElementById('invNo').textContent;
  const date=document.getElementById('invDate').textContent;
  const amt=document.getElementById('invTotal').textContent;
  const mode=document.getElementById('invMode').textContent;
  let phone=val('rPhone');
  if(!phone){
    const k=String(client||'').trim().toLowerCase();
    const prev=DB.receipts.filter(r=>r.client&&String(r.client).trim().toLowerCase()===k).slice(-1)[0];
    if(prev&&prev.clientPhone)phone=prev.clientPhone;
    if(!phone){
      const emp=DB.employees.find(e=>e.client&&String(e.client).trim().toLowerCase()===k&&waNumber(e.clientPhone));
      if(emp&&emp.clientPhone)phone=emp.clientPhone;
    }
  }
  const text='🧾 Invoice '+no+' — Ardas Caretaker Manager\n'
    +'Client: '+client+'\nDate: '+date+'\n'
    +'Amount received: '+amt+(mode&&mode!=='—'?' ('+mode+')':'')+'\n\n'
    +'Invoice image attached. Thank you! 🙏';
  await sendNodeOnWhatsApp('invoicePrintArea',text,phone,'Invoice-'+String(no).replace(/[^A-Za-z0-9-]/g,'')+'.png',client?client+' (client)':'');
}
function saveReceipt(){
  const rec={id:uid(),client:val('rClient'),date:val('rDate'),amount:val('rAmt'),empName:val('rEmpSel'),mode:val('rMode'),clientAddress:val('rAddr'),clientPhone:val('rPhone'),dealAmount:val('rDeal'),invoiceNo:invoiceNoOverride||nextInvoiceNo(),periodFrom:val('rFrom'),periodTo:val('rTo'),savedAt:new Date().toLocaleString()};
  if(rec.periodFrom&&rec.periodTo&&rec.periodFrom>rec.periodTo){flash('rMsg','Service period From must be before (or same as) the To date.',false);return;}
  if(!anyFilled([rec.client,rec.date,rec.amount,rec.empName,rec.mode,rec.clientAddress,rec.dealAmount])){flash('rMsg','Fill at least one field.',false);return;}
  if(rec.amount&&!rec.date)rec.date=todayStr();
  /* a 24-hour duty period is stored with the receipt, so the saved sheet explains
     itself and the invoice can be re-printed with the same duty block */
  const bill=clientBillSummary(rec.client,rec.periodFrom,rec.periodTo,Number(rec.dealAmount)||0);
  if(bill){
    rec.serviceDays=round2(bill.days);rec.serviceHours=round2(bill.hours);
    rec.billAmount=bill.bill;rec.balance=round2(bill.bill-Number(rec.amount||0));
    rec.summary=bill.text;
  }
  DB.receipts.push(rec);persist();flash('rMsg','Client payment saved — invoice '+rec.invoiceNo+'.');
  sendRecord('ClientReceipts',rec);
  clear('rClient','rAddr','rPhone','rDate','rAmt','rDeal','rFrom','rTo','rEmpSel','rMode');invoiceNoOverride='';
  closeInvoice();renderAll();
}
/* Re-open a saved receipt's invoice from All Records (data as stored in the sheet) */
function openInvoiceFromRecord(id){
  const r=DB.receipts.find(x=>x.id===id);if(!r)return;
  document.querySelectorAll('nav button').forEach(x=>x.classList.toggle('active',x.dataset.tab==='money'));
  document.querySelectorAll('.tab').forEach(t=>t.classList.toggle('active',t.id==='tab-money'));
  document.getElementById('rClient').value=r.client||'';
  document.getElementById('rAddr').value=r.clientAddress||'';
  document.getElementById('rPhone').value=r.clientPhone||'';
  document.getElementById('rDate').value=r.date||'';
  document.getElementById('rAmt').value=r.amount||'';
  document.getElementById('rDeal').value=r.dealAmount||lastDealForClient(r.client)||'';
  document.getElementById('rFrom').value=r.periodFrom||'';
  document.getElementById('rTo').value=r.periodTo||'';
  setSelectValue(document.getElementById('rEmpSel'),r.empName||'');
  setSelectValue(document.getElementById('rMode'),r.mode||'');
  invoiceNoOverride=r.invoiceNo||'';
  updateInvoicePreview(true);
  /* a receipt saved with a 24-hour bill is re-printed with the numbers it was
     saved with (the duty block above is recomputed, the money is not) */
  if(r.billAmount!==undefined&&String(r.billAmount).trim()!==''){
    const bill=Number(r.billAmount)||0,diff=round2(bill-Number(r.amount||0));
    const billEl=document.getElementById('invBillAmt');
    if(billEl)billEl.textContent=fmt(bill);
    const balRow=document.getElementById('invBalRow');
    if(balRow&&diff!==0){
      balRow.style.display='';
      document.getElementById('invBalLabel').textContent=diff>0?'Balance due':'Advance / overpayment';
      const bal=document.getElementById('invBal');
      bal.textContent=fmt(Math.abs(diff));
      bal.className='right money '+(diff>0?'neg':'pos');
    }
  }
  refreshInvStatus();
  document.getElementById('invoiceCard').scrollIntoView({behavior:'smooth'});
}
function setSelectValue(sel,val){
  if(!val){sel.value='';return;}
  if([...sel.options].some(o=>o.value===val)){sel.value=val;return;}
  const o=document.createElement('option');o.value=val;o.textContent=val;sel.appendChild(o);sel.value=val;
}
function onPaymentEmpChange(){
  const name=val('pEmpSel'),emp=findEmpByName(name);
  document.getElementById('pFrom').value=salaryFromDate(name,emp);
  document.getElementById('pTo').value=todayStr();
}
/* Allocate only payments explicitly assigned to the exact salary period. Partial
   overlaps and legacy/unknown categories cannot safely be split automatically. */
function salaryPaymentType(p){
  const t=String(p.payType||'').trim().toLowerCase();
  if(t==='salary'||t.startsWith('salary -'))return 'salary';
  if(t==='advance')return 'advance';
  if(t==='bonus')return 'bonus';
  return 'review';
}
function salaryPaymentsFor(name,from,to){
  const included=[],review=[];
  DB.payments.filter(p=>p.empName===name).forEach(p=>{
    const a=String(p.periodFrom||''),b=String(p.periodTo||'');
    const valid=/^\d{4}-\d{2}-\d{2}$/.test(a)&&/^\d{4}-\d{2}-\d{2}$/.test(b)&&a<=b;
    const type=salaryPaymentType(p);
    if(!valid){review.push({payment:p,reason:'Missing or invalid salary period'});return;}
    if(b<from||a>to)return;
    if(a!==from||b!==to){review.push({payment:p,reason:'Overlapping salary period — allocation needs review'});return;}
    if(type==='review'){review.push({payment:p,reason:'Other or unknown payment type'});return;}
    included.push(p);
  });
  included.sort((a,b)=>String(a.date||'').localeCompare(String(b.date||'')));
  const total=type=>included.filter(p=>salaryPaymentType(p)===type).reduce((s,p)=>s+Number(p.amount||0),0);
  return {included,review,salaryPaid:total('salary'),advance:total('advance'),bonus:total('bonus')};
}
/* Duty/leave days and the money position of one employee over a period — the same
   rules as the Salary Calculator, read from the columns: Employees.wageType /
   wageAmount, DutyLeave.type / from / to / days, EmployeePayments.amount. */
function salarySummaryFor(name,from,to){
  const emp=findEmpByName(name);
  const wage=Number((emp&&emp.wageAmount)||0),wt=String((emp&&emp.wageType)||'');
  const dutySet=new Set(),leaveSet=new Set();
  DB.dutyLeave.filter(r=>r.empName===name&&(r.type==='duty'||r.type==='substitute'||r.type==='leave')&&overlaps(r,from,to))
    .forEach(r=>{(recordDates(r,from,to)||new Set()).forEach(d=>{(r.type==='leave'?leaveSet:dutySet).add(d);});});
  let windowTxt='',twentyFour='';
  const h24=duty24For(name,emp,from,to,{});
  let dutyPerMonth,dutyDays,leaveDays;
  if(h24){
    /* 24-hour duty → the same hours-based count as the Salary Calculator */
    dutyPerMonth=h24.perMonth;dutyDays=h24.dutyDays;leaveDays=h24.leaveDays;twentyFour=h24.txt;
  }else{
    if(!dutySet.size){
      /* same rule as the Salary Calculator: duty window from the columns */
      const ws=dutyWindowStart(name,emp,from,to),we=dutyWindowEnd(name,emp,to);
      if(ws&&ws<=we){
        for(let d=ws;d<=we;d=addDaysStr(d,1))dutySet.add(d);
        if(ws>from||we<to)windowTxt=' (duty '+ws+' → '+we+')';
      }
    }
    leaveSet.forEach(d=>dutySet.delete(d));
    dutyPerMonth=groupByMonth(dutySet);dutyDays=dutySet.size;leaveDays=leaveSet.size;
  }
  let salary=0;const parts=[];
  Object.keys(dutyPerMonth).sort().forEach(ym=>{
    if(wt==='monthly'){const p=Math.round(wage/daysInMonth(ym)*dutyPerMonth[ym]);salary+=p;parts.push('₹'+wage.toLocaleString('en-IN')+' ÷ '+daysInMonth(ym)+' × '+round2(dutyPerMonth[ym]));}
    else if(wt==='daily'){const p=Math.round(wage*dutyPerMonth[ym]);salary+=p;parts.push('₹'+wage.toLocaleString('en-IN')+' × '+round2(dutyPerMonth[ym]));}
  });
  const payments=salaryPaymentsFor(name,from,to);
  const paid=payments.salaryPaid+payments.advance;
  return {emp,wage,wt,dutyDays,leaveDays,salary,paid,bal:salary-paid,payments,rule:parts.join(' + '),windowTxt,twentyFour};
}
/* Duty/leave/salary summary for a Money-Entry employee payment — the same rules as
   salarySummaryFor. Shared by savePayment() and the receipt preview, so the preview
   and the saved (re-printable) receipt always show the same numbers. */
function moneyPaymentSummary(empName,from,to,amount,payType){
  if(!(empName&&from&&to))return {summary:'',balance:null,salary:null};
  const sm=salarySummaryFor(empName,from,to);
  const amt=Number(amount||0),type=salaryPaymentType({payType}),deduct=(type==='salary'||type==='advance')?amt:0,after=sm.bal-deduct;
  const typeLine=(payType&&!/^salary/i.test(payType))?('Payment type: '+payType+'\n'):'';
  const summary=typeLine+'Duty '+dayWord(sm.dutyDays)+' • Leave '+dayWord(sm.leaveDays)
    +'\nPeriod '+from+' → '+to+sm.windowTxt
    +(sm.wage?('\nSalary '+fmt(sm.salary)+(sm.rule?' ('+sm.rule+')':'')):'')
    +'\nSalary / advance paid '+fmt(sm.paid+deduct)+' • Balance '+fmt(Math.abs(after))+(after<0?' advance':'')
    +(type==='bonus'?'\nBonus earned and paid '+fmt(amt):type==='review'?'\nPayment type requires review; not deducted.':'')
    +(sm.payments.review.length?'\nWarning: '+sm.payments.review.length+' existing payment(s) require review.':'');
  return {summary,balance:after,salary:sm.wage?sm.salary:null};
}
function savePayment(){
  const rec={id:uid(),empName:val('pEmpSel'),date:todayStr(),amount:val('pAmt'),payType:val('pType'),mode:val('pMode'),periodFrom:val('pFrom'),periodTo:val('pTo'),savedAt:new Date().toLocaleString()};
  if(rec.periodFrom&&rec.periodTo&&rec.periodFrom>rec.periodTo){flash('pMsg','Salary period From date must be before the To date.',false);return;}
  if(!anyFilled([rec.empName,rec.amount,rec.payType,rec.mode,rec.periodFrom,rec.periodTo])){flash('pMsg','Fill at least one field.',false);return;}
  /* the Sheet has summary + balance + receipt-number columns — fill them like the
     Salary Calculator, so the tab explains itself without opening the app. A receipt
     previewed just above keeps its number; otherwise take the next free one. */
  const sm=moneyPaymentSummary(rec.empName,rec.periodFrom,rec.periodTo,rec.amount,rec.payType);
  if(sm.summary){rec.summary=sm.summary;rec.balance=sm.balance;}
  let no=payInvNoOverrideMoney||nextPayInvoiceNo();
  const used=new Set(DB.payments.map(r=>String(r.invoiceNo||'')));
  while(used.has(no))no=nextPayNoAfter(no);
  rec.invoiceNo=no;
  DB.payments.push(rec);persist();
  if(payInvImg)savePayImg(rec.id,payInvImg);            // form or preview — either way it is kept
  flash('pMsg','Employee payment saved — receipt '+rec.invoiceNo+(payInvImg?' with its screenshot':'')+'.');
  payInvNoOverrideMoney='';
  if(payInvSource==='money')closePayInvoice();
  payInvImg='';moneyImgPending=false;
  document.getElementById('piImg').value='';
  document.getElementById('pImgClear').style.display='none';
  document.getElementById('pImgHint').style.display='none';
  sendRecord('EmployeePayments',rec);
  clear('pEmpSel','pFrom','pTo','pAmt','pType','pMode','pImg');renderAll();
}
function saveExpense(){
  const rec={id:uid(),item:val('xItem'),date:val('xDate'),amount:val('xAmt'),savedAt:new Date().toLocaleString()};
  if(!anyFilled([rec.item,rec.date,rec.amount])){flash('xMsg','Fill at least one field.',false);return;}
  if(rec.amount&&!rec.date)rec.date=todayStr();
  DB.expenses.push(rec);persist();flash('xMsg','Expense saved.');
  sendRecord('Expenses',rec);
  clear('xItem','xDate','xAmt');renderAll();
}
