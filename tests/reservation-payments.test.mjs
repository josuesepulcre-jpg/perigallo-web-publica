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

const christmas={
 order:{first_name:'Eva',name:'Eva Ejemplo',ticket_quantity:'6',child_quantity:2,occupancy_status:'confirmed',
  economic_status:'partial',total_cents:31600,paid_cents:12000,outstanding_cents:19600,public_token:'secret',redsys_order:'R-1',event_title:'El día de Navidad'},
 items:[{event_slug:'navidad-2026',ticket_type_name:'Menú de adultos',quantity:4},{event_slug:'navidad-2026',ticket_type_name:'Menú infantil',quantity:2}]
};
test('Navidad prepara la reconfirmación con los importes de la ficha y sin enlace de cobro',()=>{
 const text=ui.whatsAppMessage(christmas);
 for(const part of ['¡Hola, Eva!','Perigallo, en Finca La Llaguna','25 de diciembre','¿Nos confirmas que seréis 6 personas, con 4 menús de adulto y 2 menús infantiles?',
  '316 €','Ya habéis abonado 120 € y quedan 196 € pendientes.','Mañana te enviaremos por aquí el enlace para completar el pago.'])assert.ok(text.includes(part),part);
 assert.doesNotMatch(text,/Ejemplo|https?:|secret|R-1/);
 for(const mobile of [false,true])assert.equal(new URL(ui.whatsAppUrl('600 000 000',text,mobile)).searchParams.get('text'),text);
 const link={amount_cents:5000,url:'https://example.test/pago'};
 const payment=ui.whatsAppMessage(christmas,link);
 assert.ok(payment.includes(link.url));assert.doesNotMatch(payment,/Mañana/);
 const other=ui.whatsAppMessage({...christmas,items:[{...christmas.items[0],event_slug:'otra-comida'}]});
 assert.match(other,/Tu reserva está confirmada/);assert.doesNotMatch(other,/Mañana/);
});

test('Navidad ajusta el saludo, la hora, los menús y el saldo a cada reserva',()=>{
 const message=changes=>ui.whatsAppMessage({...christmas,order:{...christmas.order,...changes}});
 const one=message({first_name:'',name:'Luz García',reservation_time:'14:30',ticket_quantity:1,child_quantity:0,total_cents:4875,paid_cents:4775,outstanding_cents:100});
 assert.match(one,/¡Hola, Luz!.*tu reserva.*14:30.*1 persona, con 1 menú de adulto\?.*48,75 €.*has abonado 47,75 € y queda 1 € pendiente/s);
 assert.doesNotMatch(one,/infantil|seréis/);
 const unpaid=message({first_name:'María José',ticket_quantity:2,child_quantity:1,occupancy_status:'pending',economic_status:'pending',total_cents:9300,paid_cents:0,outstanding_cents:9300});
 assert.match(unpaid,/María José!.*solicitud de reserva.*1 menú de adulto y 1 menú infantil.*93 €.*no hemos recibido ningún pago.*Mañana/s);
 const paid=message({economic_status:'paid',paid_cents:31600,outstanding_cents:0});
 assert.match(paid,/ya está pagada.*entradas\/pedido\/\?token=secret/s);assert.doesNotMatch(paid,/Mañana|completar el pago/);
 const free=message({economic_status:'paid',paid_cents:0,outstanding_cents:0,total_cents:0});
 assert.doesNotMatch(free,/Mañana|0 €/);
 for(const data of [{...christmas,processing_cents:19600},{...christmas,order:{...christmas.order,review_cents:12000}}]){
  assert.doesNotMatch(ui.whatsAppMessage(data),/Mañana|completar el pago/);
 }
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
