<?php
declare(strict_types=1);
// Loaded from the isolated reservation test suite after the group schema is installed.
if (!isset($p,$t) || env_value('DB_DATABASE')!=='perigallo_reservation_qa' || env_value('REDSYS_ENV')!=='test') throw new RuntimeException('QA only');

// A recorded delivery is specific to one active link. It never alters a payment or a reminder.
$deliveryBody = array_replace(fixture(),['email'=>'','quantity'=>2]);
$delivery = $t->adminCreateReservation($deliveryBody,'qa',true);
$did = (int)$delivery['order']['id'];
check($delivery['order']['payment_link_deliveries'],[],'no request before generation');
$delivery = qaPaymentLink($delivery,'65');
$initial = $delivery['order'];
$key = 'link:'.$delivery['links'][0]['id'];
$mark = ['key'=>$key,'expected_revision'=>$initial['reservation_revision'],'sent'=>true];
check(isset($initial['payment_link_deliveries'][0]['source']),false,'creating a link does not send it');
rejected(fn()=>$t->adminMarkPaymentLink($did,['key'=>'link:999999']+$mark,'qa'),'foreign link');
rejected(fn()=>$t->adminMarkPaymentLink($did,['expected_revision'=>-1]+$mark,'qa'),'stale order');
$marked = $t->adminMarkPaymentLink($did,$mark,'qa');
$proof = $marked[0];
check($proof['source'],'manual','manual confirmation');
check($t->adminReservationDetail($did)['order']['outstanding_cents'],$initial['outstanding_cents'],'confirmation does not collect');
check($t->adminOrders(200,$deliveryBody['event_id'])[0]['payment_link_deliveries'],[$proof],'list uses the same durable evidence');
rejected(fn()=>$t->adminMarkPaymentLink($did,$mark,'qa'),'duplicate confirmation');
$undo = ['sent'=>false,'mark_id'=>$proof['mark_id']]+$mark;
$undone = $t->adminMarkPaymentLink($did,$undo,'qa');
check(isset($undone[0]['source']),false,'undo a manual confirmation');
$t->adminMarkPaymentLink($did,$mark,'qa');
rejected(fn()=>$t->adminMarkPaymentLink($did,$undo,'qa'),'stale undo');
$delivery = qaPaymentLink($delivery,'65');
check(array_map(fn($l)=>$l['source']??null,$delivery['order']['payment_link_deliveries']),[null,'manual'],'split requests remain independent');
$delivery = groupAction($delivery,false,true);
$groupKey = 'group:'.$delivery['group']['id'];
check($delivery['order']['payment_link_deliveries'],[['key'=>$groupKey,'amount_cents'=>null]],'replacing fixed links resets delivery');
$groupMark = ['key'=>$groupKey,'expected_revision'=>$delivery['order']['reservation_revision'],'sent'=>true];
$t->adminMarkPaymentLink($did,$groupMark,'qa');
$form = $t->startReservationGroup(sharedToken($delivery),contribution('Ana','15'));
$inFlight = $t->adminReservationDetail($did)['order']['payment_link_deliveries'];
check(array_column($inFlight,'key'),[$groupKey],'group checkout is not a request');
callback($form);
$delivery = $t->adminReservationDetail($did);
check($delivery['order']['payment_link_deliveries'][0]['source'],'manual','group stays shared after a contribution');
check(groupAction($delivery,true)['order']['payment_link_deliveries'],[],'revoked group no longer counts');
echo "PASS manual payment link delivery, undo, split balance and groups\n";

// Exercise the sales read model without calling a transport or changing delivery jobs.
$delivery = qaPaymentLink($t->adminReservationDetail($did),'10');
$link = $delivery['links'][0];
$lid = (int)$link['id'];
$mark = ['key'=>'link:'.$lid,'expected_revision'=>$delivery['order']['reservation_revision'],'sent'=>true];
$p->prepare('UPDATE ticket_orders SET email="qa@example.invalid" WHERE id=?')->execute([$did]);
$states = fn() => $t->adminReservationDetail($did)['order']['payment_link_deliveries'];
$p->prepare('INSERT INTO email_deliveries(order_id,idempotency_key,recipient_email,subject,body,status,created_at,updated_at)
    VALUES(?,?,"qa@example.invalid","test","test","pending",NOW(),NOW())')->execute([$did,'reservation-link:'.$lid]);
foreach (['pending','failed','sent'] as $status) {
    $p->prepare('UPDATE email_deliveries SET status=?,sent_at=IF(?="sent",NOW(),NULL) WHERE idempotency_key=?')
        ->execute([$status,$status,'reservation-link:'.$lid]);
    $evidence = $states()[0];
    check($evidence['email_status'],$status,'email state');
    check($evidence['source']??null,$status==='sent'?'email':null,'only accepted mail confirms dispatch');
}
rejected(fn()=>$t->adminMarkPaymentLink($did,['sent'=>false]+$mark,'qa'),'automatic evidence cannot be removed');
$p->prepare('UPDATE ticket_orders SET email="other@example.invalid" WHERE id=?')->execute([$did]);
check($states()[0]['email_status'],'other_recipient','correction requires review');
check(isset($states()[0]['source']),false,'no sent label on a different address');
$p->prepare('UPDATE ticket_reservation_links SET expires_at=DATE_SUB(NOW(),INTERVAL 1 DAY) WHERE id=?')->execute([$lid]);
check($states(),[],'expired requests no longer count');
rejected(fn()=>$t->adminMarkPaymentLink($did,$mark,'qa'),'cannot mark expired links');
$delivery = qaPaymentLink($delivery,'10');
$p->prepare('UPDATE ticket_reservation_links SET reminder_channel="whatsapp",reminder_done_utc=UTC_TIMESTAMP() WHERE id=?')->execute([$delivery['links'][0]['id']]);
check($states()[0]['source'],'whatsapp','confirmed reminder contained this same link');
callback($t->startReservationLink($delivery['links'][0]['public_token']));
check($states(),[],'paid deposit does not count towards remaining balance');

$card = $t->adminCreateCashOrder(['payment_flow'=>'manual_card','items'=>[['ticket_type_id'=>$deliveryBody['ticket_type_id'],'quantity'=>1]]]+$deliveryBody,'qa');
$cid = (int)$card['order']['id'];
$cardMark = ['key'=>'card:'.$cid,'sent'=>true];
rejected(fn()=>$t->adminMarkPaymentLink($did,$cardMark,'qa'),'cross-order mark');
check($t->adminMarkPaymentLink($cid,$cardMark,'qa')[0]['source'],'manual','manual card checkout');
check($t->adminOrders(200,$deliveryBody['event_id'])[0]['payment_link_deliveries'][0]['source'],'manual','card mark persists in list');
echo "PASS sales link status for email, reminders, deposits and manual card orders\n";
