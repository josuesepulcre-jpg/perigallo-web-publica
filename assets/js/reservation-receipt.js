(function(){
 'use strict';
 const byId=id=>document.getElementById(id);
 const money=new Intl.NumberFormat('es-ES',{style:'currency',currency:'EUR'});
 const methods={cash:'Efectivo',card_present:'Tarjeta presencial',bank_transfer:'Transferencia',other:'Otro método'};
 function showReceipt(r){
  const [day,time]=r.paid_at.split(' ');
  byId('date').dateTime=day+'T'+time;
  byId('date').textContent=day.split('-').reverse().join('/')+' · '+time.slice(0,5);
  const purpose=r.method==='cash'&&({deposit:'Señal',advance:'Adelanto'})[r.cash_purpose];
  byId('method').textContent=methods[r.method]+(purpose?' · '+purpose:'');
  byId('event').textContent=r.event_title;
  byId('reference').textContent='#'+r.reference;
  byId('holder').textContent=r.name;
  byId('test').hidden=!r.is_test;
  byId('amount').textContent=money.format(r.amount_cents/100);
  byId('total').textContent=money.format(r.total_cents/100);
  byId('paid').textContent=money.format(r.paid_cents/100);
  byId('refunded').textContent=money.format(r.refunded_cents/100);
  byId('refund-row').hidden=!r.refunded_cents;
  const closed={cancelled:'Reserva cancelada',expired:'Reserva caducada'}[r.occupancy_status];
  byId('closed').hidden=!closed;
  byId('closed').textContent=closed||'';
  byId('pending-row').hidden=!!closed;
  byId('pending').textContent=money.format(r.outstanding_cents/100);
  byId('status').hidden=true;
  byId('receipt').hidden=false;
  byId('print').hidden=false;
  byId('print').onclick=()=>window.print();
 }
 async function load(){
  const token=location.hash.slice(1);
  const unavailable='Este enlace no es válido. Pide a Perigallo un nuevo justificante.';
  if(!/^[1-9]\d{0,18}-[A-Za-z0-9_-]{43}$/.test(token)){
   byId('status').textContent=unavailable;
   return;
  }
  try{
   const response=await fetch('/api/reservation-receipt',{
    credentials:'omit',cache:'no-store',headers:{'X-Receipt-Token':token}
   });
   if(response.status===404){byId('status').textContent=unavailable;return;}
   if(!response.ok)throw Error();
   showReceipt((await response.json()).receipt);
  }catch{
   byId('status').textContent='No hemos podido consultar el pago. Vuelve a abrir el enlace en unos minutos.';
  }
 }
 window.addEventListener('hashchange',()=>location.reload());
 load();
})();
