(function(){
'use strict';
var money=v=>new Intl.NumberFormat('es-ES',{style:'currency',currency:'EUR'}).format(Number(v||0)/100);
var esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
var economic={pending:'Pendiente de pago',partial:'Parcialmente pagada',paid:'Pagada',partially_refunded:'Devolución parcial',refunded:'Reembolsada'};
var occupancy={confirmed:'Confirmada',pending:'Por confirmar',expired:'Caducada',cancelled:'Cancelada'};
var methods={cash:'Efectivo',card_present:'Tarjeta presencial',card_online:'Tarjeta online',bank_transfer:'Transferencia',other:'Otro método'};
var linkStates={pending:'Pendiente',processing:'Pago en curso',paid:'Pagado',failed:'No completado',cancelled:'Cancelado',expired:'Caducado'};
function childMenus(o){
 var n=Number(o.child_quantity);
 return n>0?'<small>'+n+(n===1?' menú infantil':' menús infantiles')+'</small>':'';
}
function invitation(o){return o.economic_status==='paid'&&Number(o.total_cents)===0;}
function pill(o){
 if(o.occupancy_status==='cancelled')return '<span class="reservation-badge" data-state="cancelled">Cancelada</span>';
 return '<span class="reservation-badge" data-state="'+esc(o.economic_status)+'">'+esc(invitation(o)?'Invitación':economic[o.economic_status]||'Pendiente')+'</span>';
}
function deliveryActivity(h){
 if(h.action!=='payment_link_delivery')return '';
 try{return JSON.parse(h.context_json).sent?'Enlace marcado como enviado':'Marca de envío retirada';}
 catch{return 'Cambio en el envío del enlace';}
}
function manualDeliveryNote(order,key){
 var link=order.payment_link_deliveries?.find(item=>item.key===key);
 return link?.source==='manual'?'<small>Envío confirmado manualmente · '+esc(link.sent_at)+'</small>':'';
}
function cancellationNote(history){
 var entry=history.find(h=>h.action==='reservation_cancelled');
 if(!entry?.context_json)return '';
 try{
  var reason=JSON.parse(entry.context_json)?.reason;
  return reason?'<p class="reservation-processing reservation-cancel-summary"><strong>Motivo de la cancelación</strong> · '+esc(reason)+'</p>':'';
 }catch{return '';}
}
function canCancel(o){return ['confirmed','pending'].includes(o.occupancy_status);}
function openAction(o){
 return '<button type="button" class="text-action" data-reservation-open="'+Number(o.id)+'">Ver reserva y pagos</button>';
}
function actions(o,secondaryOnly=false){
 var id=Number(o.id),cancelled=o.occupancy_status==='cancelled';
 return '<div class="admin-order-actions">'+
  (!secondaryOnly&&!cancelled&&o.reminder_link_ids?.length?'<span class="reservation-badge" data-state="pending">Recordatorio de WhatsApp listo</span>':'')+
  (secondaryOnly?'':openAction(o))+
  (cancelled?'':'<button type="button" class="text-action" data-reservation-edit="'+id+'">Editar menús y precios</button>')+
  (canCancel(o)?'<button type="button" class="text-action" data-reservation-cancel="'+id+'">Cancelar reserva</button>':'')+'</div>';
}
function table(rows){if(!rows.length)return '<div class="admin-empty"><strong>No hay reservas con estos filtros.</strong></div>';return '<div class="reservation-table-wrap"><table class="reservation-table"><thead><tr>'+['Cliente','Referencia','Personas','Total','Pagado','Pendiente','Estado','Acciones'].map(s=>'<th>'+s+'</th>').join('')+'</tr></thead><tbody>'+rows.map(o=>'<tr>'+[
 '<strong>'+esc(o.name)+'</strong><small>'+esc(o.phone)+'</small>',esc(o.redsys_order)+(o.reservation_time?'<small>Hora · '+esc(o.reservation_time)+'</small>':''),Number(o.ticket_quantity)+childMenus(o),money(o.total_cents),money(o.paid_cents),'<strong class="reservation-pending">'+money(o.outstanding_cents)+'</strong>',pill(o)+'<small>'+esc(occupancy[o.occupancy_status])+'</small>',actions(o)
 ].map((v,i)=>'<td data-label="'+['Cliente','Referencia','Personas','Total','Pagado','Pendiente','Estado','Acciones'][i]+'">'+v+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';}
function summaryCard([label,value,note]){
 return '<article><span>'+label+'</span><strong>'+value+'</strong><small>'+note+'</small></article>';
}
function committedOrdersForEvent(orders,h){
 return orders.filter(o=>!Number(o.is_test)&&(o.is_reservation
  ?!['cancelled','expired'].includes(o.occupancy_status)
  :h.isSoldOrder(o)||h.isPendingReservation(o)));
}
function summaryBreakdown(cards){
 return '<details class="sales-breakdown"><summary>Desglose de cobros y reservas</summary><div>'+cards.map(summaryCard).join('')+'</div></details>';
}
function summary(orders,h,event){
 var real=orders.filter(o=>!Number(o.is_test)),res=real.filter(o=>o.is_reservation),old=real.filter(o=>!o.is_reservation),legacyPaid=old.filter(o=>!h.isClosedOrder(o)&&(o.payment_status==='paid'||o.status==='paid'));
 var committedOrders=committedOrdersForEvent(orders,h);
 var active=committedOrders.filter(o=>o.is_reservation),committed=committedOrders.filter(o=>!o.is_reservation),sum=(a,k)=>a.reduce((n,o)=>n+Number(o[k]||0),0);
 var seats=sum(committedOrders,'ticket_quantity');
 var children=sum(committedOrders,'child_quantity');
 var adults=seats-children;
 var breakdown=adults+(adults===1?' adulto':' adultos')+' · '+children+(children===1?' niño':' niños');
 var collected=sum(res,'paid_cents')+sum(legacyPaid,'total_cents');
 var by={cash:0,card_online:0,card_present:0,bank_transfer:0,other:0};res.forEach(o=>Object.keys(by).forEach(m=>by[m]+=Number(o.payments_by_method?.[m]||0)));legacyPaid.forEach(o=>by[o.sales_channel==='cash'?'cash':'card_online']+=Number(o.total_cents));
 var pending=old.filter(o=>h.isPendingReservation(o)||h.isDoorPaymentPending(o));
 var cards=[['Total comprometido',money(sum(active,'total_cents')+sum(committed,'total_cents')),'Reservas y ventas activas'],['Cobrado neto',money(collected),'Cobros menos devoluciones registradas'],['Pendiente de cobro',money(sum(active,'outstanding_cents')+sum(pending,'total_cents')),'No se contabiliza como ingreso'],['Tarjeta online',money(by.card_online),'Incluye ventas web y enlaces'],['Tarjeta presencial',money(by.card_present),'Cobros registrados de TPV externo'],['Efectivo',money(by.cash),'Saldo de cobros y devoluciones'],['Transferencia y otros',money(by.bank_transfer+by.other),'Movimientos registrados'],['Reservas pendientes',active.filter(o=>o.economic_status==='pending').length,'Sin cobros registrados'],['Reservas parciales',active.filter(o=>o.economic_status==='partial').length,'Con saldo pendiente'],['Reservas pagadas',active.filter(o=>o.economic_status==='paid'&&!invitation(o)).length,'Importe completo recibido']];
 if(event?.slug==='hora-cero-2026'){
  var invited=sum(committedOrders,'invited_quantity');
  var invitedChildren=sum(committedOrders,'invited_child_quantity');
  cards.push(['Adultos',adults,(invited-invitedChildren)+' con invitación'],
   ['Menús infantiles',children,invitedChildren+' con invitación'],
   ['Personas invitadas',invited,'Incluidas en el total']);
 }
 cards.unshift(['Plazas comprometidas',seats,breakdown]);
 var invites=active.filter(invitation).length;
 if(invites&&event?.slug!=='hora-cero-2026')cards.push(['Reservas de invitación',invites,'Sin importe a cobrar']);
 return cards.slice(0,4).map(summaryCard).join('')+summaryBreakdown(cards.slice(4));
}
function whatsAppPhone(phone){
 var value=String(phone||'').trim(),digits=value.replace(/\D/g,'');
 if(digits.startsWith('00'))return digits.slice(2);
 return !value.startsWith('+')&&digits.length===9?'34'+digits:digits;
}
function whatsAppUrl(phone,text,mobile=false){
 var digits=whatsAppPhone(phone);
 return (mobile?'https://wa.me/'+digits+'?text=':'https://web.whatsapp.com/send?phone='+digits+'&text=')+encodeURIComponent(text);
}
function canOpenWhatsApp(phone){return /^[1-9]\d{6,14}$/.test(whatsAppPhone(phone));}
var cashPurposes={deposit:'Señal',advance:'Adelanto'};
function paymentPurpose(payment){
 return payment.method==='cash'&&payment.kind!=='refund'&&Object.hasOwn(cashPurposes,payment.cash_purpose)?cashPurposes[payment.cash_purpose]:'';
}
function paymentLabel(payment){
 var purpose=paymentPurpose(payment);
 return (methods[payment.method]||payment.method)+(purpose?' · '+purpose:'');
}
function receiptMessage(order,payment){
 var date=payment.paid_at.slice(0,10).split('-').reverse().join('/');
 var concept=paymentPurpose(payment)?(payment.cash_purpose==='deposit'?'de la señal en efectivo':'del adelanto en efectivo'):'del pago';
 return 'Hola '+(order.first_name||order.name)+',\n\nTe enviamos el justificante '+concept+' de '+money(payment.amount_cents)+
  ' del '+date+' para tu reserva de «'+order.event_title+'» en Perigallo (ref. '+order.redsys_order+').\n\n'+
  payment.receipt_url+'\n\nGracias,\nEquipo Perigallo';
}
function receiptButton(payment){
 return '<button type="button" class="ticket-btn reservation-receipt-btn" data-res-receipt="'+esc(payment.id)+'" aria-label="Justificante por WhatsApp de '+money(payment.amount_cents)+' del '+esc(payment.paid_at)+'">Justificante por WhatsApp</button>';
}
function paymentRow(payment,withReceipts){
 var state=payment.holded_receipt_status;
 var label={pending:'En cola',processing:'Procesando',verifying:'Comprobando ticket',synced:'Borrador creado',requires_review:'Requiere revisión',unlinked:'Sin ticket vinculado'}[state];
 return '<tr><td>'+esc(payment.paid_at)+'</td><td>'+esc(paymentLabel(payment))+
  (payment.kind==='refund'?' · Devolución':'')+(Number(payment.review_required)?' · Requiere revisión':'')+
  (label?'<small class="reservation-holded" data-holded-status="'+esc(state)+'">Holded · '+esc(label)+'</small>':'')+
  '</td><td class="reservation-number">'+(payment.kind==='refund'?'−':'')+money(payment.amount_cents)+
  '</td><td>'+(payment.payer_alias?'<strong>Grupo · '+esc(payment.payer_alias)+'</strong><br>':'')+esc(payment.reference||'')+(payment.notes?'<small>'+esc(payment.notes)+'</small>':'')+'</td>'+
  (withReceipts?'<td>'+(payment.receipt_url?receiptButton(payment):'')+'</td>':'')+'</tr>';
}
function reminderMessage(o,link){
 return 'Hola, '+(o.first_name||o.name)+'.\n\nTe recordamos que queda pendiente el pago de '+money(link.amount_cents)+
  ' para tu reserva de «'+o.event_title+'» en Perigallo (ref. '+o.redsys_order+').\n\nPuedes usar el mismo enlace.\n'+link.url+
  '\n\nSi ya has pagado o ves la operación pendiente en tu banco, no repitas el pago. Si necesitas ayuda, escríbenos por aquí.\n\nGracias,\nEquipo Perigallo';
}
function reminderLabel(l){
 if(!l.reminder_channel)return '';
 if(l.reminder_done_utc||l.reminder_status==='sent')return l.reminder_channel==='whatsapp'?'Recordatorio marcado como enviado':'Recordatorio aceptado por correo';
 if(l.reminder_status==='failed')return 'No se pudo enviar el recordatorio por correo';
 if(l.reminder_status==='pending')return 'Recordatorio por correo pendiente de comprobación';
 if(!['pending','processing'].includes(l.status)||l.withdrawn||!l.reminder_at)return '';
 if(l.status==='processing'||l.waiting_for_previous)return 'Recordatorio en pausa mientras se comprueba el pago';
 if(l.reminder_ready)return 'Recordatorio listo para enviar por WhatsApp';
 return (l.reminder_channel==='email'?'Recordatorio por correo':'Recordatorio manual de WhatsApp')+' · '+l.reminder_at;
}
function isChristmasReservation(data){
 return data.items?.[0]?.event_slug==='navidad-2026';
}
function christmasName(o){return o.first_name?.trim()||o.name.trim().split(/\s+/)[0];}
function christmasAmount(cents){return money(cents).replace(/(,00)?\s€$/,' €');}
function paymentUnderReview(data){
 return !!(Number(data.processing_cents)||Number(data.withdrawn_cents)||Number(data.order.review_cents)||Number(data.order.credit_cents));
}
function christmasBalance(data){
 var o=data.order,due=Number(o.outstanding_cents);
 if(!isChristmasReservation(data)||!Array.isArray(data.links)||!['confirmed','pending'].includes(o.occupancy_status)||
    !Number.isSafeInteger(due)||due<=0||o.economic_status==='paid'||paymentUnderReview(data))return null;
 var active=activeLinks(data);
 if(!active.length)return {due,link:null};
 var link=active[0];
 if(active.length!==1||link.status!=='pending'||link.waiting_for_previous||link.withdrawn||
    !link.url||Number(link.amount_cents)!==due)return null;
 return {due,link};
}
function christmasPaymentMessage(o,link){
 var lines=[
  '¡Hola, '+christmasName(o)+'! 🎄',
  'Te escribimos desde Perigallo, en Finca La Llaguna. Como te adelantamos, aquí tienes el enlace para completar el pago de la comida de Navidad del 25 de diciembre.',
  'El importe pendiente es de '+christmasAmount(link.amount_cents)+'.',
  link.url
 ];
 if(link.expires_at)lines.push('El enlace es válido hasta el '+link.expires_at.slice(0,10).split('-').reverse().join('/')+' a las '+link.expires_at.slice(11,16)+'.');
 lines.push('Si ya has pagado o ves el cargo pendiente en tu banco, no repitas el pago. Si tienes alguna duda, escríbenos por aquí.',
  '¡Muchas gracias y felices fiestas! 😊');
 return lines.join('\n\n');
}
function ticketMessage(o){
 return 'Tus entradas y códigos QR: '+new URL('/entradas/pedido/?token='+encodeURIComponent(o.public_token),location.origin).href;
}
function christmasMessage(data){
 var o=data.order,name=christmasName(o);
 var people=Number(o.ticket_quantity),children=Number(o.child_quantity),adults=people-children;
 var menus=[];
 if(adults)menus.push(adults+(adults===1?' menú de adulto':' menús de adulto'));
 if(children)menus.push(children+(children===1?' menú infantil':' menús infantiles'));
 var single=people===1,confirmed=o.occupancy_status==='confirmed';
 var reservation=(single?'tu ':'vuestra ')+(confirmed?'reserva':'solicitud de reserva');
 var seats=single?'la reserva es para 1 persona':'seréis '+people+' personas';
 var lines=[
  '¡Hola, '+name+'! 🎄',
  'Te escribimos desde Perigallo, en Finca La Llaguna, por '+reservation+' para la comida de Navidad del 25 de diciembre'+(o.reservation_time?' a las '+o.reservation_time:'')+'.',
  '¿Nos confirmas que '+seats+', con '+menus.join(' y ')+'? Si hay algún cambio, dínoslo por aquí.'
 ];
 var total=christmasAmount(o.total_cents),paid=Number(o.paid_cents),due=Number(o.outstanding_cents);
 if(paymentUnderReview(data)){
  lines.push('Estamos revisando el pago de la reserva. De momento, no hace falta que hagas ningún otro pago.');
 }else if(due>0){
  var balance=due===100?'queda 1 € pendiente.':'quedan '+christmasAmount(due)+' pendientes.';
  lines.push('El total de la reserva es de '+total+'. '+(paid?(single?'Ya has abonado ':'Ya habéis abonado ')+christmasAmount(paid)+' y '+balance:'Aún no hemos recibido ningún pago.'));
  lines.push('Mañana te enviaremos por aquí el enlace para completar el pago.');
 }else{
  lines.push(invitation(o)?'No queda ningún importe pendiente.':'La reserva de '+total+' ya está pagada en su totalidad.');
  if(confirmed&&o.economic_status==='paid'&&o.public_token)lines.push(ticketMessage(o));
 }
 lines.push('¡Muchas gracias y felices fiestas! 😊');
 return lines.join('\n\n');
}
function whatsAppMessage(data,link){
 if(!link&&isChristmasReservation(data))return christmasMessage(data);
 if(link&&christmasBalance(data)?.link===link)return christmasPaymentMessage(data.order,link);
 var o=data.order,confirmed=o.occupancy_status==='confirmed',message='Hola '+o.name+',\n\n'+(confirmed?'Tu reserva está confirmada':'Tu solicitud de reserva está pendiente de confirmación')+' en Perigallo para '+o.event_title+'.'+(data.items?.[0]?.event_starts_at?'\nFecha: '+(o.reservation_time?data.items[0].event_starts_at.slice(0,10):data.items[0].event_starts_at):'')+(o.reservation_time?'\nHora de la reserva: '+o.reservation_time:'')+'\nReferencia: '+o.redsys_order+'\nPersonas: '+Number(o.ticket_quantity)+'\nTotal: '+money(o.total_cents)+'\nPagado: '+money(o.paid_cents)+'\nPendiente: '+money(o.outstanding_cents);
 if(data.items?.length){
  var groups=new Map();
  data.items.forEach(i=>groups.set(i.ticket_type_name,(groups.get(i.ticket_type_name)||0)+Number(i.quantity)));
  message+='\nMenús: '+Array.from(groups,([name,n])=>n+' × '+name).join(', ');
 }
 if(link?.waiting_for_previous)message+='\n\nEstamos comprobando el intento anterior. El nuevo enlace solo permitirá pagar cuando se confirme que no hubo cargo. Si ya pagaste, no repitas el pago.';
 if(link)message+='\n\nImporte de este enlace: '+money(link.amount_cents)+(link.expires_at?'\nVálido hasta: '+link.expires_at:'\nPuedes volver al mismo enlace hasta completar el pago.')+'\nPago seguro: '+link.url;
 if(o.economic_status==='paid'&&confirmed)message+='\n\n'+ticketMessage(o);
 return message+'\n\nGracias por confiar en Perigallo.';
}
function groupMessage(data){
 return ['Hola, os enviamos el enlace de pago en grupo para '+data.order.event_title+' en Perigallo.',
  'Podéis compartirlo entre vosotros. Cada persona elige su importe y escribe el nombre o alias que verá el grupo junto a su pago. En el enlace podéis consultar cuánto queda.',
  data.group.url,
  'Si ya habéis pagado, esperad la confirmación del banco antes de volver a intentarlo. ¡Gracias!'].join('\n\n');
}
function groupPanel(data,canPay){
 var group=data.group;
 if(!group?.enabled||(!canPay&&!group.url)||['cancelled','expired'].includes(data.order.occupancy_status))return '';
 var pending=data.links.filter(l=>l.status==='pending');
 var note=group.url?(group.settled?'Saldo completo. El enlace queda disponible solo para consulta durante 48 horas.':'Puedes compartir el mismo enlace con el titular o directamente con el grupo.'):
  'Un solo enlace para todos. Cada persona elige cuánto pagar. Quien tenga el enlace verá los nombres o alias, los importes confirmados y el saldo.';
 if(pending.length)note+=group.url?' Hay importes reservados por enlaces de pago individuales.':' Hay enlaces individuales pendientes. Podrás decidir si quieres sustituirlos.';
 var actions=group.url?
   (!group.settled?'<button type="button" class="ticket-btn primary" data-group-share>Compartir por WhatsApp</button><button type="button" class="ticket-btn" data-group-copy>Copiar enlace</button>':'')+
   '<a class="text-action" target="_blank" rel="noopener noreferrer" href="'+esc(group.url)+'">Ver enlace</a><button type="button" class="text-action" data-group-revoke>Desactivar enlace de grupo</button>':
   (paymentUnderReview(data)?'<small>Espera a que se resuelvan los pagos en curso o en revisión.</small>':'<button type="button" class="ticket-btn primary" data-group-create>Generar enlace de pago en grupo</button>');
 return '<section class="reservation-history reservation-group"><h3>Pago en grupo</h3><p>'+note+'</p>'+manualDeliveryNote(data.order,'group:'+group.id)+'<div class="reservation-row-actions">'+actions+'</div></section>';
}
function activeLinks(data){
 return data.links.filter(l=>l.status==='pending'||l.status==='processing');
}
function availableForLink(data){
 if(data.links.some(l=>l.waiting_for_previous))return 0;
 return Math.max(0,Number(data.order.outstanding_cents)-activeLinks(data).filter(l=>!l.withdrawn).reduce((sum,l)=>sum+Number(l.amount_cents),0));
}
function linkLabel(link){
 if(link.withdrawn)return 'Enlace desactivado · Pendiente de Redsys';
 if(link.waiting_for_previous)return 'En espera del intento anterior';
 return linkStates[link.status];
}
function cancelAction(link,owner){
 if(link.status==='processing'&&!owner)return '<small>Solo la cuenta propietaria puede gestionar este intento.</small>';
 if(!['pending','processing','failed'].includes(link.status))return '';
 var label=link.withdrawn?'Confirmar que no hubo cargo':link.status==='processing'?'Desactivar enlace':'Cancelar solicitud de pago';
 return '<button type="button" class="ticket-btn" data-res-cancel-link="'+Number(link.id)+'">'+label+'</button>';
}
function init(options){
 var root=options.root,session=options.session,api=options.request,read=options.read,modal=null,detail=null,meta=null,metaPromise=null,trigger=null;
 var entry=root.querySelector('[data-new-reservation]');
 function loadMeta(){return meta?Promise.resolve(meta):(metaPromise||=read('/api/admin/reservations/meta').then(d=>{meta=d;return d;}).catch(e=>{metaPromise=null;throw e;}));}
 function close(){if(modal)modal.remove();modal=null;detail=null;if(trigger?.isConnected)trigger.focus();}
 var icon=options.icon||(()=>'');
 function shell(title,content,action='',order=null){
  var caption=order?esc(order.event_title)+' · #'+esc(order.redsys_order):'Reservas y cobros';
  var avatar=order&&options.avatar?options.avatar(order.name):'';
  if(modal)modal.remove();
  modal=document.createElement('dialog');
  modal.className='reservation-dialog sales-dialog';
  modal.setAttribute('aria-labelledby','reservation-dialog-title');
  modal.innerHTML='<div class="reservation-top"><header class="reservation-dialog-head"><div class="reservation-identity">'+avatar+
   '<div><h2 id="reservation-dialog-title">'+esc(title)+'</h2><span>'+caption+'</span></div></div>'+
   '<div class="reservation-head-actions">'+action+'<button type="button" class="ticket-btn" data-res-close aria-label="Cerrar reserva" title="Cerrar reserva">'+(icon('close')||'Cerrar')+'</button></div></header>'+
   '<p class="admin-form-status" data-res-message role="status"></p></div><div data-res-content>'+content+'</div>';
  document.body.append(modal);
  modal.querySelector('[data-res-close]').onclick=close;
  modal.addEventListener('cancel',e=>{e.preventDefault();close();});
  modal.showModal();
 }
 function message(value,state=''){
  var status=modal?.querySelector('[data-res-edit-message]')||modal?.querySelector('[data-res-message]');
  if(status){status.textContent=value;status.dataset.state=state;}
 }
 function field(label,name,value='',extra='',type='text'){if(type==='datetime-local')extra+=' step="1"';return '<label>'+label+'<input name="'+name+'" type="'+type+'" value="'+esc(value)+'" '+extra+'></label>';}
 function methodSelect(){return '<label>Método de pago<select name="method">'+Object.entries(methods).filter(([k])=>k!=='card_online').map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join('')+'</select></label>';}
 function emailResult(result){var m=result.reservation_email;if(!m)return 'Guardado.';if(m.status==='skipped')return 'Enlace creado. Puedes abrirlo en la app de WhatsApp o copiarlo.';return m.status==='sent'?'Enlace creado. Correo aceptado para envío a '+m.recipient+'.':m.status==='failed'?'El enlace está creado, pero el correo no se ha enviado. Puedes reintentarlo desde el enlace.':'El envío está en curso o pendiente de comprobación. No se enviará un duplicado.';}
 function cached(scope){try{return JSON.parse(sessionStorage.getItem('perigallo-reservation-'+scope))||{};}catch{return {};}}
 async function submit(form,path,method,body,scope){
  var editing=method==='PUT',prior=editing?{}:cached(scope);
  body.request_id=prior.key||form.dataset.requestId||crypto.randomUUID();
  form.dataset.requestId=body.request_id;
  if(!editing)sessionStorage.setItem('perigallo-reservation-'+scope,JSON.stringify({key:body.request_id,body}));
  var button=form.querySelector('[type=submit]');
  button.disabled=true;
  message('Guardando…');
  try{
   var result=await api('/api/admin/reservations'+path,method,body);
   sessionStorage.removeItem('perigallo-reservation-'+scope);
   options.onChange(result);
   if(form.isConnected){
    var saved=scope.startsWith('payments-')&&result.payments.find(p=>p.idempotency_key===body.request_id&&p.receipt_url);
    showDetail(result,saved);
    message(saved?'Pago registrado · '+money(saved.amount_cents):editing?(availableForLink(result)>0?'Cambios guardados. Ya puedes generar un enlace de pago.':'Cambios guardados.'):emailResult(result),'success');
   }
   return result;
  }catch(e){
   if(form.isConnected)message(e.message,'error');
   throw e;
  }finally{
   if(button.isConnected)button.disabled=false;
  }
 }
 function cancelReservation(data){
  var o=data.order,places=Number(o.ticket_quantity),paid=Number(o.paid_cents);
  if(!canCancel(o)){
   options.onChange(data);
   showDetail(data);
   message('Esta reserva ya está '+(o.occupancy_status==='cancelled'?'cancelada.':'caducada.'));
   return;
  }
  var blocked=Number(data.processing_cents)>0;
  var dialog=document.createElement('dialog');
  dialog.className='reservation-dialog sales-dialog reservation-cancel-dialog';
  dialog.setAttribute('aria-labelledby','cancel-reservation-title');
  dialog.innerHTML='<form class="admin-cash-order-form">'+
   '<h2 class="admin-form-span" id="cancel-reservation-title">Cancelar reserva</h2>'+
   '<p class="admin-form-span reservation-cancel-summary"><strong>'+esc(o.name)+'</strong><br>'+esc(o.event_title)+' · #'+esc(o.redsys_order)+'</p>'+
   (blocked?'<p class="admin-form-span reservation-processing">Hay un pago online en curso. Espera a que se resuelva antes de cancelar la reserva.</p>':
    '<p class="admin-form-span">'+(places===1?'Se liberará 1 plaza':'Se liberarán '+places+' plazas')+' y se anularán las entradas y los enlaces de pago pendientes. La reserva pasará a «Cancelaciones».</p>'+
    (paid>0?'<p class="admin-form-span reservation-processing">Se conservarán los <strong>'+money(paid)+'</strong> cobrados. La cancelación no devuelve el dinero automáticamente.</p>':'')+
    '<label class="admin-form-span">Motivo de la cancelación<textarea name="reason" required maxlength="1000" rows="2" autofocus></textarea></label>')+
   '<p class="admin-form-span admin-form-status" role="alert" data-state="error"></p>'+
   '<div class="admin-form-span admin-cash-form-actions"><button type="button" class="ticket-btn">Volver</button>'+
   (blocked?'':'<button type="submit" class="ticket-btn reservation-confirm-cancel">Confirmar cancelación</button>')+'</div></form>';
  (modal||document.body).append(dialog);
  var form=dialog.querySelector('form'),back=form.querySelector('button'),confirm=form.querySelector('[type=submit]');
  back.onclick=()=>dialog.close();
  dialog.oncancel=e=>{if(back.disabled)e.preventDefault();};
  dialog.onclose=()=>dialog.remove();
  form.onsubmit=async e=>{
   e.preventDefault();
   if(blocked||confirm.disabled)return;
   var reason=form.elements.reason.value.trim(),error=form.querySelector('[role=alert]');
   if(!reason){error.textContent='Indica el motivo de la cancelación.';form.elements.reason.focus();return;}
   back.disabled=confirm.disabled=true;
   try{
    var result=await api('/api/admin/reservations/'+Number(o.id)+'/cancel','POST',{reason,expected_revision:o.reservation_revision});
   }catch(err){
    error.textContent=err.message;
    back.disabled=false;
    confirm.disabled=err.status===409;
    return;
   }
   dialog.close();
   if(modal)close();
   options.onChange(result);
   var notice=document.createElement('div');
   notice.className='reservation-cancel-notice';
   notice.setAttribute('role','status');
   notice.textContent='Reserva de '+o.name+' cancelada. Puedes consultarla en «Cancelaciones».';
   root.querySelector('.reservation-cancel-notice')?.remove();
   root.append(notice);
   setTimeout(()=>notice.remove(),5000);
  };
  dialog.showModal();
 }
 function confirmCancellation(data,link,onCancelled){
  var processing=link.status==='processing',withdraw=processing&&!link.withdrawn,o=data.order;
  var title=withdraw?'Desactivar enlace':processing?'Cerrar intento sin cargo':'Cancelar solicitud de pago';
  var info=withdraw?'Podrás guardar las plazas y preparar otro enlace. El nuevo pago quedará en espera hasta confirmar que el anterior no se cobró. Si llega el cobro, la nueva solicitud se cancelará.':processing?'Confirma solo si el banco ha descartado el cobro y la operación ya no puede completarse. Esto habilitará los enlaces en espera.':'El enlace dejará de funcionar. La reserva y los cobros registrados se conservan.';
  var dialog=document.createElement('dialog');
  dialog.className='reservation-dialog sales-dialog reservation-cancel-dialog';
  dialog.setAttribute('aria-labelledby','cancel-request-title');
  dialog.innerHTML='<form class="admin-cash-order-form"><h2 class="admin-form-span" id="cancel-request-title">'+title+'</h2>'+
   '<p class="admin-form-span"><strong>'+money(link.amount_cents)+(processing?' · Pedido Redsys '+esc(link.attempt_reference):'')+'</strong></p>'+
   '<p class="admin-form-span">'+info+'</p>'+
   (withdraw?'<p class="admin-form-span reservation-processing">El enlace anterior dejará de funcionar. Una operación ya abierta en Redsys puede terminar fuera de Perigallo.</p>':'')+
   (processing&&!withdraw?
    '<label class="admin-form-span">Motivo o referencia de comprobación<textarea name="reason" required maxlength="1000"></textarea></label>'+
    '<label class="admin-form-span reservation-confirm"><input type="checkbox" name="confirmed_no_charge" required>He comprobado en Redsys que no hay ningún cargo ni operación pendiente.</label>':'')+
   '<p class="admin-form-span admin-form-status" role="alert" data-state="error"></p>'+
   '<div class="admin-form-span admin-cash-form-actions"><button type="button" class="ticket-btn">Volver</button><button type="submit" class="ticket-btn primary">'+(withdraw?'Desactivar enlace':processing?'Cerrar intento':'Confirmar cancelación')+'</button></div></form>';
  modal.append(dialog);
  var form=dialog.querySelector('form'),back=form.querySelector('[type=button]'),confirm=form.querySelector('[type=submit]');
  back.onclick=()=>dialog.close();
  dialog.oncancel=e=>{if(confirm.disabled)e.preventDefault();};
  dialog.onclose=()=>dialog.remove();
  form.onsubmit=async e=>{
   e.preventDefault();
   if(confirm.disabled||!form.reportValidity())return;
   var body={expected_revision:o.reservation_revision};
   if(withdraw)body.withdraw_only=true;
   else if(processing){
    body.confirmed_no_charge=form.confirmed_no_charge.checked;
    body.reason=form.reason.value.trim();
   }
   back.disabled=confirm.disabled=true;
   try{
    var result=await api('/api/admin/reservations/'+o.id+'/links/'+link.id+'/cancel','POST',body);
   }catch(error){
    // Starting the gateway changes a pending link without advancing the reservation revision.
    if(error.status===409&&link.status==='pending'&&session.is_owner){
     var latest=await read('/api/admin/reservations/'+o.id).catch(()=>null);
     var started=latest?.links.find(l=>l.id===link.id&&l.status==='processing');
     if(started&&latest.order.reservation_revision===o.reservation_revision&&dialog.isConnected){
      dialog.close();
      confirmCancellation(latest,started,onCancelled);
      return;
     }
    }
    form.querySelector('[role=alert]').textContent=error.message;
    back.disabled=confirm.disabled=false;
    return;
   }
   dialog.close();
   options.onChange(result);
   if(dialog.isConnected)onCancelled(result);
  };
  dialog.showModal();
 }
 function editForm(current){
  var o=current?.order,oldItems=current?.items||[],selectedEvent=oldItems[0]?.event_id||options.selectedEvent()||'';
  var draft=o?null:cached('create').body;
  var contact=field('Nombre','first_name',o?.first_name||'','required maxlength="120" autocomplete="given-name"')+
   field('Apellidos','last_name',o?.last_name||'','required maxlength="160" autocomplete="family-name"')+
   field('Teléfono','phone',o?.phone||'','required maxlength="60" autocomplete="tel"','tel')+
   field('Correo electrónico (opcional)','email',o?.email||'','maxlength="190" autocomplete="email"','email');
  var body='<form class="admin-cash-order-form reservation-form" data-res-edit>'+
   (o?'<input type="hidden" name="event_id" value="'+selectedEvent+'"><div class="admin-form-span reservation-edit-links" data-res-edit-links></div>':
    '<label class="admin-form-span">Evento<select name="event_id" required><option value="">Selecciona un evento</option>'+meta.events.filter(e=>!['draft','archived','cancelled'].includes(e.status)).map(e=>'<option value="'+e.id+'" '+(String(e.id)===String(selectedEvent)?'selected':'')+'>'+esc(e.title)+'</option>').join('')+'</select></label>')+
   '<section class="reservation-menu-section"><h3>'+icon('users')+'Menús y precios</h3><p>'+(meta.can_edit_price?'Agrupa a las personas por precio. Para invitarlas, escribe 0 €.':'Solo la cuenta propietaria puede cambiar precios o añadir invitaciones.')+'</p><div data-res-menus></div></section>'+
   '<section class="reservation-fields"><h3 class="admin-form-span">'+icon('file')+'Titular de la reserva</h3>'+contact+
   '<h3 class="admin-form-span">'+icon('calendar')+'Datos de la reserva</h3>'+
   '<label class="admin-form-span">Estado de ocupación<select name="occupancy_status"><option value="confirmed">Confirmada · plazas asignadas</option><option value="pending">Pendiente de confirmar · reserva temporal</option></select></label>'+
   '<div class="admin-form-span reservation-schedule">'+field('Hora (opcional)','reservation_time',o?.reservation_time||'','','time')+
   field('Fecha límite (opcional)','reservation_expires_at',o?.reservation_expires_at?.replace(' ','T')||'','','datetime-local')+'</div>'+
   (!o?'<label class="admin-form-span">Cupo de plazas<select name="inventory_mode"><option value="standard">Cupo general del evento</option><option value="manual_reserve">Cupo adicional de venta manual</option></select></label>':'')+
   '<label class="admin-form-span">Observaciones internas<textarea name="notes" maxlength="1000">'+esc(o?.cash_payment_notes||'')+'</textarea></label></section>'+
   '<footer class="admin-form-span reservation-edit-footer"><p class="admin-form-status" data-res-edit-message role="status"></p>'+
   '<div class="reservation-form-total"><span>Total · <span data-res-persons>0 personas</span></span><strong data-res-total aria-live="polite">'+money(o?.total_cents)+'</strong>'+
   (o?'<small>Pagado '+money(o.paid_cents)+' · Pendiente <span data-res-pending></span></small>':'')+'</div><div class="admin-cash-form-actions">'+
   (o&&session.is_owner?'<button type="button" class="ticket-btn" data-res-review hidden>Desactivar enlace</button>':'')+
   (o?'<button type="button" class="ticket-btn" data-res-edit-back>Volver a la ficha</button>':'')+
   '<button type="submit" class="ticket-btn primary">'+(o?'Guardar cambios':'Crear reserva sin pago')+'</button></div></footer></form>';
  shell(o?'Editar · '+o.name:'Nueva reserva',body,'',o);
  var f=modal.querySelector('form'),menus=f.querySelector('[data-res-menus]');
  var people=new Map(),sequence=0;
  var names=new Map((current?.attendees||[]).map(a=>[a.order_item_id+':'+a.ticket_sequence,a.attendee_name]));
  function addPrice(group,t,child,old,prior,qty,extra){
   var key=old?'item-'+Number(old.id):prior?.line_key||'new-'+(++sequence);
   var price=old?.unit_price_cents??t.final_price_cents??t.price_cents;
   price=prior?.unit_price_euros??(!old&&(child||extra)?'':(Number(price)/100).toFixed(2));
   var max=t.active?5000:Number(old?.quantity||0);
   if(!meta.can_edit_price&&old&&(child||Number(old.unit_price_cents)!==Number(old.reference_unit_price_cents)))max=Number(old.quantity);
   var name=group.querySelector('legend').textContent;
   var label=child||/infantil/i.test(name)?'Niños':Number(t.id)===meta.shared_child_type_id?'Adultos':'Personas';
   var row=document.createElement('div');
   row.className='reservation-menu-line';
   row.dataset.resMenu=key;
   row.dataset.typeId=t.id;
   if(child)row.dataset.childMenu='true';
   row.innerHTML='<div class="reservation-quantity"><label for="reservation-qty-'+esc(key)+'">'+label+'</label><div>'+
    '<button type="button" data-menu-step="-1" aria-label="Quitar una plaza de '+esc(name)+'">−</button>'+
    '<input id="reservation-qty-'+esc(key)+'" type="number" inputmode="numeric" value="'+Number(qty)+'" required min="0" max="'+max+'" step="1" data-menu-quantity>'+
    '<button type="button" data-menu-step="1" aria-label="Añadir una plaza de '+esc(name)+'">+</button></div></div>'+
    '<label>Precio / persona (€)<input type="number" inputmode="decimal" min="0" max="1000000" step="0.01" value="'+esc(price)+'" placeholder="Indica el precio" data-menu-price '+(meta.can_edit_price?'':'readonly')+'></label>'+
    '<div class="reservation-menu-subtotal"><span>Subtotal</span><strong data-menu-total></strong></div>'+
    (o?'<details class="reservation-attendees" data-menu-people><summary>Nombres de asistentes <span>(opcional)</span></summary><div data-menu-names></div></details>':'')+
    (extra?'<button type="button" class="text-action" data-menu-drop>Quitar grupo</button>':'');
   group.append(row);
   people.set(key,Array.from({length:Number(qty)},(_,i)=>({position:old?i+1:null,name:names.get(old?.id+':'+(i+1))||''})));
   renderPeople(row,false);
   return row;
  }
  function renderMenus(saved){
   var event=meta.events.find(e=>String(e.id)===f.event_id.value);
   var available=(event?.ticket_types||[]).filter(t=>t.active&&!['draft','archived'].includes(t.status));
   oldItems.forEach(i=>{if(!available.some(t=>Number(t.id)===Number(i.ticket_type_id)))available.push({id:i.ticket_type_id,name:i.ticket_type_name,active:false});});
   menus.replaceChildren();
   people.clear();
   sequence=Math.max(0,...(saved||[]).map(i=>Number(i.line_key?.split('-')[1])||0));
   if(!available.length)menus.innerHTML='<p>Selecciona un evento con menús activos.</p>';
   available.forEach((t,index)=>{
    var shared=Number(t.id)===meta.shared_child_type_id;
    var matches=i=>Number(i.ticket_type_id)===Number(t.id);
    var old=oldItems.filter(matches),drafts=(saved||[]).filter(matches);
    var separateChild=shared||(!/infantil/i.test(t.name)&&old.some(i=>i.ticket_type_name==='Menú infantil'));
    for(let child of separateChild?[false,true]:[false]){
     var lines=old.filter(i=>!!(separateChild&&i.ticket_type_name==='Menú infantil')===child);
     var prior=drafts.filter(i=>!!i.child_menu===child);
     if(child&&!lines.length&&(!shared||!meta.can_edit_price))continue;
     let group=document.createElement('fieldset');
     var name=child?'Menú infantil':t.name;
     group.className='reservation-menu-group';
     group.innerHTML='<legend>'+esc(name)+(t.active?'':' · Cerrado a nuevas plazas')+'</legend>';
     menus.append(group);
     if(lines.length)lines.forEach((item,n)=>addPrice(group,t,child,item,null,item.quantity,n>0));
     else if(prior.length)prior.forEach((item,n)=>addPrice(group,t,child,null,item,item.quantity,n>0));
     else addPrice(group,t,child,null,null,!o&&!saved&&!index&&!child?1:0,false);
     if(t.active&&meta.can_edit_price&&(!child||shared)){
      let add=document.createElement('button');
      add.type='button';
      add.className='text-action';
      add.dataset.menuAdd='';
      add.textContent='+ Añadir otro precio';
      add.setAttribute('aria-label','Añadir otro precio para '+name);
      add.onclick=()=>{
       var row=addPrice(group,t,child,null,null,1,true);
       group.append(add);
       total();
       row.querySelector('[data-menu-price]').focus();
      };
      group.append(add);
     }
    }
   });
   total();
  }
  function renderPeople(row,focusAfterRemoval){
   var slots=people.get(row.dataset.resMenu),details=row.querySelector('[data-menu-people]'),list=row.querySelector('[data-menu-names]');
   var qty=row.querySelector('[data-menu-quantity]'),less=row.querySelector('[data-menu-step="-1"]'),more=row.querySelector('[data-menu-step="1"]');
   less.disabled=slots.length===0;
   more.disabled=slots.length>=Number(qty.max);
   if(!details)return;
   details.hidden=slots.length===0;
   if(!details.open){list.replaceChildren();return;}
   list.innerHTML=slots.map((slot,i)=>'<div class="reservation-attendee"><label><span>Persona '+(i+1)+'</span><input type="text" maxlength="190" value="'+esc(slot.name)+'" data-menu-name="'+i+'"></label><button type="button" class="text-action" data-menu-remove="'+i+'" aria-label="Quitar a '+(slot.name?esc(slot.name):'la persona '+(i+1))+'">Quitar</button></div>').join('');
   if(focusAfterRemoval!==false)(list.querySelectorAll('[data-menu-remove]')[Math.min(focusAfterRemoval,slots.length-1)]||(more.disabled?qty:more)).focus();
  }
  function resizePeople(row){
   var input=row.querySelector('[data-menu-quantity]');
   if(!input.validity.valid)return;
   var slots=people.get(row.dataset.resMenu),size=Number(input.value);
   if(size===slots.length)return;
   if(slots.length>size)slots.length=size;
   while(slots.length<size)slots.push({position:null,name:''});
   renderPeople(row,false);
  }
  function menuItems(){
   return Array.from(menus.querySelectorAll('[data-res-menu]')).map(row=>({
    line_key:row.dataset.resMenu,ticket_type_id:Number(row.dataset.typeId),
    quantity:Number(row.querySelector('[data-menu-quantity]').value),
    unit_price_euros:row.querySelector('[data-menu-price]').value,
    ...(row.dataset.childMenu&&row.dataset.resMenu.startsWith('new-')?{child_menu:true}:{})
   })).filter(i=>i.quantity>0);
  }
  function total(){
   var sum=0,count=0,complete=true,invalidCount=false;
   menus.querySelectorAll('[data-res-menu]').forEach(row=>{
    var quantity=row.querySelector('[data-menu-quantity]'),qty=Number(quantity.value)||0,price=row.querySelector('[data-menu-price]');
    price.required=qty>0;
    var valid=quantity.validity.valid&&(!qty||price.validity.valid),amount=Math.round(Number(price.value)*100)*qty;
    if(!quantity.validity.valid)invalidCount=true;
    if(!valid)complete=false;
    sum+=amount;
    count+=qty;
    row.querySelector('[data-menu-total]').textContent=!quantity.validity.valid?'Revisa las plazas':!valid?'Revisa el precio':qty&&amount===0?'Invitación':money(amount);
   });
   f.querySelector('[data-res-total]').textContent=invalidCount?'Revisa las plazas':!complete?'Revisa el precio':count&&sum===0?'Invitación · '+money(0):money(sum);
   f.querySelector('[data-res-persons]').textContent=invalidCount?'—':count+(count===1?' persona':' personas');
   if(o){
    var paid=Number(o.paid_cents),pending=f.querySelector('[data-res-pending]');
    pending.textContent=complete?money(Math.max(0,sum-paid)):'—';
    if(complete&&sum<paid&&sum<Number(o.total_cents))pending.textContent+=' · El total queda '+money(paid-sum)+' por debajo de lo cobrado. Registra la devolución antes de guardar.';
   }
   if(!o)f.querySelector('[type=submit]').textContent=complete&&count&&sum===0?'Crear invitación':'Crear reserva sin pago';
  }
  if(o){
   var requests=f.querySelector('[data-res-edit-links]');
   function renderRequests(){
    var shortcut=f.querySelector('[data-res-review]');
    if(shortcut)shortcut.hidden=!current.links.some(l=>l.status==='processing'&&!l.withdrawn);
    if(shortcut)shortcut.onclick=()=>{
     var pending=current.links.find(l=>l.status==='processing'&&!l.withdrawn);
     requests.querySelector('[data-res-cancel-link="'+Number(pending.id)+'"]')?.click();
    };
    requests.innerHTML=activeLinks(current).map(l=>{
     var hint=l.withdrawn?'Puedes modificar las plazas. El nuevo enlace quedará en espera hasta que se descarte el cobro anterior.':l.status==='processing'?'Desactiva este enlace para modificar las plazas sin perder el seguimiento del pago.':'Si cambias las plazas, el importe o la vigencia, este enlace se cancelará al guardar.';
     return '<div class="reservation-processing"><div><strong>'+esc(linkLabel(l))+' · '+money(l.amount_cents)+'</strong><small>'+(l.attempt_reference?'Pedido Redsys '+esc(l.attempt_reference):'Solicitado el '+esc(l.created_at))+'</small><p>'+hint+'</p></div>'+cancelAction(l,session.is_owner)+'</div>';
    }).join('');
   }
   renderRequests();
   requests.onclick=e=>{
    var button=e.target.closest('[data-res-cancel-link]');
    if(!button||f.querySelector('[type=submit]').disabled)return;
    var link=current.links.find(l=>String(l.id)===button.dataset.resCancelLink);
    confirmCancellation(current,link,result=>{
     if(Number(result.order.reservation_revision)!==Number(o.reservation_revision)+1){
      showDetail(result);
      message('La reserva ha cambiado en otra sesión. Revisa la ficha antes de editarla.','error');
      return;
     }
     // Keep the draft, including attendee positions, but use the new revision and restored expiry.
     var expiry=f.reservation_expires_at;
     if(!expiry.value&&!o.reservation_expires_at&&result.order.reservation_expires_at){
      expiry.value=expiry.defaultValue=result.order.reservation_expires_at.replace(' ','T');
     }
     current=detail=result;
     o=result.order;
     renderRequests();
     message(Number(result.withdrawn_cents)?'Enlace desactivado. Puedes guardar los cambios.':Number(result.processing_cents)?'Quedan pagos en curso.':'Solicitud cancelada. Guarda los cambios antes de generar otro enlace.','success');
     (requests.querySelector('button')||menus.querySelector('[data-menu-quantity]'))?.focus();
    });
   };
   f.occupancy_status.value=o.occupancy_status==='pending'?'pending':'confirmed';
   f.querySelector('[data-res-edit-back]').onclick=()=>showDetail(current);
   menus.addEventListener('toggle',e=>{
    if(e.target.matches('[data-menu-people]'))renderPeople(e.target.closest('[data-res-menu]'),false);
   },true);
  }
  menus.addEventListener('change',e=>{
   if(e.target.matches('[data-menu-quantity]'))resizePeople(e.target.closest('[data-res-menu]'));
  });
  menus.addEventListener('click',e=>{
   var button=e.target.closest('[data-menu-step],[data-menu-remove],[data-menu-drop]');
   if(!button)return;
   var row=button.closest('[data-res-menu]'),input=row.querySelector('[data-menu-quantity]'),slots=people.get(row.dataset.resMenu);
   if(button.hasAttribute('data-menu-drop')){
    var group=row.closest('fieldset');
    people.delete(row.dataset.resMenu);
    row.remove();
    group.querySelector('[data-menu-add]')?.focus();
   }else if(button.hasAttribute('data-menu-remove')){
    var index=Number(button.dataset.menuRemove);
    slots.splice(index,1);
    input.value=slots.length;
    renderPeople(row,index);
   }else{
    input.value=slots.length+Number(button.dataset.menuStep);
    resizePeople(row);
    if(button.disabled)input.focus();
   }
   total();
  });
  if(draft){
   f.event_id.value=draft.event_id;
   for(var [k,v]of Object.entries(draft)){var el=f.elements.namedItem(k);if(el&&k!=='event_id')el.value=v;}
  }
  renderMenus(draft?.items||(draft?.ticket_type_id?[draft]:null));
  if(!o)f.event_id.onchange=()=>renderMenus();
  menus.oninput=e=>{
   if(o&&e.target.matches('[data-menu-name]')){
    var index=Number(e.target.dataset.menuName);
    people.get(e.target.closest('[data-res-menu]').dataset.resMenu)[index].name=e.target.value;
    e.target.closest('.reservation-attendee').querySelector('[data-menu-remove]').setAttribute('aria-label',e.target.value?'Quitar a '+e.target.value:'Quitar a la persona '+(index+1));
   }else total();
  };
  f.onsubmit=event=>{
   event.preventDefault();
   if(!f.reportValidity())return;
   var values=Object.fromEntries(new FormData(f));
   values.items=menuItems();
   if(!values.items.length){message('Indica al menos una persona en uno de los menús.','error');return;}
   if(values.items.reduce((n,i)=>n+i.quantity,0)>5000){message('La reserva no puede superar las 5000 personas.','error');return;}
   if(values.items.length>100){message('La reserva no puede superar los 100 grupos de precios.','error');return;}
   if(o){
    menus.querySelectorAll('[data-res-menu]').forEach(resizePeople);
    values.expected_revision=o.reservation_revision;
    values.people=Object.fromEntries(values.items.map(i=>[i.line_key,people.get(i.line_key)]));
   }
   submit(f,o?'/'+o.id:'',o?'PUT':'POST',values,o?'edit-'+o.id:'create').catch(()=>{});
  };
 }
 function bindDeliveryConfirmation(data,key){
  var item=data.order.payment_link_deliveries?.find(l=>l.key===key);
  var button=modal.querySelector('[data-res-link-sent]');
  if(!button||!item||item.source||item.processing)return;
  button.hidden=false;
  button.onclick=async()=>{
   button.disabled=true;
   try{
    data.order.payment_link_deliveries=await options.markLink(data.order,item);
    if(button.isConnected){showDetail(data);message('Enlace marcado como enviado.','success');}
   }catch(error){if(button.isConnected){button.disabled=false;message(error.message,'error');}}
  };
 }
 function shareWhatsApp(data,{link,payment,reminder}={}){
  var o=data.order,canOpen=canOpenWhatsApp(o.phone);
  var christmas=!payment&&!reminder&&isChristmasReservation(data);
  var title=reminder?'Recordatorio de pago':payment?'Justificante de pago':link?'Enviar enlace de pago':'Confirmación de reserva';
  var instructions=canOpen?'Revisa el mensaje para '+esc(o.phone)+' y confirma el envío en WhatsApp.':'Revisa el teléfono de la reserva. Puedes copiar el mensaje y enviarlo manualmente.';
  var preview=payment?'<div class="reservation-receipt-preview"><strong>'+money(payment.amount_cents)+' · '+esc(paymentLabel(payment))+'</strong>'+
   '<a class="text-action" href="'+esc(payment.receipt_url)+'" target="_blank" rel="noopener noreferrer" data-res-view-receipt>Ver justificante</a>'+
   '<button type="button" class="text-action" data-res-copy-receipt>Copiar enlace</button></div>':'';
  shell(title,preview+'<p>'+instructions+'</p><label class="ticket-field">Mensaje<textarea data-res-share-text rows="'+(payment?10:12)+'"></textarea></label>'+
   '<div class="reservation-row-actions">'+(canOpen?'<a class="ticket-btn primary" data-res-share-app>Abrir la app de WhatsApp</a>':'')+
   (reminder?'<button type="button" class="ticket-btn" data-res-reminder-done>Marcar como enviado</button>':link?'<button type="button" class="ticket-btn" data-res-link-sent hidden>Marcar como enviado</button>':'')+
   '<button type="button" class="ticket-btn" data-res-share-copy>Copiar mensaje</button><button type="button" class="ticket-btn" data-res-share-back>Volver a la reserva</button></div>');
  var text=modal.querySelector('[data-res-share-text]'),app=modal.querySelector('[data-res-share-app]');
  text.value=reminder?reminderMessage(o,link):payment?receiptMessage(o,payment):whatsAppMessage(data,link);
  if(link&&!reminder)bindDeliveryConfirmation(data,'link:'+link.id);
  if(reminder)modal.querySelector('[data-res-reminder-done]').onclick=async e=>{
   var b=e.currentTarget;b.disabled=true;
   try{
    var r=await api('/api/admin/reservations/'+o.id+'/links/'+link.id+'/reminder-sent','POST',{expected_revision:o.reservation_revision});
    options.onChange(r);
    if(b.isConnected){showDetail(r);message('Recordatorio marcado como enviado por WhatsApp.','success');}
   }catch(error){b.disabled=false;message(error.message,'error');}
  };
  if(app){
   var update=()=>{app.href=options.chatUrl(whatsAppPhone(o.phone),text.value);};
   update();text.oninput=update;
  }
  async function copy(value,success,fallback){
   try{await navigator.clipboard.writeText(value);message(success,'success');}
   catch{fallback();}
  }
  modal.querySelector('[data-res-share-copy]').onclick=()=>copy(text.value,'Mensaje copiado.',()=>{
   text.focus();text.select();message('Copia el texto seleccionado.');
  });
  if(payment)modal.querySelector('[data-res-copy-receipt]').onclick=()=>copy(payment.receipt_url,'Enlace copiado.',()=>{
   message('Abre «Ver justificante» y copia la dirección.','error');
  });
  modal.querySelector('[data-res-share-back]').onclick=()=>showDetail(data);
  message('Preparar o abrir el mensaje no lo marca como enviado.');
  // Keep the draft and a direct retry if the browser asks for permission.
  if(christmas&&app&&(!link||christmasBalance(data)?.link===link))app.click();
 }
 async function prepareChristmasPayment(data,button){
  var o=data.order,path='/api/admin/reservations/'+o.id;
  button.disabled=true;
  message('Comprobando el saldo de la reserva…');
  try{
   var fresh=await read(path);
   if(!button.isConnected)return;
   var balance=christmasBalance(fresh);
   var selected=button.dataset.resWhatsappLink;
   if(!balance||balance.due!==Number(o.outstanding_cents)||whatsAppPhone(fresh.order.phone)!==whatsAppPhone(o.phone)||
      (selected&&String(balance.link?.id)!==selected)){
    showDetail(fresh);
    message('La reserva ha cambiado. Revisa los datos actualizados antes de continuar.');
    return;
   }
   if(!balance.link){
    fresh=await api(path+'/links','POST',{
     amount_euros:(balance.due/100).toFixed(2),request_id:crypto.randomUUID(),
     expected_revision:fresh.order.reservation_revision,send_email:false,send_reminder:false
    });
    options.onChange(fresh);
    if(!button.isConnected)return;
   }
   var link=christmasBalance(fresh)?.link;
   if(!link||Number(link.amount_cents)!==balance.due||whatsAppPhone(fresh.order.phone)!==whatsAppPhone(o.phone)){
    showDetail(fresh);
    message('Revisa el saldo y los enlaces de pago de la reserva.','error');
    return;
   }
   shareWhatsApp(fresh,{link});
  }catch(error){
   if(button.isConnected)message(error.message,'error');
  }finally{
   if(button.isConnected)button.disabled=false;
  }
 }
 function shareGroup(data){
  var o=data.order,hasPhone=canOpenWhatsApp(o.phone);
  shell('Compartir el pago en grupo',
   '<p>Elige un chat o un grupo en WhatsApp'+(hasPhone?' o envíalo al titular para que lo reenvíe':'')+'. Revisa el mensaje antes de enviarlo.</p>'+
   '<label class="ticket-field">Mensaje<textarea rows="11" data-group-text></textarea></label>'+
   '<div class="reservation-row-actions"><a class="ticket-btn primary" data-group-chat>Elegir chat o grupo</a>'+
   (hasPhone?'<a class="ticket-btn" data-group-holder>Enviar al titular · '+esc(o.phone)+'</a>':'')+
   '<button type="button" class="ticket-btn" data-res-link-sent hidden>Marcar como enviado</button>'+
   '<button type="button" class="ticket-btn" data-group-message>Copiar mensaje</button><button type="button" class="text-action" data-group-back>Volver a la reserva</button></div>');
  var text=modal.querySelector('[data-group-text]');
  bindDeliveryConfirmation(data,'group:'+data.group.id);
  if(!modal.querySelector('[data-res-link-sent]').hidden)message('Confirma aquí el envío después de compartir el enlace.');
  text.value=groupMessage(data);
  text.oninput=()=>{
   modal.querySelector('[data-group-chat]').href=options.chatUrl('',text.value);
   if(hasPhone)modal.querySelector('[data-group-holder]').href=options.chatUrl(whatsAppPhone(o.phone),text.value);
  };
  text.oninput();
  modal.querySelector('[data-group-message]').onclick=async()=>{
   try{await navigator.clipboard.writeText(text.value);message('Mensaje copiado.','success');}
   catch{text.focus();text.select();message('Copia el texto seleccionado.');}
  };
  modal.querySelector('[data-group-back]').onclick=()=>open(o.id);
 }
 function bindGroup(data){
  var o=data.order,dialog=modal;
  if(data.group?.url&&!data.group.settled){
   // Do not replace a form, a confirmation dialog or the WhatsApp draft while staff are editing.
   var idle=()=>dialog===modal&&dialog.open&&!document.hidden&&
    !dialog.querySelector('[data-res-operation-form] > *,[data-res-content] button:disabled');
   async function refreshGroup(){
    if(!dialog.isConnected)return;
    try{
     if(!idle())return;
     var latest=await read('/api/admin/reservations/'+o.id,{cache:'no-store'});
     if(!idle())return;
     if(latest.order.reservation_revision!==o.reservation_revision||latest.processing_cents!==data.processing_cents||
        latest.group?.id!==data.group.id||latest.order.occupancy_status!==o.occupancy_status){
      var top=dialog.scrollTop;
      options.onChange(latest);
      showDetail(latest);
      modal.scrollTop=top;
     }
    }catch{/* Keep the current detail and retry after a transient error. */}
    finally{if(dialog.isConnected)setTimeout(refreshGroup,15000);}
   }
   setTimeout(refreshGroup,15000);
  }
  async function change(button,revoke){
   var replace=!revoke&&data.links.some(l=>l.status==='pending');
   if(replace&&!window.confirm('¿Sustituir los enlaces de importe fijo pendientes por el pago en grupo? Los enlaces anteriores dejarán de funcionar. Los cobros registrados se conservan.'))return;
   if(revoke&&!window.confirm('¿Desactivar este enlace para todo el grupo? Se conservarán los cobros y los intentos que ya estén en el banco.'))return;
   button.disabled=true;
   try{
    var result=await api('/api/admin/reservations/'+o.id+'/group'+(revoke?'/revoke':''),'POST',
     {expected_revision:o.reservation_revision,group_id:data.group.id,replace_pending:replace});
    options.onChange(result);
    if(!button.isConnected)return;
    showDetail(result);
    message(revoke?'Enlace de grupo desactivado.':'Enlace listo para compartir.','success');
    modal.querySelector('[data-group-share]')?.focus();
   }catch(e){if(button.isConnected){message(e.message,'error');button.disabled=false;modal.scrollTop=0;}}
  }
  modal.querySelector('[data-group-create]')?.addEventListener('click',e=>change(e.currentTarget,false));
  modal.querySelector('[data-group-revoke]')?.addEventListener('click',e=>change(e.currentTarget,true));
  modal.querySelector('[data-group-share]')?.addEventListener('click',()=>shareGroup(data));
  modal.querySelector('[data-group-copy]')?.addEventListener('click',async e=>{
   var b=e.currentTarget;
   try{await navigator.clipboard.writeText(data.group.url);b.textContent='Enlace copiado';}
   catch{shareGroup(data);message('Selecciona el enlace del mensaje para copiarlo.');}
  });
 }
 function showDetail(data,saved){
  detail=data;var o=data.order,closed=['cancelled','expired'].includes(o.occupancy_status),canPay=!closed&&Number(o.outstanding_cents)>0;
  var balance=christmasBalance(data);
  var payByChat=balance?'<button type="button" class="ticket-btn" data-res-chat-balance>Pago por WhatsApp · '+christmasAmount(balance.due)+'</button>':'';
  var splitBalance=canPay&&isChristmasReservation(data)&&!balance&&!paymentUnderReview(data)&&activeLinks(data).length>0;
  var withReceipts=data.payments.some(p=>p.receipt_url);
  var payments=data.payments.map(p=>paymentRow(p,withReceipts)).join('');
  var links=data.links.filter(l=>!l.payer_alias||l.status==='processing').map(l=>'<li><div><strong>'+money(l.amount_cents)+(l.payer_alias?' · '+esc(l.payer_alias):'')+'</strong><span>'+esc(linkLabel(l))+'</span><small>Creado '+esc(l.created_at)+(l.expires_at?' · Vence '+esc(l.expires_at):' · Sin caducidad automática')+'</small><small>'+esc(({sent:'Correo aceptado para envío',failed:'Correo no enviado',pending:'Envío en curso o pendiente de comprobación'})[l.email_status]||'Sin envío de correo')+'</small>'+manualDeliveryNote(o,'link:'+l.id)+'<small>'+esc(reminderLabel(l))+'</small></div><div class="reservation-row-actions">'+
   (l.reminder_ready?'<button type="button" class="ticket-btn primary" data-res-reminder="'+l.id+'">Preparar recordatorio</button>':'')+(l.url&&!l.withdrawn&&['pending','processing'].includes(l.status)?'<button type="button" class="ticket-btn" data-res-copy="'+l.id+'">Copiar enlace</button><a class="text-action" href="'+esc(l.url)+'" target="_blank" rel="noopener">Ver enlace</a>':'')+(l.status==='pending'&&!l.reminder_ready?'<button type="button" class="ticket-btn" data-res-whatsapp-link="'+l.id+'">Preparar pago en WhatsApp</button>':'')+(l.status==='pending'&&o.email&&l.email_status==='failed'?'<button type="button" class="ticket-btn" data-res-email="'+l.id+'">Reintentar correo</button>':'')+cancelAction(l,session.is_owner)+'</div></li>').join('');
  var editAction='<button type="button" class="ticket-btn" data-res-refresh aria-label="Actualizar ficha" title="Actualizar ficha">'+(icon('refresh')||'Actualizar')+'</button>'+
   (o.occupancy_status==='cancelled'?'':'<button type="button" class="ticket-btn" data-res-edit-open title="Editar menús y precios" aria-label="Editar reserva, menús y precios">'+icon('edit')+'<span>Editar reserva</span></button>');
  var menus=data.items.map(i=>{
   var named=(data.attendees||[]).filter(a=>Number(a.order_item_id)===Number(i.id)&&a.attendee_name).map(a=>esc(a.attendee_name));
   return '<div class="reservation-item"><div>'+Number(i.quantity)+' × '+esc(i.ticket_type_name)+
    '<small>'+(Number(i.unit_price_cents)===0?'Invitación':money(i.unit_price_cents)+' por persona')+'</small>'+
    (named.length?'<small class="reservation-named-guests">'+named.join(' · ')+'</small>':'')+'</div><strong>'+money(i.total_cents)+'</strong></div>';
  }).join('');
  var amounts=[['Total reserva',o.total_cents,'wallet'],['Pagado',o.paid_cents,'paid'],o.occupancy_status==='cancelled'?['Devuelto',o.refunded_cents,'refresh']:['Pendiente',o.outstanding_cents,'clock']];
  var tel=String(o.phone||'').replace(/[^+0-9]/g,'');
  shell(o.name,(saved?'<div class="reservation-receipt-saved">'+receiptButton(saved)+'</div>':'')+
   '<div class="reservation-detail-meta">'+pill(o)+(o.occupancy_status==='cancelled'?'':'<span>Reserva '+esc(occupancy[o.occupancy_status]?.toLowerCase())+'</span>')+
   '<span>'+icon('users')+Number(o.ticket_quantity)+(Number(o.ticket_quantity)===1?' persona':' personas')+'</span>'+
   (o.reservation_time?'<span>'+icon('clock')+'<time datetime="'+esc(o.reservation_time)+'">'+esc(o.reservation_time)+'</time></span>':'')+
   (tel?'<a href="tel:'+tel+'">'+icon('phone')+esc(o.phone)+'</a>':'')+(o.email?'<span>'+esc(o.email)+'</span>':'')+'</div>'+
   (o.occupancy_status==='cancelled'?cancellationNote(data.history):'')+
   '<div class="reservation-balance">'+amounts.map(([l,v,key])=>'<div class="amount-'+key+'">'+icon(key)+'<span>'+l+'</span><strong>'+money(v)+'</strong></div>').join('')+'</div>'+
   (o.occupancy_status!=='cancelled'&&Number(o.refunded_cents)?'<p>Devoluciones registradas: '+money(o.refunded_cents)+'</p>':'')+(Number(o.credit_cents)||Number(o.review_cents)?'<p class="is-error">Pago que requiere revisión: '+money(o.review_cents||o.credit_cents)+'. Revisa el historial antes de registrar nuevos cobros.</p>':'')+
   (Number(data.withdrawn_cents)?'<p class="reservation-processing">Enlace desactivado. Redsys aún debe resolver '+money(data.withdrawn_cents)+'. Puedes preparar otra solicitud. Si llega el cobro anterior, se cancelará la nueva solicitud. Si se descarta, se habilitará el nuevo enlace.</p>':Number(data.processing_cents)?'<p class="reservation-processing">Hay '+money(data.processing_cents)+' en curso en la pasarela. Ese importe queda reservado hasta que se confirme el resultado.</p>':'')+
   (splitBalance?'<p class="reservation-processing">Hay enlaces activos por otros importes. Revísalos en «Enlaces de pago» antes de solicitar el saldo completo.</p>':'')+
   '<div class="reservation-row-actions reservation-tools">'+
   (canPay?'<button type="button" class="ticket-btn primary" data-res-operation="payments">'+icon('card')+'Registrar pago manual</button><button type="button" class="ticket-btn" data-res-operation="links">'+icon('link')+'Generar enlace de pago</button>':'')+
   (o.economic_status==='paid'&&!closed?'<a class="ticket-btn primary" target="_blank" rel="noopener" href="/entradas/pedido/?token='+encodeURIComponent(o.public_token)+'">Ver entradas</a>':'')+
   (!closed?'<button type="button" class="ticket-btn" data-res-whatsapp>'+icon('chat')+'Confirmación por WhatsApp</button>':'')+payByChat+
   (session.is_owner&&Number(o.paid_cents)>0?'<button type="button" class="text-action" data-res-operation="refunds">Registrar devolución</button>':'')+'</div><div data-res-operation-form></div>'+
   groupPanel(data,canPay)+
   '<div class="reservation-overview"><section class="reservation-history"><h3>'+icon('users')+'Menús reservados</h3>'+menus+'</section>'+
   '<section class="reservation-history"><h3>'+icon('file')+'Observaciones internas</h3><p>'+esc(o.cash_payment_notes||'Sin observaciones.')+'</p></section></div>'+
   '<section class="reservation-history"><h3>'+icon('wallet')+'Historial de pagos</h3>'+(payments?'<div class="reservation-table-wrap"><table class="reservation-table reservation-ledger"><thead><tr><th>Fecha y hora</th><th>Método</th><th>Importe</th><th>Referencia / notas</th>'+(withReceipts?'<th>Justificante</th>':'')+'</tr></thead><tbody>'+payments+'</tbody></table></div>':'<p>No se ha registrado ningún pago.</p>')+'</section>'+
   '<section class="reservation-history"><h3>'+icon('link')+'Enlaces de pago</h3>'+(links?'<ul class="reservation-links">'+links+'</ul>':'<p>No hay enlaces de pago.</p>')+'</section>'+
   '<details class="reservation-history"><summary>Actividad de la reserva</summary>'+data.history.map(h=>'<p><time>'+esc(h.created_at)+'</time> · '+esc(h.actor)+' · '+esc(deliveryActivity(h)||({reservation_group_created:'Enlace de grupo creado',reservation_group_revoked:'Enlace de grupo desactivado',reservation_email_requested:'Correo de reserva solicitado',reservation_created:'Reserva creada',reservation_updated:'Reserva modificada',reservation_payment_recorded:'Pago manual registrado',reservation_online_payment_confirmed:'Pago online confirmado',reservation_payment_link_created:'Enlace creado',reservation_cancelled:'Reserva cancelada',reservation_refund_recorded:'Devolución registrada',reservation_payment_link_cancelled:'Enlace cancelado',reservation_link_withdrawn:'Enlace desactivado a la espera de Redsys',reservation_payment_attempt_reconciled:'Intento cerrado tras comprobación en Redsys',reservation_online_payment_review:'Pago online pendiente de revisión'})[h.action]||h.action)+'</p>').join('')+'</details>'+
   (canCancel(o)?'<button type="button" class="text-action" data-res-operation="cancel">Cancelar reserva</button>':''),editAction,o);
  detail=data;
  bindGroup(data);
  modal.querySelector('[data-res-whatsapp]')?.addEventListener('click',()=>shareWhatsApp(data));
  modal.querySelector('[data-res-chat-balance]')?.addEventListener('click',e=>prepareChristmasPayment(data,e.currentTarget));
  modal.querySelectorAll('[data-res-reminder]').forEach(b=>b.onclick=async()=>{
   b.disabled=true;
   try{
    var fresh=await read('/api/admin/reservations/'+o.id);
    if(!b.isConnected)return;
    var link=fresh.links.find(l=>String(l.id)===b.dataset.resReminder&&l.reminder_ready);
    if(!link){showDetail(fresh);message('La reserva ha cambiado. Este aviso ya no está pendiente.');return;}
    shareWhatsApp(fresh,{link,reminder:true});
   }catch(error){b.disabled=false;message(error.message,'error');}
  });
  modal.querySelectorAll('[data-res-whatsapp-link]').forEach(b=>b.onclick=()=>{
   var link=data.links.find(l=>String(l.id)===b.dataset.resWhatsappLink);
   if(balance?.link===link)return prepareChristmasPayment(data,b);
   shareWhatsApp(data,{link});
  });
  modal.querySelectorAll('[data-res-receipt]').forEach(b=>b.onclick=()=>{
   var payment=data.payments.find(p=>String(p.id)===b.dataset.resReceipt);
   if(payment?.receipt_url)shareWhatsApp(data,{payment});
  });
  modal.querySelector('[data-res-refresh]').onclick=()=>open(o.id);
  var editButton=modal.querySelector('[data-res-edit-open]');
  if(editButton)editButton.onclick=async()=>{
   editButton.disabled=true;
   message('Cargando…');
   try{await loadMeta();if(editButton.isConnected)editForm(data);}
   catch(e){if(editButton.isConnected)message(e.message,'error');}
   finally{editButton.disabled=false;}
  };
  modal.querySelectorAll('[data-res-operation]').forEach(b=>b.onclick=()=>operation(b.dataset.resOperation,data));
  modal.querySelectorAll('[data-res-copy]').forEach(b=>b.onclick=()=>{var l=data.links.find(l=>String(l.id)===b.dataset.resCopy);navigator.clipboard.writeText(l.url).then(()=>message('Enlace copiado. Puedes enviarlo manualmente al cliente.')).catch(()=>message('No se pudo copiar. Abre «Ver enlace» y copia su dirección.'));});
  modal.querySelectorAll('[data-res-email]').forEach(b=>b.onclick=async()=>{b.disabled=true;try{var r=await api('/api/admin/reservations/'+o.id+'/links/'+b.dataset.resEmail+'/email','POST',{});options.onChange(r);showDetail(r);message(emailResult(r));}catch(e){message(e.message);b.disabled=false;}});
  modal.querySelectorAll('[data-res-cancel-link]').forEach(b=>b.onclick=()=>{
   var link=data.links.find(l=>String(l.id)===b.dataset.resCancelLink);
   confirmCancellation(data,link,result=>{
    showDetail(result);
    message(Number(result.withdrawn_cents)?'Enlace desactivado. Ya puedes editar la reserva.':link.withdrawn?'Intento cerrado sin cargo.':'Solicitud de pago cancelada. El enlace ya no admite pagos.','success');
   });
  });
 }
 function operation(kind,data){
  if(kind==='cancel'){cancelReservation(data);return;}
  var o=data.order,box=modal.querySelector('[data-res-operation-form]'),scope=kind+'-'+o.id,previous=cached(scope).body||{};
  if(kind==='links'&&!availableForLink(data)){
   box.replaceChildren();
   var waiting=data.links.find(l=>l.waiting_for_previous);
   message(waiting?'Ya hay una solicitud en espera. Cancélala antes de preparar otra.':'El saldo ya está incluido en otras solicitudes. Cancela primero la que quieras sustituir.','error');
   if(waiting)modal.querySelector('[data-res-cancel-link="'+Number(waiting.id)+'"]')?.focus();
   else modal.querySelector('.reservation-links [data-res-cancel-link]')?.focus();
   return;
  }
  if(kind==='links'&&Number(previous.expected_revision)!==Number(o.reservation_revision)){
   previous={};
   sessionStorage.removeItem('perigallo-reservation-'+scope);
  }
  var amount=kind==='refunds'?Number(o.paid_cents):kind==='links'?availableForLink(data):Math.max(0,Number(o.outstanding_cents)-Number(data.processing_cents));
  var label={payments:'Registrar pago manual',links:'Generar enlace de pago',refunds:'Registrar devolución'}[kind];
  var concept=kind==='payments'?'<label data-res-cash-purpose>Concepto<select name="cash_purpose"><option value="">Pago en efectivo</option>'+
   Object.entries(cashPurposes).map(([key,title])=>'<option value="'+key+'">'+title+'</option>').join('')+'</select></label>':'';
  box.innerHTML='<form class="admin-cash-order-form reservation-operation"><h3 class="admin-form-span">'+label+'</h3>'+field('Importe (€)','amount_euros',previous.amount_euros||(amount/100).toFixed(2),'required min="0.01" step="0.01"','number')+(kind==='links'?'<p class="admin-form-span">'+(Number(data.withdrawn_cents)?'Puedes compartir el enlace ahora. No permitirá pagar mientras siga pendiente el intento anterior.':'Puedes enviar el enlace desde la app de WhatsApp o copiarlo. El correo es opcional.')+'</p>'+(o.email?'<label class="admin-form-span reservation-confirm"><input type="checkbox" name="send_email" checked> Enviar también por correo a '+esc(o.email)+'</label>':'')+(!Number(o.is_test)?'<label class="admin-form-span reservation-confirm"><input type="checkbox" name="send_reminder" checked> '+(o.email?'Enviar un recordatorio por correo a las 72 h si sigue pendiente':'Preparar un recordatorio de WhatsApp a las 72 h de crear el enlace. El envío es manual.')+'</label>':'')+field('Fecha límite opcional · En blanco, hasta que se pague','expires_at','','','datetime-local'):methodSelect()+concept+field('Fecha y hora del movimiento','paid_at','','','datetime-local')+field('Referencia o justificante','reference','','maxlength="190"')+'<label class="admin-form-span">Observaciones<textarea name="notes" maxlength="1000"></textarea></label>')+(kind==='payments'?'<p class="admin-form-span" data-res-payment-help></p>':'')+(kind==='refunds'?'<label class="admin-form-span reservation-confirm"><input type="checkbox" name="confirmed" required> Confirmo que ya he realizado esta devolución fuera de la aplicación.</label>':'')+
   '<div class="admin-cash-form-actions admin-form-span"><button type="submit" class="ticket-btn primary">'+label+'</button><button type="button" class="ticket-btn" data-res-operation-close>Cerrar</button></div></form>';
  var f=box.querySelector('form');
  for(var [k,v]of Object.entries(previous)){
   var el=f.elements.namedItem(k);
   if(el){if(el.type==='checkbox')el.checked=!!v;else el.value=v;}
  }
  f.querySelector('[data-res-operation-close]').onclick=()=>{
   box.replaceChildren();
   modal.querySelector('[data-res-operation="'+kind+'"]')?.focus();
  };
  f.querySelector('input,textarea')?.focus({preventScroll:true});
  if(kind==='payments'){
   var method=f.elements.namedItem('method'),purpose=f.elements.namedItem('cash_purpose');
   function syncMethod(){
    var cash=method.value==='cash';
    purpose.disabled=!cash;
    purpose.closest('label').style.display=cash?'':'none';
    f.querySelector('[data-res-payment-help]').textContent=cash
     ?'Indica el importe que has recibido en efectivo. Se descontará del saldo pendiente.'
     :method.value==='card_present'?'Tarjeta presencial registra un cobro ya realizado en un TPV externo. No realiza un nuevo cargo.'
     :'Registra únicamente un pago ya recibido.';
   }
   method.onchange=syncMethod;
   syncMethod();
  }
  f.scrollIntoView({block:f.offsetHeight+110>modal.clientHeight?'start':'nearest'});
  var send=f.elements.namedItem('send_email'),remind=f.elements.namedItem('send_reminder');
  if(send&&remind){
   var update=()=>{remind.disabled=!send.checked;remind.closest('label').hidden=!send.checked;};
   send.onchange=update;update();
  }
  f.onsubmit=e=>{e.preventDefault();if(!f.reportValidity())return;var body=Object.fromEntries(new FormData(f));body.expected_revision=o.reservation_revision;if(kind==='links'){body.send_email=!!send?.checked;body.send_reminder=!!remind?.checked&&!remind.disabled;}if(kind==='refunds')body.confirmed=!!f.confirmed.checked;submit(f,'/'+o.id+'/'+kind,'POST',body,scope).catch(()=>{});};
 }
 async function open(id,edit=false,payButton=null){
  trigger=document.activeElement;
  try{
   var data=await read('/api/admin/reservations/'+id);
   if(payButton&&(!payButton.isConnected||payButton.closest('[hidden]')))return;
   if(edit&&data.order.occupancy_status!=='cancelled'){
    await loadMeta();
    editForm(data);
   }
   else {
    showDetail(data);
    // Always check the latest balance and outstanding requests before opening the form.
    if(payButton&&!paymentUnderReview(data)&&!activeLinks(data).length){
     modal.querySelector('[data-res-operation="payments"]')?.click();
    }
   }
  }catch(e){options.error(e.message);}
 }
 var openingCancellation=false;
 root.addEventListener('click',e=>{
  var cancel=e.target.closest('[data-reservation-cancel]');
  if(cancel){
   if(openingCancellation)return;
   openingCancellation=cancel.disabled=true;
   read('/api/admin/reservations/'+Number(cancel.dataset.reservationCancel)).then(data=>{
    if(cancel.isConnected&&!modal)cancelReservation(data);
   }).catch(err=>options.error(err.message)).finally(()=>{openingCancellation=cancel.disabled=false;});
   return;
  }
  var b=e.target.closest('[data-reservation-open],[data-reservation-edit],[data-reservation-pay]');
  if(b)open(Number(b.dataset.reservationOpen||b.dataset.reservationEdit||b.dataset.reservationPay),b.hasAttribute('data-reservation-edit'),b.hasAttribute('data-reservation-pay')?b:null);
 });
 entry?.addEventListener('click',async()=>{trigger=entry;entry.disabled=true;try{await loadMeta();editForm(null);}catch(e){options.error(e.message);}finally{entry.disabled=false;}});
 return {open};
}
window.PerigalloReservations={init,table,summary,committedOrdersForEvent,groupMessage,groupPanel,actions,openAction,invitation,pill,childMenus,whatsAppMessage,whatsAppUrl,christmasBalance,receiptMessage,reminderMessage,reminderLabel,availableForLink,cancelAction};
})();
