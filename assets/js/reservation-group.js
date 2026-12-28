(function(){
 'use strict';
 const el=id=>document.getElementById(id);
 const money=cents=>(cents/100).toLocaleString('es-ES',{minimumFractionDigits:2,maximumFractionDigits:2,useGrouping:'always'})+' €';
 const returning=new URLSearchParams(location.search).get('volver')==='1';
 function stored(key){try{return sessionStorage.getItem(key)||'';}catch{return '';}}
 function store(key,value){try{sessionStorage.setItem(key,value);}catch{/* The shared link still works without storage. */}}
 const token=location.hash.slice(1)||(returning?stored('pg-group-return'):'');
 if(!/^[a-f0-9]{64}$/.test(token)){
  el('intro-status').textContent='Abre el enlace completo que has recibido por WhatsApp. Si ya pagaste, comprueba el saldo antes de repetir el pago.';
  return;
 }
 if(returning)history.replaceState(null,'',location.pathname+'#'+token);
 const storageKey='pg-group-'+token;
 let requestId=stored(storageKey),state=null,timer,seq=0,busy=false;
 const newKey=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');

 async function request(body){
  const headers={'X-Group-Token':token};
  if(requestId)headers['X-Group-Request']=requestId;
  if(body)headers['Content-Type']='application/json';
  const ctrl=new AbortController(),timeout=setTimeout(()=>ctrl.abort(),16000);
  try{
   const r=await fetch('/api/reservation-group'+(body?'/start':''),{
    method:body?'POST':'GET',headers,body:body?JSON.stringify(body):undefined,signal:ctrl.signal,credentials:'omit',cache:'no-store'
   });
   const d=await r.json();
   if(!r.ok)throw Object.assign(new Error(d.error||'No se pudo consultar el saldo.'),{http:r.status});
   return d;
  }finally{clearTimeout(timeout);}
 }
 function amount(){
  const raw=el('sum').value.trim();
  if(!/^\d{1,8}(?:[.,]\d{1,2})?$/.test(raw))return 0;
  const [whole,fraction='']=raw.split(/[.,]/);
  return Number(whole)*100+Number(fraction.padEnd(2,'0'));
 }
 function update(){
  const n=amount();
  el('submit').textContent=busy?'Abriendo Redsys…':n?'Pagar '+money(n)+' con tarjeta':'Pagar con tarjeta';
  el('submit').disabled=el('resume').disabled=busy||!el('offline').hidden;
  el('payer').disabled=el('sum').disabled=el('share').disabled=el('rest').disabled=busy;
 }
 function fill(n){el('sum').value=(n/100).toFixed(2).replace('.',',');el('error').hidden=true;update();}
 function text(id,value){if(el(id).textContent!==value)el(id).textContent=value;}
 function draw(d){
  state=d;
  el('intro-status').hidden=true;el('group').hidden=false;
  el('offline').hidden=true;
  text('event',d.event_title);
  const date=d.starts_at&&Number.isFinite(Date.parse(d.starts_at.replace(' ','T')+'Z'))?new Intl.DateTimeFormat('es-ES',{dateStyle:'medium',timeStyle:'short',timeZone:'UTC'}).format(new Date(d.starts_at.replace(' ','T')+'Z'))+' · ':'';
  text('when',date+d.places+(d.places===1?' persona':' personas'));
  text('paid',money(d.paid_cents));text('balance',money(d.outstanding_cents));text('total',money(d.total_cents));
  el('progress').max=Math.max(1,d.total_cents);el('progress').value=d.paid_cents;
  const free=d.available_cents, mine=d.mine;
  const hold=[];
  if(d.processing_cents)hold.push(money(d.processing_cents)+' en proceso');
  if(d.fixed_cents)hold.push(money(d.fixed_cents)+' en enlaces individuales');
  el('hold').hidden=!hold.length||d.closed;
  text('hold',hold.concat('Disponible para el grupo '+money(free)).join(' · '));
  const rows=d.payments.slice();
  if(d.other_cents)rows.push({payer_alias:'Otros pagos y ajustes',amount_cents:d.other_cents});
  el('empty').hidden=!!rows.length;
  el('list').replaceChildren(...rows.map(p=>{
   const li=document.createElement('li'),who=document.createElement('span'),value=document.createElement('strong');
   who.textContent=p.payer_alias;value.textContent=money(p.amount_cents);li.append(who,value);return li;
  }));
  const processing=mine?.status==='processing',confirmed=mine?.status==='paid';
  const showForm=free>0&&!processing&&!confirmed;
  el('pay').hidden=!showForm;el('result').hidden=showForm;
  el('resume').hidden=!mine?.can_resume;
  el('more').hidden=!confirmed||!free;
  text('notice',confirmed&&!d.paused?'Tu pago de '+money(mine.amount_cents)+' está confirmado.':
   mine&&['failed','cancelled'].includes(mine.status)?'El intento anterior no se completó. Si ves un cargo en tu banco, contacta con Perigallo antes de volver a pagar.':'');
  if(processing){
   text('heading','Esperando al banco');
   text('details','Estamos comprobando tu pago de '+money(mine.amount_cents)+'. Si lo has autorizado, espera y no lo repitas. Esta página se actualiza sola.'+(mine.can_resume?' Si saliste sin pagar, puedes retomar el mismo intento.':''));
  }else if(d.paused){
   text('heading','Pago en revisión');text('details','Contacta con Perigallo antes de hacer otra aportación.');
  }else if(d.closed){
   text('heading','Reserva pagada');text('details','El grupo ha cubierto el importe total. ¡Os esperamos en Perigallo!');
  }else if(!free){
   text('heading','Saldo reservado');text('details','El resto está en proceso o reservado en otros enlaces. Actualizaremos el saldo automáticamente.');
  }else if(confirmed){
   text('heading','Gracias por tu aportación');text('details','Al grupo le quedan '+money(d.outstanding_cents)+' por pagar.');
  }
  const share=Math.round(d.total_cents/d.places);
  el('share').hidden=!share||share>=free||d.total_cents%d.places!==0;
  text('share',money(share));
  el('share').onclick=()=>fill(share);
  el('rest').onclick=()=>fill(free);
  text('rest',free===d.outstanding_cents?'Todo lo que queda':'Todo lo disponible');
  update();
 }
 async function load(){
  if(busy)return;
  clearTimeout(timer);
  const version=++seq;
  el('refresh').disabled=true;
  try{
   const d=await request();
   if(version!==seq)return;
   draw(d.group);
   if(!state.closed)timer=setTimeout(load,state.mine?.status==='processing'?4000:15000);
  }catch(e){
   if(version!==seq)return;
   if(e.http===404||e.http===410){
    el('group').hidden=true;el('intro-status').hidden=false;state=null;
    text('intro-status',e.message);
   }else{
    const msg='No hemos podido actualizar el saldo. Si ya has autorizado un pago, espera la confirmación y no lo repitas.';
    if(state){text('offline',msg);el('offline').hidden=false;el('submit').disabled=true;el('resume').disabled=true;}
    else text('intro-status',msg);
    timer=setTimeout(load,7000);
   }
  }finally{if(version===seq)el('refresh').disabled=false;}
 }
 function fail(id,msg){
  el('error').hidden=false;text('error',msg);el(id).focus();
 }
 async function start(resume){
  if(busy||!state||!el('offline').hidden)return;
  const alias=el('payer').value.trim(),raw=el('sum').value.trim();
  if(!resume){
   if(el('pay').hidden)return;
   if(!alias)return fail('payer','Escribe tu nombre o alias.');
   if(!amount())return fail('sum','Indica un importe positivo con un máximo de dos decimales.');
   if(amount()>state.available_cents)return fail('sum','Quedan '+money(state.available_cents)+' disponibles. Revisa el importe.');
   if(!requestId||state.mine)requestId=newKey();
   store(storageKey,requestId);
  }
  busy=true;++seq;clearTimeout(timer);el('error').hidden=true;el('refresh').disabled=true;update();
  try{
   const {payment}=await request({request_id:requestId,resume,alias,amount_euros:raw});
   const url=new URL(payment.url);
   if(!['https://sis.redsys.es','https://sis-t.redsys.es','https://sis-t.redsys.es:25443'].includes(url.origin))throw Error();
   const form=document.createElement('form');
   form.action=url.href;form.method='POST';form.dataset.bank='';
   for(const [name,value] of Object.entries(payment.fields)){
    const input=document.createElement('input');input.type='hidden';input.name=name;input.value=value;form.append(input);
   }
   store('pg-group-return',token);
   document.body.append(form);form.submit();
   timer=setTimeout(reset,16000);
  }catch(e){
   busy=false;
   const msg=e.http?e.message:'Estamos comprobando si se inició tu pago. Si lo autorizaste, no lo repitas.';
   await load();
   if(!el('pay').hidden)fail('sum',msg);
  }
 }
 function reset(){document.querySelectorAll('form[data-bank]').forEach(f=>f.remove());busy=false;load();}
 el('pay').onsubmit=e=>{e.preventDefault();start(false);};
 el('pay').oninput=()=>{el('error').hidden=true;update();};
 el('refresh').onclick=load;
 el('resume').onclick=()=>start(true);
 el('more').onclick=()=>{requestId='';store(storageKey,'');el('pay').reset();el('error').hidden=true;load();};
 window.addEventListener('pageshow',e=>{if(e.persisted)reset();});
 window.addEventListener('hashchange',()=>location.reload());
 document.addEventListener('visibilitychange',()=>{if(document.hidden)clearTimeout(timer);else if(!busy)load();});
 load();
})();
