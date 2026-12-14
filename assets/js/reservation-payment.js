(function(){
 'use strict';
 const token=new URLSearchParams(location.search).get('token')||'';
 const button=document.querySelector('[data-payment-start]');
 const status=document.querySelector('[data-payment-status]');
 const title=document.querySelector('[data-payment-title]');
 const money=v=>new Intl.NumberFormat('es-ES',{style:'currency',currency:'EUR'}).format(Number(v)/100);
 let busy=false, timer, version=0;

 async function request(path,method='GET'){
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),15000);
  try{
   const r=await fetch('/api/reservation-payment-links/'+encodeURIComponent(token)+path,{
    method,credentials:'omit',cache:'no-store',signal:controller.signal
   });
   const d=await r.json();
   if(!r.ok)throw Object.assign(new Error(d.error||'No se pudo consultar el pago.'),{http:r.status});
   return d;
  }finally{clearTimeout(timeout);}
 }

 function show(d){
  const resume=d.status==='processing'&&d.can_resume;
  title.textContent=d.status==='paid'?'Pago confirmado':'Tu reserva en Perigallo';
  document.querySelector('[data-payment-event]').textContent=d.event_title;
  document.querySelector('[data-payment-reference]').textContent='Reserva #'+d.reference;
  document.querySelector('[data-payment-amount]').textContent=money(d.amount_cents);
  const message={
   pending:d.retry?'El intento anterior no se completó. Puedes usar este mismo enlace. Si el banco rechazó la tarjeta, utiliza otra.':'Puedes volver a este enlace hasta completar el pago.',
   processing:resume?'Si saliste sin pagar, puedes retomar el pago. Si ya lo autorizaste o lo ves pendiente en tu banco, espera la confirmación y no lo repitas.':'Estamos esperando la confirmación de Redsys sobre el intento anterior. Esta página se actualizará sola. Si ya has pagado, no repitas el pago.',
   paid:'Este pago ya está registrado en tu reserva. No tienes que hacer nada más.',
   expired:'Este enlace ha caducado. Contacta con Perigallo si necesitas ayuda.',
   cancelled:'Este enlace se ha cancelado. Contacta con Perigallo si necesitas ayuda.',
   failed:'No se pudo confirmar el pago. Contacta con Perigallo antes de volver a pagar.'
  }[d.status];
  if(status.textContent!==message)status.textContent=message||'Estamos comprobando tu pago.';
  button.hidden=d.status!=='pending'&&!resume;
  button.textContent=resume?'Retomar pago':d.retry?'Reintentar pago':'Pagar '+money(d.amount_cents)+' con tarjeta';
  button.disabled=false;
  if(d.status==='processing')timer=setTimeout(load,5000);
 }

 async function load(){
  if(busy)return;
  clearTimeout(timer);
  const seq=++version;
  if(!/^[A-Za-z0-9_-]{30,96}$/.test(token)){
   title.textContent='Revisa tu enlace de pago';
   status.textContent='El enlace de pago no es válido.';
   return;
  }
  try{
   const {link}=await request('');
   if(seq===version)show(link);
  }catch(e){
   if(seq!==version)return;
   button.hidden=true;
   if(e.http===404){
    title.textContent='Revisa tu enlace de pago';
    status.textContent=e.message;
   }else{
    status.textContent='No hemos podido comprobar el estado del pago. Volveremos a intentarlo en unos segundos.';
    timer=setTimeout(load,5000);
   }
  }
 }

 button.onclick=async()=>{
  if(busy||button.hidden)return;
  busy=true;
  const seq=++version;
  clearTimeout(timer);
  button.disabled=true;
  status.textContent='Abriendo la pasarela segura…';
  try{
   const {payment}=await request('/start','POST');
   if(seq!==version)return;
   const url=new URL(payment.url);
   if(url.protocol!=='https:'||!['sis.redsys.es','sis-t.redsys.es'].includes(url.hostname))throw Error();
   const form=document.createElement('form');
   form.dataset.redsys='';
   form.method='POST';
   form.action=url.href;
   Object.entries(payment.fields).forEach(([name,value])=>{
    const input=document.createElement('input');
    input.type='hidden';input.name=name;input.value=value;form.append(input);
   });
   document.body.append(form);
   form.submit();
   // A blocked navigation can leave this same document on screen.
   timer=setTimeout(reset,15000);
  }catch(e){
   if(seq!==version)return;
   busy=false;
   button.hidden=true;
   status.textContent=e.http?e.message:'No se pudo abrir Redsys. Vamos a comprobar el estado del pago.';
   timer=setTimeout(load,e.http===409?1000:4000);
  }
 };

 function reset(){
  busy=false;
  button.hidden=true;
  document.querySelectorAll('form[data-redsys]').forEach(form=>form.remove());
  load();
 }
 window.addEventListener('pageshow',event=>{if(event.persisted)reset();});
 window.addEventListener('online',load);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)load();});
 load();
})();
