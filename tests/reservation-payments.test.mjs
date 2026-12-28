import {readFileSync} from 'node:fs';import vm from 'node:vm';import test from 'node:test';import assert from 'node:assert/strict';
const context=vm.createContext({window:{},Intl,URL,location:{origin:"https://perigallo.test"}});vm.runInContext(readFileSync(new URL('../assets/js/admin-reservations.js',import.meta.url),'utf8'),context);const ui=context.window.PerigalloReservations;
const helpers={isClosedOrder:o=>o.status==='cancelled',isSoldOrder:o=>o.status==='paid',isPendingReservation:o=>o.status==='pending',isDoorPaymentPending:()=>false};
test('reservas muestran total, neto recibido y deuda separados y escapan datos del cliente',()=>{const html=ui.table([{id:1,name:'<script>no</script>',phone:'<bad>',redsys_order:'RES-1',ticket_quantity:8,total_cents:52000,paid_cents:32000,outstanding_cents:20000,economic_status:'partial',occupancy_status:'confirmed'}]);assert.doesNotMatch(html,/<script>|<bad>/);assert.match(html,/&lt;script&gt;/);for(const text of ['520,00','320,00','200,00','Parcialmente pagada','Confirmada','data-reservation-open="1"'])assert.ok(html.includes(text));});
test('indicadores suman cobros parciales y métodos mixtos sin contabilizar deuda como ingreso',()=>{const rows=[{is_reservation:true,total_cents:52000,paid_cents:32000,outstanding_cents:20000,payments_by_method:{cash:12000,card_online:20000},ticket_quantity:8,economic_status:'partial',occupancy_status:'confirmed'},{status:'paid',sales_channel:'web',total_cents:13000,ticket_quantity:2}];const html=ui.summary(rows,helpers);for(const text of ['650,00','450,00','200,00','120,00','330,00'])assert.ok(html.includes(text),text);assert.match(html,/Reservas parciales<\/span><strong>1/);});
test('cancelar libera compromisos pero conserva el dinero hasta registrar su devolución',()=>{const html=ui.summary([{is_reservation:true,total_cents:52000,paid_cents:12000,outstanding_cents:40000,payments_by_method:{cash:12000},ticket_quantity:8,economic_status:'partial',occupancy_status:'cancelled',status:'cancelled'}],helpers);assert.match(html,/Plazas comprometidas<\/span><strong>0/);assert.match(html,/Cobrado neto<\/span><strong>120,00/);assert.match(html,/Pendiente de cobro<\/span><strong>0,00/);});

test('WhatsApp prepares payment and confirmation for phone-only reservations without claiming delivery',()=>{
 const data={order:{name:'Ana',phone:'600 000 000',event_title:'Navidad',redsys_order:'R-1',ticket_quantity:6,total_cents:31600,paid_cents:10000,outstanding_cents:21600,occupancy_status:'confirmed',economic_status:'partial',public_token:'secret'},items:[{event_starts_at:'2026-12-25 14:00:00',ticket_type_name:'Menú adultos',quantity:4},{ticket_type_name:'Menú infantil',quantity:2}]};
 const link={amount_cents:10000,expires_at:'2026-12-20 12:00:00',url:'https://perigallo.test/entradas/pago-reserva/?token=payment'};
 const text=ui.whatsAppMessage(data,link),url=new URL(ui.whatsAppUrl(data.order.phone,text));
 const noLimit=ui.whatsAppMessage(data,{...link,expires_at:null});
 assert.match(noLimit,/mismo enlace hasta completar el pago/);
 assert.doesNotMatch(noLimit,/Válido hasta|null/);
 assert.equal(url.hostname,'web.whatsapp.com');assert.equal(url.searchParams.get('phone'),'34600000000');assert.equal(url.searchParams.get('text'),text);
 for(const part of ['confirmada','2026-12-25','316,00','216,00','4 × Menú adultos','2 × Menú infantil',link.url])assert.ok(text.includes(part),part);
 assert.doesNotMatch(text,/códigos QR|enviado/);data.order.economic_status='paid';assert.match(ui.whatsAppMessage(data),/entradas\/pedido\/\?token=secret/);
 data.order.occupancy_status='pending';assert.match(ui.whatsAppMessage(data),/pendiente de confirmación/);
 assert.equal(new URL(ui.whatsAppUrl('0033612345678','hola')).searchParams.get('phone'),'33612345678');
});

test('el mensaje de justificante identifica solo el abono seleccionado y conserva el enlace completo',()=>{
 const order={first_name:'Ana',name:'Ana Prueba',event_title:'Cena & música',redsys_order:'R-3',paid_cents:48000,public_token:'secreto',economic_status:'paid'};
 const payment={paid_at:'2026-12-10 14:55:00',method:'card_present',amount_cents:12000,receipt_url:'https://perigallo.test/entradas/justificante/#3-firma',notes:'privado',reference:'TPV interno'};
 const text=ui.receiptMessage(order,payment);
 for(const part of ['Ana','120,00','10/12/2026','Cena & música','R-3',payment.receipt_url])assert.ok(text.includes(part),part);
 assert.doesNotMatch(text,/480,00|secreto|privado|TPV interno|pago-reserva|entradas\/pedido/);
 const web=new URL(ui.whatsAppUrl('+32 400 00 00 00',text));
 assert.equal(web.searchParams.get('phone'),'32400000000');
 assert.equal(web.searchParams.get('text'),text);
 const mobile=new URL(ui.whatsAppUrl('0032 400 00 00 00',text,true));
 assert.equal(mobile.origin,'https://wa.me');
 assert.equal(mobile.pathname,'/32400000000');
 assert.equal(mobile.searchParams.get('text'),text);
});

test('el recordatorio manual usa el importe del enlace y confirma el envío por separado',()=>{
 const o={first_name:'Ana',event_title:'Navidad',redsys_order:'R-3',outstanding_cents:50000,reminder_link_ids:[8]};
 const l={amount_cents:10000,url:'https://perigallo.test/entradas/pago-reserva/?token=demo',status:'pending',reminder_channel:'whatsapp',reminder_at:'20/12/2026 10:00',reminder_ready:true};
 const message=ui.reminderMessage(o,l);
 assert.match(message,/100,00/);assert.doesNotMatch(message,/500,00/);
 assert.ok(message.includes(l.url)&&message.includes('no repitas el pago'));
 assert.match(ui.actions(o),/Recordatorio de WhatsApp listo/);
 assert.match(ui.reminderLabel(l),/listo para enviar/);
 assert.match(ui.reminderLabel({...l,reminder_done_utc:'2026-12-20 09:00:00'}),/marcado como enviado/);
 assert.match(ui.reminderLabel({...l,status:'processing'}),/en pausa/);
 assert.equal(ui.reminderLabel({...l,status:'paid'}),'');
});

test('la hora de reserva se muestra en el listado y prevalece sobre la de apertura en WhatsApp',()=>{
 const order={name:'Luz',reservation_time:'15:15',ticket_quantity:2,redsys_order:'R-28',occupancy_status:'confirmed'};
 assert.match(ui.table([order]),/15:15/);
 const text=ui.whatsAppMessage({order,items:[{event_starts_at:'2027-01-01 13:30:00'}]});
 assert.match(text,/2027-01-01\nHora de la reserva: 15:15/);
 assert.doesNotMatch(text,/13:30/);
});

test('el mensaje identifica la señal o el adelanto del movimiento correcto',()=>{
 const order={name:'Luz',redsys_order:'R-28',event_title:'Año Nuevo'};
 const payment={paid_at:'2026-12-15 14:55:00',method:'cash',amount_cents:3000,receipt_url:'https://example.test/receipt',notes:'Privado'};
 for(const [purpose,concept] of [['deposit','señal'],['advance','adelanto']]){
  const msg=ui.receiptMessage(order,{...payment,cash_purpose:purpose});
  for(const field of [concept+' en efectivo','30,00','R-28',payment.receipt_url])assert.ok(msg.includes(field));
  assert.doesNotMatch(msg,/Privado/);
 }
 assert.doesNotMatch(ui.receiptMessage(order,payment),/señal|adelanto/);
});

test('pago en grupo comparte un único enlace sin datos de contacto ni acceso al pedido',()=>{
 const group={enabled:true,url:'https://perigallo.com/entradas/pago-grupo/#enlace'};
 const order={phone:'600000000',email:'qa@example.invalid',name:'Titular privado',event_title:'Hora Cero',occupancy_status:'confirmed',public_token:'secreto'};
 const data={group,order,links:[]};
 const msg=ui.groupMessage(data);
 assert.ok(msg.includes(group.url)&&msg.includes('Hora Cero')&&msg.includes('alias'));
 assert.doesNotMatch(msg,/600000000|example|Titular privado|secreto/);
 assert.match(ui.groupPanel(data,true),/data-group-share/);
 assert.match(ui.groupPanel(data,true),/data-group-revoke/);
 assert.doesNotMatch(ui.groupPanel({...data,group:{...group,settled:true}},false),/data-group-share/);
 assert.equal(ui.groupPanel({...data,order:{...order,occupancy_status:'cancelled'}},true),'');
 assert.equal(ui.groupPanel({...data,group:{enabled:true}},false),'');
 assert.match(ui.groupPanel({...data,group:{enabled:true}},true),/data-group-create/);
 assert.doesNotMatch(ui.groupPanel({...data,group:{enabled:true},processing_cents:1150},true),/data-group-create/);
});
