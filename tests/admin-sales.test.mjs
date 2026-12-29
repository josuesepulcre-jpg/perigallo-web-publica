import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import vm from 'node:vm';
import {test} from 'node:test';
import assert from 'node:assert/strict';
const source = readFileSync(new URL('../assets/js/admin-backoffice.js', import.meta.url), 'utf8');
const ctx = vm.createContext({Intl, Date, URL, window: {location: {origin:'https://example.test', hostname:'example.test'}}, document:{addEventListener:()=>{},body:{getAttribute:()=> 'manual'}}});
// Exercise the real closure functions without starting the browser UI or making API calls.
vm.runInContext(source.replace('  initTicketShare();', `  globalThis.sales = {metrics, renderLeadFormAdmin, isFiscalOrder, billingOrderRow, isClosedOrder, isDoorPaymentPending, isExpiredReservation, isPendingReservation, isSoldOrder, canOpenPayment, salesOrderMatches, salesRows, orderOrigin, orderNotes, orderContactUrl, nativeChatUrl, cashWhatsAppUrl, orderActions, renderOrdersRows, renderCalendarBookings, reservationDateText, eventCard}; state.session = {role:'admin'}; return;\n  initTicketShare();`), ctx);
vm.runInContext(readFileSync(new URL('../assets/js/admin-reservations.js', import.meta.url), 'utf8'), ctx);
ctx.location = ctx.window.location;
const s = ctx.sales;
const pending = {id:1, name:'Cliente de prueba', status:'pending', payment_status:'pending', sales_channel:'manual_card', public_token:'test-token', phone:'+34 600 000 000', reservation_expires_at:'2099-12-25 14:00:00', cash_payment_notes:'[season-op:test-operation][request:abc] Mesa junto a la ventana', total_cents:13000, ticket_quantity:2};
const paid = {...pending, status:'paid', payment_status:'paid'};
const expired = {...pending, reservation_expires_at:'2000-01-01 12:00:00'};
const door = {...pending, sales_channel:'cash', order_status:'confirmed', reservation_expires_at:null};
test('initial view includes unpaid web reservations, paid sales and confirmed pay-at-door sales',()=>{
 for(const order of [pending, paid, door]) assert.equal(s.salesOrderMatches(order,'open'),true);
 assert.equal(s.salesOrderMatches(pending,'active'),false);
 assert.equal(s.salesOrderMatches(pending,'pending'),true);
 assert.equal(s.salesOrderMatches(door,'pending'),false);
 assert.equal(s.salesOrderMatches(door,'door-pending'),true);
});
test('expired, cancelled, refunded and test reservations do not inflate the operational view',()=>{
 for(const order of [expired,{...pending,status:'cancelled'},{...paid,status:'refunded'},{...pending,is_test:1}]) assert.equal(s.salesOrderMatches(order,'open'),false);
 assert.equal(s.salesOrderMatches(expired,'expired'),true);
 assert.equal(s.salesOrderMatches(expired,'pending'),false);
 assert.equal(s.salesOrderMatches({...paid,is_test:1},'tests'),true);
 assert.equal(s.salesOrderMatches({...paid,is_test:1},'all'),false);
 assert.equal(s.isExpiredReservation(paid),false);
});
test('expiry uses Madrid winter and summer time, including the exact expiry boundary',()=>{
 assert.equal(s.isExpiredReservation({...pending,reservation_expires_at:'2026-11-10 20:00:00'}, new Date('2026-11-10T18:59:59Z')), false);
 assert.equal(s.isExpiredReservation({...pending,reservation_expires_at:'2026-11-10 20:00:00'}, new Date('2026-11-10T19:00:00Z')), true);
 assert.equal(s.isExpiredReservation({...pending,reservation_expires_at:'2026-07-10 20:00:00'}, new Date('2026-07-10T18:00:00Z')), true);
 assert.match(s.reservationDateText('2026-11-10 20:00:00'), /20:00/);
});
test('payment links appear only for live manual-card reservations with a public token',()=>{
 assert.equal(s.canOpenPayment(pending),true);
 for(const order of [paid,expired,{...pending,status:'cancelled'},{...pending,sales_channel:'cash'},{...pending,sales_channel:'web'},{...pending,public_token:''}]) {
  assert.equal(s.canOpenPayment(order),false);
  assert.doesNotMatch(s.orderActions(order),/Abrir enlace de pago|copy-payment-link|send-manual-card/);
 }
 assert.match(s.orderActions(pending),/Abrir enlace de pago/);
 assert.match(s.orderActions(pending),/token=test-token&amp;pay=1/);
});
test('buyer contact and origin are readable, escaped and do not expose internal reservation markers',()=>{
 assert.equal(s.orderOrigin(pending),'Reserva web');
 assert.equal(s.orderNotes(pending),'Mesa junto a la ventana');
 assert.equal(s.orderNotes({...pending,cash_payment_notes:'[season-op:x][request:y]'}),'');
 const html=s.renderOrdersRows([{...pending,name:'<script>alert(1)</script>'}],false);
 assert.doesNotMatch(html,/<script>|season-op|request:abc/);
 assert.match(html,/&lt;script&gt;/);
 assert.match(html,/Contacto: \+34 600 000 000/);
 assert.match(html,/Reserva pendiente de pago/);
 assert.equal(s.orderContactUrl({phone:'0034 600 000 000'}),'whatsapp://send?phone=34600000000');
 assert.equal(s.orderContactUrl({phone:'600 000 000'}),'whatsapp://send?phone=34600000000');
 assert.equal(s.orderContactUrl({phone:'sin teléfono'}),'');
});
test('el panel abre la app instalada con el destinatario, los saltos y el enlace de pago intactos',()=>{
 const native=new URL(s.cashWhatsAppUrl({...pending,name:'Inés & José'}));
 assert.equal(native.protocol,'whatsapp:');
 assert.equal(native.hostname,'send');
 assert.equal(native.searchParams.get('phone'),'34600000000');
 assert.match(native.searchParams.get('text'),/Inés & José,\n\n.*token=test-token&pay=1/s);
 const html=s.orderActions(paid);
 assert.match(html,/href="whatsapp:\/\/send\?phone=34600000000">Abrir chat/);
 assert.doesNotMatch(html,/web\.whatsapp\.com|wa\.me\//);
});
test('cash collection is not presented as proof of WhatsApp delivery',()=>{
 const html=s.renderOrdersRows([{...paid,sales_channel:'cash',cash_payment_status:'paid'}],false);
 assert.match(html,/envío manual sin verificar/);
 assert.doesNotMatch(html,/WhatsApp Enviado manualmente/);
 assert.doesNotMatch(s.orderActions({...expired,sales_channel:'cash'}),/Registrar cobro|Confirmar venta/);
});

test('event overview shows reserved and remaining seats and occupancy includes reservations',()=>{
 const html=s.eventCard({id:5,title:'Evento',slug:'evento',sold:2,reserved:3,available:5,capacity:10},false);
 assert.match(html,/3<\/strong> plazas reservadas · 5 disponibles/);
 assert.match(html,/50% ocupado/);
 assert.match(html,/\/admin\/ventas\/\?event=5/);
});

test('event card distinguishes ticket quota from physical capacity',()=>{const html=s.eventCard({id:4,title:'Hora Cero',capacity:100,ticket_capacity:80,available:74,sold:0,reserved:6},false);assert.match(html,/74 disponibles/);assert.match(html,/100 aforo · 80 cupo habilitado · 8% ocupado/);assert.doesNotMatch(html,/94 disponibles/);});

test('el desglose de plazas cuenta solo las reservas y ventas comprometidas', () => {
 const summary = orders => ctx.window.PerigalloReservations.summary(orders, s);
 const reservation = {is_reservation:true, occupancy_status:'confirmed', ticket_quantity:'3', child_quantity:'1'};
 const sale = {...paid, ticket_quantity:2, child_quantity:1};
 const rows = [reservation, sale, {...pending, child_quantity:1}, {...reservation, occupancy_status:'expired'},
  {...reservation, occupancy_status:'cancelled'}, {...sale, is_test:1}, {...sale, status:'cancelled'}];
 assert.match(summary(rows), /Plazas comprometidas<\/span><strong>7<\/strong><small>4 adultos · 3 niños<\/small>/);
 assert.match(summary([sale]), /1 adulto · 1 niño/);
 assert.match(summary([]), /0 adultos · 0 niños/);
});

test('facturación muestra solo la tarjeta en una reserva parcial y no ofrece reemitir el pedido',()=>{
 const partial={...pending,environment:'production',sales_channel:'reservation',total_cents:48000,holded_by_receipt:true,
  payments_by_method:{card_online:6000,card_present:6000,cash:2000},holded_status:'pending'};
 assert.equal(s.isFiscalOrder(partial),true);
 assert.equal(s.isFiscalOrder({...partial,is_test:1}),false);
 const row=s.billingOrderRow(partial);
 assert.match(row,/120,00/);
 assert.match(row,/Tickets de tarjeta/);
 assert.doesNotMatch(row,/480,00|data-billing-retry/);
});

test('la edición distingue las solicitudes activas del historial y respeta los permisos de cierre',()=>{
 const ui=ctx.window.PerigalloReservations;
 const link={id:7,amount_cents:'6500',status:'processing'};
 assert.doesNotMatch(ui.cancelAction(link,false),/<button/);
 assert.match(ui.cancelAction(link,true),/data-res-cancel-link="7"/);
 assert.match(ui.cancelAction({...link,status:'pending'},false),/Cancelar solicitud de pago/);
 for(const status of ['cancelled','expired','paid'])assert.equal(ui.cancelAction({...link,status},true),'');
 const data={order:{outstanding_cents:19500},links:[link,{...link,status:'pending'},{...link,status:'paid'}]};
 assert.equal(ui.availableForLink(data),6500);
 data.links[0]={...link,status:'cancelled'};
 data.links[1]={...link,status:'cancelled'};
 data.order.outstanding_cents=13000;
 assert.equal(ui.availableForLink(data),13000);
});

test('un enlace desactivado se puede sustituir sin ofrecer el pago mientras se verifica el anterior',()=>{
 const ui=ctx.window.PerigalloReservations;
 const link={id:8,status:'processing',amount_cents:60000};
 assert.match(ui.cancelAction(link,true),/Desactivar enlace/);
 link.withdrawn=true;
 assert.match(ui.cancelAction(link,true),/Confirmar que no hubo cargo/);
 assert.doesNotMatch(ui.cancelAction(link,false),/<button/);
 const data={order:{outstanding_cents:123500},links:[link]};
 assert.equal(ui.availableForLink(data),123500);
 const next={status:'pending',amount_cents:60000,waiting_for_previous:true,url:'https://example.test/nuevo'};
 data.links.push(next);
 assert.equal(ui.availableForLink(data),0);
 assert.match(ui.whatsAppMessage(data,next),/solo permitirá pagar cuando se confirme que no hubo cargo/);
});

test('las listas de ventas y calendario muestran la hora indicada en la reserva',()=>{
 const order={...pending,is_reservation:true,sales_channel:'reservation',reservation_time:'14:45',occupancy_status:'confirmed'};
 for(const render of [s.renderOrdersRows,s.renderCalendarBookings]){
  assert.match(render([order]),/Hora de la reserva <time>14:45/);
  assert.doesNotMatch(render([{...order,reservation_time:null}]),/Hora de la reserva/);
 }
});

test('cancelar desde la lista archiva la reserva incluso cuando se conservan pagos o invitaciones',()=>{
 const ui=ctx.window.PerigalloReservations;
 for (const [economic_status,total_cents,paid_cents] of [['pending',12000,0],['partial',12000,5000],['paid',12000,12000],['paid',0,0]]) {
  const order={...(economic_status==='paid'?paid:pending),is_reservation:true,sales_channel:'reservation',occupancy_status:'confirmed',economic_status,total_cents,paid_cents};
  const cancelled={...order,status:'cancelled',occupancy_status:'cancelled',reminder_link_ids:[4]};
  for(const render of [s.renderOrdersRows,s.renderCalendarBookings,ui.table]){
   assert.match(render([order]),/data-reservation-cancel="1">Cancelar reserva/);
   assert.doesNotMatch(render([cancelled]),/data-reservation-(cancel|edit)|Recordatorio de WhatsApp listo/);
  }
  assert.equal(s.salesOrderMatches(order,'reservations'),true);
  assert.equal(s.salesOrderMatches(order,'cancelled'),false);
  for(const filter of ['open','reservations','active','pending','no-delivery','expired'])assert.equal(s.salesOrderMatches(cancelled,filter),false);
  for(const filter of ['cancelled','all'])assert.equal(s.salesOrderMatches(cancelled,filter),true);
  assert.equal(s.salesOrderMatches({...cancelled,is_test:1},'cancelled'),false);
  const html=s.renderOrdersRows([cancelled]);
  assert.match(html,/Cancelada/);
  assert.match(html,/Ver reserva y pagos/);
  assert.doesNotMatch(html,/Pendiente|Invitación|Caduca:/);
 }
 assert.doesNotMatch(ui.actions({...expired,occupancy_status:'expired'}),/data-reservation-cancel/);
 assert.doesNotMatch(s.renderOrdersRows([paid]),/data-reservation-cancel/);
});

test('el desglose infantil y la edición directa están disponibles desde los listados',()=>{
 const ui=ctx.window.PerigalloReservations;
 const order={...pending,is_reservation:true,sales_channel:'reservation',child_quantity:1,occupancy_status:'confirmed'};
 for(const render of [s.renderOrdersRows,s.renderCalendarBookings,ui.table]){
  const html=render([order]);
  assert.match(html,/1 menú infantil/);
  assert.match(html,/data-reservation-edit="1"/);
  assert.doesNotMatch(render([{...order,child_quantity:0,occupancy_status:'cancelled'}]),/menú infantil|data-reservation-edit/);
 }
 assert.match(ui.table([{...order,child_quantity:2}]),/2 menús infantiles/);
});

test('una invitación conserva sus plazas sin computarse como cobro y WhatsApp agrupa los precios',()=>{
 const ui=ctx.window.PerigalloReservations;
 const order={...paid,is_reservation:true,sales_channel:'reservation',ticket_quantity:3,child_quantity:1,total_cents:0,paid_cents:0,economic_status:'paid',occupancy_status:'confirmed'};
 assert.match(ui.pill(order),/Invitación/);
 const cards=ui.summary([order],s);
 assert.match(cards,/2 adultos · 1 niño/);
 assert.match(cards,/Reservas pagadas<\/span><strong>0/);
 assert.match(cards,/Reservas de invitación<\/span><strong>1/);
 const items=['Adulto','Adulto','Menú infantil'].map(ticket_type_name=>({ticket_type_name,quantity:1}));
 assert.match(ui.whatsAppMessage({order,items}),/2 × Adulto, 1 × Menú infantil/);
});

test('Hora Cero cuenta personas invitadas dentro de adultos e infantiles, también en reservas mixtas',()=>{
 const summary=orders=>ctx.window.PerigalloReservations.summary(orders,s,{slug:'hora-cero-2026'});
 const mixed={is_reservation:true,occupancy_status:'confirmed',economic_status:'partial',ticket_quantity:'8',child_quantity:'3',invited_quantity:'3',invited_child_quantity:'1',total_cents:45000,paid_cents:3000};
 const free={...mixed,economic_status:'paid',ticket_quantity:4,child_quantity:1,invited_quantity:4,invited_child_quantity:1,total_cents:0,paid_cents:0};
 const html=summary([mixed,free,{...paid,ticket_quantity:2,child_quantity:1,invited_quantity:0},
  {...free,is_test:1},{...free,occupancy_status:'expired'},{...mixed,occupancy_status:'cancelled'}]);
 assert.match(html,/Plazas comprometidas<\/span><strong>14</);
 assert.match(html,/Adultos<\/span><strong>9<\/strong><small>5 con invitación/);
 assert.match(html,/Menús infantiles<\/span><strong>5<\/strong><small>2 con invitación/);
 assert.match(html,/Personas invitadas<\/span><strong>7<\/strong><small>Incluidas en el total/);
 assert.doesNotMatch(html,/Reservas de invitación/);
 assert.match(summary([]),/Personas invitadas<\/span><strong>0</);
 assert.match(summary([{...mixed,invited_quantity:0,invited_child_quantity:0,paid_cents:0}]),/Personas invitadas<\/span><strong>0</);
});

const christmas={
 order:{first_name:'Eva',name:'Eva Ejemplo',ticket_quantity:'6',child_quantity:2,occupancy_status:'confirmed',
  economic_status:'partial',total_cents:31600,paid_cents:12000,outstanding_cents:19600,public_token:'secret',redsys_order:'R-1',event_title:'El día de Navidad'},
 items:[{event_slug:'navidad-2026',ticket_type_name:'Menú de adultos',quantity:4},{event_slug:'navidad-2026',ticket_type_name:'Menú infantil',quantity:2}]
};
test('Navidad prepara la reconfirmación con los importes de la ficha y sin enlace de cobro',()=>{
 const ui=ctx.window.PerigalloReservations;
 const text=ui.whatsAppMessage(christmas);
 for(const part of ['¡Hola, Eva!','Perigallo, en Finca La Llaguna','25 de diciembre','¿Nos confirmas que seréis 6 personas, con 4 menús de adulto y 2 menús infantiles?',
  '316 €','Ya habéis abonado 120 € y quedan 196 € pendientes.','Mañana te enviaremos por aquí el enlace para completar el pago.'])assert.ok(text.includes(part),part);
 assert.doesNotMatch(text,/Ejemplo|https?:|secret|R-1/);
 const chat=new URL(s.nativeChatUrl('34600000000',text));
 assert.equal(chat.protocol,'whatsapp:');
 assert.equal(chat.searchParams.get('text'),text);
 const link={amount_cents:5000,url:'https://example.test/pago'};
 const payment=ui.whatsAppMessage(christmas,link);
 assert.ok(payment.includes(link.url));assert.doesNotMatch(payment,/Mañana/);
 const other=ui.whatsAppMessage({...christmas,items:[{...christmas.items[0],event_slug:'otra-comida'}]});
 assert.match(other,/Tu reserva está confirmada/);assert.doesNotMatch(other,/Mañana/);
});

test('Navidad ajusta el saludo, la hora, los menús y el saldo a cada reserva',()=>{
 const ui=ctx.window.PerigalloReservations;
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

test('el mensaje de saldo de Navidad usa solo el importe y el enlace de esa reserva',()=>{
 const ui=ctx.window.PerigalloReservations;
 const link={id:12,status:'pending',amount_cents:'19600',url:'https://example.test/entradas/pago-reserva/?token=demo-12'};
 const data={...christmas,links:[{status:'paid',amount_cents:12000},link]};
 const balance=ui.christmasBalance(data);
 assert.equal(balance.due,19600);
 assert.equal(balance.link,link);
 const text=ui.whatsAppMessage(data,link);
 assert.match(text,/¡Hola, Eva!.*Perigallo.*Finca La Llaguna.*25 de diciembre.*196 €.*no repitas el pago/s);
 assert.ok(text.split('\n').includes(link.url));
 const chat=new URL(s.nativeChatUrl('34600000000',text));
 assert.equal(chat.protocol,'whatsapp:');
 assert.equal(chat.searchParams.get('phone'),'34600000000');
 assert.equal(chat.searchParams.get('text'),text);
 assert.doesNotMatch(text,/Mañana|120 €|316 €|Ejemplo|secret|null|undefined|válido hasta/);
 const other={...link,amount_cents:5325,expires_at:'2026-12-24 20:15:00',url:'https://example.test/entradas/pago-reserva/?token=otra'};
 const another=ui.whatsAppMessage({...christmas,order:{...christmas.order,first_name:'Luz',outstanding_cents:5325},links:[other]},other);
 assert.match(another,/Luz.*53,25 €.*token=otra.*24\/12\/2026 a las 20:15/s);
 assert.doesNotMatch(another,/Eva|demo-12|196 €/);
});

test('la acción de saldo solo prepara un enlace por el total pendiente y no sustituye pagos parciales',()=>{
 const ui=ctx.window.PerigalloReservations;
 const data={...christmas,links:[{status:'paid'},{status:'cancelled'},{status:'expired'},{status:'failed'}]};
 assert.equal(ui.christmasBalance(data).link,null);
 assert.equal(ui.christmasBalance(data).due,19600);
 const link={status:'pending',amount_cents:19600,url:'https://example.test/pago'};
 for(const change of [{occupancy_status:'expired'},{occupancy_status:'cancelled'},{outstanding_cents:0},{economic_status:'paid'},{review_cents:1},{credit_cents:1}]){
  assert.equal(ui.christmasBalance({...data,order:{...data.order,...change}}),null);
 }
 for(const change of [{processing_cents:1},{withdrawn_cents:1},{items:[{event_slug:'ano-nuevo-2027'}]},
  {links:[link,link]},...[{status:'processing'},{amount_cents:10000},{amount_cents:20000},{waiting_for_previous:true},{withdrawn:true},{url:null}]
    .map(values=>({links:[{...link,...values}]}))]){
  assert.equal(ui.christmasBalance({...data,...change}),null);
 }
});

vm.runInContext(readFileSync(new URL('../assets/js/admin-event-sheets.js',import.meta.url),'utf8'),ctx);
const sheets=ctx.window.PerigalloEventSheets;
function sheetRows(orders,guests=[]){
 const active=ctx.window.PerigalloReservations.committedOrdersForEvent(orders,s);
 return sheets.prepare(active,guests,s.orderNotes);
}
test('las hojas cuadran con el resumen e incluyen ampliaciones y notas por referencia sin duplicar plazas',()=>{
 const manual={...pending,id:2,sales_channel:'reservation',name:'Lucía Sol',is_reservation:true,occupancy_status:'confirmed',
  ticket_quantity:4,child_quantity:1,invited_quantity:1,outstanding_cents:5500,redsys_order:'R2',cash_payment_notes:'Trona'};
 const web={...paid,id:3,name:'  LUCIA   SOL ',phone:'0034 600000000',redsys_order:'R3'};
 const free={...manual,id:4,name:'Nora',ticket_quantity:2,child_quantity:1,invited_quantity:2,total_cents:0,outstanding_cents:0,redsys_order:'R4'};
 const rows=sheetRows([manual,web,web,free,{...manual,id:7,is_test:1},{...manual,id:8,occupancy_status:'cancelled'},
  {...manual,id:9,occupancy_status:'expired'},{...web,id:10,status:'refunded'},expired],[
  {order_id:3,name:'Álex',status:'issued',access_status:'inside'},{order_id:3,name:'Baja',status:'cancelled'},
  {order_id:2,name:'Marta',status:'reserved'}]);
 const report=sheets.makeReport(rows);
 assert.equal(report.orders,3);
 assert.equal(report.lines.length,2);
 assert.deepEqual({...report.totals},{people:8,adults:6,children:2,invited:3,inside:1,due:5500});
 const [first,second]=report.lines;
 assert.deepEqual([...first.notes],['R2 · Trona','R3 · Mesa junto a la ventana']);
 assert.equal(first.people,6);
 assert.match(first.companions.join(' '),/Marta.*Álex/);
 assert.equal(second.balance[0],'Invitación');
 assert.equal(sheets.makeReport(rows,false).lines.length,3);
 assert.doesNotMatch(sheets.csv(report),/600000000|season-op|request:|Baja/);
});
test('la agrupación distingue homónimos, admite correo y no une contactos vacíos o ambiguos',()=>{
 const order=(id,phone='',email='',name='José Ruiz')=>({...paid,id,phone,email,name,redsys_order:'P'+id});
 const group=orders=>sheets.makeReport(sheetRows(orders)).lines.length;
 assert.equal(group([order(1),order(2)]),2);
 assert.equal(group([order(1,'611222333'),order(2,'611222334')]),2);
 assert.equal(group([order(1,'611222333'),order(2,'611222333','','Otra persona')]),2);
 assert.equal(group([order(1,'','mesa@example.org'),order(2,'','MESA@EXAMPLE.ORG')]),1);
 assert.equal(group([order(1,'611222333','a@b.es'),order(2,'','a@b.es'),order(3,'611222334','a@b.es')]),3);
 const csv=sheets.csv(sheets.makeReport(sheetRows([{...order(4),cash_payment_notes:'=1+2; "prueba"'}])));
 assert.match(csv,/"'=1\+2; ""prueba"""/);
 assert.match(csv,/"TOTAL";"1";"2";"2";"0";"0"/);
});

test('los PDF conservan los grupos al pasar de página, con una casilla por persona en puerta',()=>{
 const {jsPDF}=createRequire(import.meta.url)('../assets/vendor/jspdf.umd.min.js');
 const orders=Array.from({length:50},(_,i)=>({...paid,id:i+1,name:i<5?'Alicia Grupo':'Familia '+i,
  redsys_order:'REF-'+i,ticket_quantity:i===0?125:3,cash_payment_notes:i<5?'Mesa con trona. '.repeat(60)+'FIN-'+i:'Nota '+i}));
 const report=sheets.makeReport(sheetRows(orders));
 let pages,boxes,printed;
 ctx.window.jspdf={jsPDF:function(options){
  const doc=new jsPDF(options),rect=doc.rect.bind(doc),text=doc.text.bind(doc);
  doc.rect=(x,y,w,h,...rest)=>{if(w===h)boxes++;return rect(x,y,w,h,...rest);};
  doc.text=(s,x,y,options)=>{assert.ok(y<=203);printed.push(s);return text(s,x,y,options);};
  doc.save=()=>{pages=doc.getNumberOfPages();};
  return doc;
 }};
 try{
  for(const kind of ['summary','door']){
   boxes=0;printed=[];pages=0;
   sheets.download(report,kind,'Evento de prueba','prueba');
   assert.ok(pages>2);
   assert.equal(boxes,kind==='door'?272:0);
   assert.equal(printed.filter(line=>line==='NOMBRE').length,pages);
   assert.ok(printed.includes('Nota 49'));
   for(let i=0;i<5;i++)assert.ok(printed.some(line=>line.includes('FIN-'+i)));
  }
 }finally{delete ctx.window.jspdf;}
});

test('la entrega parcial exige dos canales disponibles y un envío acreditado',()=>{
 const mail={...paid,email:'cliente@example.test',email_delivery_status:'sent'};
 const both={...mail,whatsapp_consent:1,whatsapp_delivery_status:'queued'};
 const noAddress={...paid,email:'',email_delivery_status:'pending'};
 assert.equal(s.salesOrderMatches(both,'partial-delivery'),true);
 assert.equal(s.salesOrderMatches({...both,whatsapp_delivery_status:'read'},'partial-delivery'),false);
 for(const row of [mail,noAddress,{...noAddress,whatsapp_consent:1,whatsapp_delivery_status:'sent'}]){
  assert.equal(s.salesOrderMatches(row,'partial-delivery'),false);
 }
 assert.equal(s.salesOrderMatches(noAddress,'no-delivery'),true);
 for(const row of [pending,expired,{...paid,status:'cancelled'},mail]){
  assert.equal(s.salesOrderMatches(row,'no-delivery'),false);
 }
 const html=s.renderOrdersRows([noAddress],false);
 assert.match(html,/Sin correo/);
 assert.doesNotMatch(html,/Email Pendiente|Reenviar correo|Marcar correo enviado/);
});

test('la vista de saldo incluye anticipos y puerta, excluye canceladas y separa invitaciones',()=>{
 const partial={...pending,id:2,is_reservation:true,occupancy_status:'confirmed',economic_status:'partial',paid_cents:5000,outstanding_cents:8000};
 const cancelled={...partial,id:3,occupancy_status:'cancelled',status:'cancelled'};
 const free={...partial,id:4,status:'paid',payment_status:'paid',economic_status:'paid',paid_cents:0,total_cents:0,outstanding_cents:0};
 const rows=[partial,cancelled,free,door,expired,paid];
 assert.deepEqual(Array.from(s.salesRows(rows,'all','due','','balance')), [door,partial]);
 assert.deepEqual(Array.from(s.salesRows(rows,'open','invited')), [free]);
 assert.deepEqual(Array.from(s.salesRows(rows,'open','paid')), [paid]);
 assert.equal(rows[0],partial);
 const html=s.renderOrdersRows([partial],false);
 assert.match(html,/Faltan 80,00/);
 assert.match(html,/Pagado 50,00/);
 assert.equal(html.match(/data-reservation-open/g).length,1);
 assert.match(html,/aria-controls="sale-info-2".*id="sale-info-2" hidden.*data-reservation-cancel/);
 assert.doesNotMatch(s.renderOrdersRows([cancelled],false),/Faltan|data-reservation-cancel/);
});

test('la búsqueda ignora tildes y separadores del teléfono y admite referencias y notas',()=>{
 const row={...pending,name:'Óscar Ibáñez',phone:'+34 600 000 001',redsys_order:'R-482',cash_payment_notes:'Menú especial'};
 for (const term of ['oscar ibáñez','600000001','600-000-001','r-482','menu especial']) {
  assert.equal(s.salesRows([row],'open','',term).length,1,term);
 }
 assert.equal(s.salesRows([row],'open','','600000002').length,0);
});

test('la ficha seleccionable solo ofrece registrar pagos con saldo activo y sin incidencias',()=>{
 const row={...pending,is_reservation:true,sales_channel:'reservation',occupancy_status:'confirmed',
  economic_status:'partial',paid_cents:5000,outstanding_cents:8000,name:'Ángela <Prueba>',phone:'+34 600 000 000'};
 const html=s.renderOrdersRows([row],false);
 assert.match(html,/data-sale-id="1" aria-expanded="false" aria-controls="sale-info-1"/);
 assert.match(html,/data-reservation-pay="1"/);
 assert.match(html,/max="13000" value="5000"/);
 assert.match(html,/href="tel:\+34600000000"/);
 assert.doesNotMatch(html,/<Prueba>/);
 for(const change of [{review_cents:100},{credit_cents:500},{occupancy_status:'cancelled'},
  {status:'expired',occupancy_status:'expired'},{economic_status:'paid',outstanding_cents:0}]){
  assert.doesNotMatch(s.renderOrdersRows([{...row,...change}],false),/data-reservation-pay=/);
 }
});

test('el panel ordena las próximas fechas y separa los eventos de prueba y los borradores',()=>{
  vm.runInContext(readFileSync(new URL('../assets/js/public-agenda.js', import.meta.url), 'utf8'), ctx);
  const event = {status:'published', starts_at:'2099-12-01 10:00:00', available:10};
  const data = s.metrics([
    event, {...event, starts_at:'2099-01-02 12:00:00',available:3},
    {...event, status:'cancelled'}, {...event, effective_status:'archived'},
    {...event, status:'draft'}, {...event, is_test:true, revenue_cents:9000},
    {...event, starts_at:'2020-06-01 10:00:00', revenue_cents:4500}
  ]);
  assert.equal(data.upcoming.length,2);
  assert.equal(data.upcoming[0].available,3);
  assert.equal(data.pending,13);
  assert.equal(data.drafts,1);
  assert.equal(data.revenue,4500);
  assert.equal(s.metrics([{...event,status:'draft'}]).upcoming.length,0);
});

test('las solicitudes se pueden leer y filtrar sin pedidos y sin reemplazar el formulario',()=>{
  const root = {querySelector:()=>null};
  const lead = {id:37, name:'Ana & Luis', status:'new',event_type:'Boda',
    answers:{answers:{'q-ciudad':'<Murcia>'},multi_select:{estilo:['Exterior','Noche']},years_together:0}};
  s.renderLeadFormAdmin(root,{},[lead],null);
  assert.match(root.innerHTML,/Ana &amp; Luis/);
  assert.match(root.innerHTML,/data-lead-open="37"/);
  const initial = root.innerHTML, rows = {}, detail = {};
  root.querySelector = selector => selector === '[data-lead-requests]' ? rows : detail;
  root.querySelectorAll = () => [];
  s.renderLeadFormAdmin(root,{},[],lead);
  assert.equal(root.innerHTML,initial);
  assert.match(rows.innerHTML,/no hay solicitudes/i);
  assert.match(detail.innerHTML,/Ana &amp; Luis/);
  assert.match(detail.innerHTML,/&lt;Murcia&gt;/);
  assert.match(detail.innerHTML,/Exterior · Noche/);
  assert.match(detail.innerHTML,/Años juntos<\/dt><dd>0<\/dd>/);
});

test('el filtro de enlaces distingue los cobros de los envíos y solo muestra saldos activos',()=>{
 const reservation={...pending,is_reservation:true,sales_channel:'reservation',occupancy_status:'confirmed',
  economic_status:'partial',paid_cents:3000,outstanding_cents:10000,email_delivery_status:'sent',whatsapp_delivery_status:'delivered'};
 const link={key:'link:8',amount_cents:10000};
 const sent={...link,source:'email',sent_at:'2026-12-29 12:15:00'};
 const orders=[[],[link],[sent],[{...link,email_status:'failed'}],[{...link,email_status:'pending'}],
  [{...link,processing:true}],[sent,{...link,key:'link:9'}],[{...link,source:'manual',mark_id:4}]]
  .map((payment_link_deliveries,i)=>({...reservation,payment_link_deliveries,id:i+1,name:'Persona '+(i+1)}));
 const inputs=[...orders,paid,door,expired,{...orders[0],is_test:1},{...orders[0],occupancy_status:'cancelled'},
  {...orders[0],occupancy_status:'expired'},{...orders[0],outstanding_cents:0}];
 assert.deepEqual([...s.salesRows(inputs,'open','link-due','')].map(o=>o.id),[1,2,4,5,7]);
 assert.deepEqual([...s.salesRows(inputs,'open','link-due','persona 4')].map(o=>o.id),[4]);
 const render=i=>s.renderOrdersRows([orders[i-1]],false);
 assert.match(render(1),/Sin enlace/);
 assert.doesNotMatch(render(1),/data-sale-mark/);
 assert.match(render(2),/Sin confirmar.*Marcar como enviado/);
 assert.match(render(3),/Enlace enviado.*Enviado por correo/);
 assert.doesNotMatch(render(3),/data-sale-mark/);
 assert.match(render(4),/Envío fallido/);
 assert.match(render(5),/Revisar envío/);
 assert.match(s.renderOrdersRows([{...orders[4],payment_link_deliveries:[{...link,email_status:'other_recipient'}]}],false),/Revisar envío.*correo anterior/);
 assert.match(render(6),/Pago en curso/);
 assert.match(render(7),/1 de 2 enviados/);
 assert.match(render(8),/Enlace enviado.*Deshacer marca/);
 assert.doesNotMatch(s.renderOrdersRows([paid,door,expired],false),/sale-link-label|data-sale-mark/);
});
