<?php
declare(strict_types=1);
// Reuse the isolated InnoDB fixtures and synthetic payment gateway.
require __DIR__.'/reservation-payments-test.php';

$hora=fixture(12);
$eventId=$hora['event_id'];
$type=$hora['ticket_type_id'];
$p->exec("UPDATE events SET slug=CONCAT('previous-qa-',id) WHERE slug='hora-cero-2026'");
$p->prepare("UPDATE events SET slug='hora-cero-2026' WHERE id=?")->execute([$eventId]);
$p->prepare('UPDATE ticket_types SET price_cents=10909,tax_rate=10,capacity=6 WHERE id=?')->execute([$type]);
check($t->adminReservationMeta()['shared_child_type_id'],$type,'the general tariff supports the private child menu');
$hora['quantity']=5;
$r=qaPaymentLink(pay($t->adminCreateReservation($hora,'qa',true),'60'),'220');
$id=(int)$r['order']['id'];
$key='item-'.$r['items'][0]['id'];
$group=fn(string $key,int $n,string $price,bool $child=false)=>[
    'line_key'=>$key,'ticket_type_id'=>$type,'quantity'=>$n,'unit_price_euros'=>$price,'child_menu'=>$child,
];
$edit=$hora+['expected_revision'=>$r['order']['reservation_revision'],'items'=>[
    $group($key,2,'95,25'),$group('new-1',1,'0'),$group('new-2',2,'24.50',true),
]];
rejected(fn()=>$t->adminUpdateReservation($id,$edit,'staff',false),'cannot change prices as staff');
foreach(['',null,'-1','1.235','2e4',false,'1000001'] as $bad){
    $invalid=$edit;
    $invalid['items'][2]['unit_price_euros']=$bad;
    rejected(fn()=>$t->adminUpdateReservation($id,$invalid,'qa',true),'a missing or invalid price is not a gift');
}
$invalid=$edit;
unset($invalid['items'][2]['unit_price_euros']);
rejected(fn()=>$t->adminUpdateReservation($id,$invalid,'qa',true),'child price is required');
$invalid=$edit;
$invalid['items'][2]['quantity']=4;
rejected(fn()=>$t->adminUpdateReservation($id,$invalid,'qa',true),'aggregate type capacity, including the free guest');
$invalid=$edit;
$invalid['items'][2]['line_key']=$key;
rejected(fn()=>$t->adminUpdateReservation($id,$invalid,'qa',true),'no duplicate group');
$invalid['items'][2]['line_key']='item-9876543';
rejected(fn()=>$t->adminUpdateReservation($id,$invalid,'qa',true),'no foreign order item');
$edit['people']=[
    $key=>[['position'=>1,'name'=>'Ana'],['position'=>2,'name'=>'Pedro']],
    'new-1'=>[['position'=>null,'name'=>'Luz']],
    'new-2'=>[['position'=>null,'name'=>'Leo'],['position'=>null,'name'=>'Alba']],
];
$r=$t->adminUpdateReservation($id,$edit,'qa',true);
check($r['order']['total_cents'],23950,'adult rates, invitation and children');
check($r['order']['outstanding_cents'],17950,'deposit retained');
check($r['order']['child_quantity'],2,'counts refreshed after save');
check(array_unique(array_column($r['items'],'event_slug')),['hora-cero-2026'],'all menu groups identify the event for the confirmation message');
check($r['order']['invited_quantity'],1,'one invited adult in a partially paid group');
check($r['order']['invited_child_quantity'],0,'paid children are not invitations');
check($r['links'][0]['status'],'cancelled','old amount cannot be collected');
check($r['items'][2]['ticket_type_name'],'Menú infantil','child label persisted');
check($r['items'][2]['reference_unit_price_cents'],2450,'child menu is never compared to the adult tariff');
check($r['items'][2]['unit_base_cents']+$r['items'][2]['unit_tax_cents'],2450,'child tax included');
check($r['items'][1]['unit_tax_cents'],0,'no tax on a free place');
check($t->adminGetEvent($eventId)['available'],1,'one single ticket pool');
check((int)$t->adminOrders(200,$eventId)[0]['child_quantity'],2,'child count survives reload');
check(array_column($r['attendees'],'attendee_name'),['Ana','Pedro','Luz','Leo','Alba'],'attendees attached to separate order items');
$door=$t->adminEventAttendees($eventId,true);
check(array_column($door['reserved_names'],'name'),['Ana','Pedro','Luz','Leo','Alba'],'door sheet covers adults, invitation and both child menus');
check(array_unique(array_map('intval',array_column($door['reserved_names'],'order_id'))),[$id],'all five names belong to the same reservation');
check($door['metrics']['issued'],0,'pending names are not issued tickets');
check($t->adminEventAttendees($eventId)['reserved_names'],[],'pending names excluded from access control');
$legacy=$hora+['expected_revision'=>$r['order']['reservation_revision'],'items'=>[['ticket_type_id'=>$type,'quantity'=>5]]];
rejected(fn()=>$t->adminUpdateReservation($id,$legacy,'qa',true),'old forms cannot merge separate prices');
$unauthorized=$hora+['expected_revision'=>$r['order']['reservation_revision'],'items'=>[]];
foreach($r['items'] as $line)$unauthorized['items'][]=['line_key'=>'item-'.$line['id'],'ticket_type_id'=>$type,'quantity'=>$line['quantity']];
$unauthorized['items'][1]['quantity']++;
rejected(fn()=>$t->adminUpdateReservation($id,$unauthorized,'staff',false),'cannot duplicate an invitation as staff');
$r=pay($r,'179.50');
check(activeTickets($id),5,'one QR per place');
check($t->adminEventAttendees($eventId,true)['reserved_names'],[],'issued seats do not also appear as pending on the door sheet');
$public=$t->getOrderByToken($r['order']['public_token']);
check(array_column($public['tickets'],'ticket_type_name','attendee_name')['Leo'],'Menú infantil','child name on correct ticket');
$codes=array_column($public['tickets'],'public_code','attendee_name');
$next=$hora+['expected_revision'=>$r['order']['reservation_revision'],'items'=>[]];
foreach($r['items'] as $line)$next['items'][]=$group('item-'.$line['id'],$line['quantity'],number_format($line['unit_price_cents']/100,2,'.',''));
$invalid=$next;
$invalid['items'][0]['unit_price_euros']='80';
rejected(fn()=>$t->adminUpdateReservation($id,$invalid,'qa',true),'below payments rejected');
$next['items'][0]['unit_price_euros']='95.00';
$next['items'][2]['unit_price_euros']='24.75';
$r=$t->adminUpdateReservation($id,$next,'qa',true);
check(array_column($t->getOrderByToken($r['order']['public_token'])['tickets'],'public_code','attendee_name'),$codes,'repricing keeps the same QR codes');
$gift=$hora;
$gift['request_id']=keyForTest();
$gift['items']=[$group('new-1',1,'0',true)];
rejected(fn()=>$t->adminCreateReservation($gift,'staff',false),'owner required for child pricing');
$invitation=$t->adminCreateReservation($gift,'qa',true);
check($invitation['order']['outstanding_cents'],0,'invitation is settled');
check($invitation['order']['invited_child_quantity'],1,'one invited child after create');
$orders=$t->adminOrders(200,$eventId);
check(array_sum(array_column($orders,'invited_quantity')),2,'both free seats survive reload');
check(array_sum(array_column($orders,'invited_child_quantity')),1,'only one free seat is a child');
check($invitation['payments'],[],'no fictitious payment');
check(activeTickets((int)$invitation['order']['id']),1,'invited child gets a valid ticket');
check($invitation['order']['id'],$t->adminCreateReservation($gift,'qa',true)['order']['id'],'retry preserves same invitation');
check($t->adminGetEvent($eventId)['available'],0,'invited child fills last seat');
$other=fixture();
$other['items']=[array_replace($gift['items'][0],['ticket_type_id'=>$other['ticket_type_id']])];
rejected(fn()=>$t->adminCreateReservation($other,'qa',true),'only Hora Cero supports shared child menu');
echo "PASS Hora Cero, shared inventory, price groups, invitations, deposit, QR and permissions\n";
