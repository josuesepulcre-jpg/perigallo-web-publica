<?php
declare(strict_types=1);
namespace Perigallo\Ticketing {
    function mail($to,$subject,$body,$headers): bool {
        $GLOBALS['reservation_test_messages'][]=compact('to','subject','body','headers');
        return $GLOBALS['reservation_test_mail_success']??true;
    }
}
namespace {
require dirname(__DIR__).'/api/src/bootstrap.php';
use Perigallo\Ticketing\{Database,Ticketing,Redsys,Mailer};
if(env_value('DB_DATABASE')!=='perigallo_reservation_qa'||!in_array(env_value('DB_HOST'),['127.0.0.1','localhost'],true)||env_value('APP_ENV')==='production')throw new RuntimeException('Isolated QA database required');
putenv('REDSYS_ENV=test');putenv('PAYMENT_ENVIRONMENT=sandbox');putenv('REDSYS_MERCHANT_CODE=999008881');putenv('REDSYS_TERMINAL=1');putenv('REDSYS_TEST_SECRET_KEY='.base64_encode(str_repeat('q',24)));
$p=Database::pdo();$t=new Ticketing($p,new Redsys(),new Mailer());
function verify($condition,$label){if(!$condition)throw new RuntimeException($label);}
function keyId(){return bin2hex(random_bytes(16));}
$e=$t->adminCreateEvent(['title'=>'Cena & local','capacity'=>40]);$id=(int)$e['id'];
$p->prepare('UPDATE events SET status="published",visible=1,starts_at="2026-12-25 14:00:00",location="Finca La Llaguna" WHERE id=?')->execute([$id]);
$type=$t->adminCreateTicketType($id,['name'=>'Adulto','price_cents'=>6500,'capacity'=>40,'tax_rate'=>0]);
$p->prepare('UPDATE ticket_types SET status="on_sale",visible=1 WHERE id=?')->execute([$type['id']]);
$r=$t->adminCreateReservation(['request_id'=>keyId(),'event_id'=>$id,'ticket_type_id'=>$type['id'],'first_name'=>'Prueba','last_name'=>'Correo','phone'=>'600000000','email'=>'qa@example.invalid','quantity'=>8],'qa',true);
$order=(int)$r['order']['id'];
$r=$t->adminReservationPayment($order,['request_id'=>keyId(),'expected_revision'=>$r['order']['reservation_revision'],'amount_euros'=>'120','method'=>'cash'],'qa');
$body=['request_id'=>keyId(),'expected_revision'=>$r['order']['reservation_revision'],'amount_euros'=>'200'];
$r=$t->adminReservationLink($order,$body,'qa');$link=(int)$r['links'][0]['id'];
verify($r['reservation_email']['status']==='sent','automatic send');
verify(count($GLOBALS['reservation_test_messages'])===1,'one message');
$m=$GLOBALS['reservation_test_messages'][0];
foreach(['520,00 €','120,00 €','400,00 €','Importe de este enlace: 200,00 €','25/12/2026 14:00','Finca La Llaguna','Cena &amp; local','Realizar este pago','/brand/perigallo-lockup-white.png'] as $text)verify(str_contains($m['body'],$text),'missing '.$text);
verify(str_contains($m['body'],'mismo enlace hasta completar el pago')&&!str_contains($m['body'],'Enlace válido hasta'),'no automatic deadline');
verify($m['to']==='qa@example.invalid','saved recipient');
$t->adminReservationLink($order,$body,'qa');$t->adminEmailReservationLink($order,$link,'qa');
verify(count($GLOBALS['reservation_test_messages'])===1,'retries do not resend accepted email');
// Failed transport preserves the link and allows an explicit retry.
$GLOBALS['reservation_test_mail_success']=false;
$r=$t->adminReservationLink($order,['request_id'=>keyId(),'expected_revision'=>$r['order']['reservation_revision'],'amount_euros'=>'100'],'qa');$failed=(int)$r['links'][0]['id'];
verify($r['reservation_email']['status']==='failed','failure is visible');
$GLOBALS['reservation_test_mail_success']=true;
$r=$t->adminEmailReservationLink($order,$failed,'qa');verify($r['reservation_email']['status']==='sent','retry succeeds');
verify(count($r['links'])===2,'retry creates no extra link');
verify($r['order']['email_delivery_status']===null,'reservation email is not ticket delivery');
// An uncertain in-flight delivery is never resent.
$p->prepare('UPDATE email_deliveries SET status="pending" WHERE idempotency_key=?')->execute(['reservation-link:'.$failed]);
$count=count($GLOBALS['reservation_test_messages']);$t->adminEmailReservationLink($order,$failed,'qa');verify(count($GLOBALS['reservation_test_messages'])===$count,'pending is not resent');
// A failed message must not be retried for an expired or cancelled link.
$p->prepare('UPDATE email_deliveries SET status="failed" WHERE idempotency_key=?')->execute(['reservation-link:'.$failed]);
$p->prepare('UPDATE ticket_reservation_links SET expires_at=DATE_SUB(NOW(),INTERVAL 1 DAY) WHERE id=?')->execute([$failed]);
try{$t->adminEmailReservationLink($order,$failed,'qa');throw new RuntimeException('expired link sent');}catch(RuntimeException $e){verify($e->getCode()===409,'expired link rejected');}
verify(count($GLOBALS['reservation_test_messages'])===$count,'expired message not sent');
// No address is needed for internal reservations or manual payment links.
$p->prepare('UPDATE ticket_orders SET email="" WHERE id=?')->execute([$order]);
$count=count($GLOBALS['reservation_test_messages']);
$body=['request_id'=>keyId(),'expected_revision'=>$r['order']['reservation_revision'],'amount_euros'=>'10','send_email'=>false];
$r=$t->adminReservationLink($order,$body,'qa');
verify($r['reservation_email']['status']==='skipped','missing email uses manual delivery');
verify(count($r['links'])===3,'link created without email');
$t->adminReservationLink($order,$body,'qa');
verify(count($t->adminReservationDetail($order)['links'])===3,'manual link retry is idempotent');
verify(count($GLOBALS['reservation_test_messages'])===$count,'no mail without address');
$body=['request_id'=>keyId(),'expected_revision'=>$r['order']['reservation_revision'],'amount_euros'=>'10'];
$r=$t->adminReservationLink($order,$body,'qa');
verify($r['reservation_email']['status']==='skipped','legacy client without email can also create links');
$p->prepare('UPDATE ticket_orders SET email="qa@example.invalid" WHERE id=?')->execute([$order]);
$r=$t->adminReservationLink($order,['request_id'=>keyId(),'expected_revision'=>$r['order']['reservation_revision'],'amount_euros'=>'10','send_email'=>false],'qa');
verify(count($GLOBALS['reservation_test_messages'])===$count,'explicit opt-out never emails');
// Public experience checkout continues to require a real email address.
$public=new \Perigallo\Ticketing\SeasonReservations($p,$t);
try{$public->create(['first_name'=>'Prueba','last_name'=>'Publica','phone'=>'600000000','email'=>'']);throw new RuntimeException('public email was optional');}catch(InvalidArgumentException $expected){}
// Real signed callback: 720 EUR reservation, 180 EUR received, 540 EUR remaining.
$r=$t->adminCreateReservation(['request_id'=>keyId(),'event_id'=>$id,'ticket_type_id'=>$type['id'],'first_name'=>'Prueba','last_name'=>'Anticipo','phone'=>'600000000','email'=>'qa@example.invalid','quantity'=>6,'unit_price_euros'=>'120'],'qa',true);
$receiptOrder=(int)$r['order']['id'];
$r=$t->adminReservationLink($receiptOrder,['request_id'=>keyId(),'expected_revision'=>$r['order']['reservation_revision'],'amount_euros'=>'180'],'qa');
$form=$t->startReservationLink($r['links'][0]['public_token']);$gateway=new Redsys();$params=$gateway->decodeMerchantParameters($form['fields']['Ds_MerchantParameters']);
verify($params['DS_MERCHANT_AMOUNT']==='18000','gateway requests partial 180 only');
function notifyReceipt($response='0000',$bad=false){global $gateway,$params,$t;$payload=['DS_ORDER'=>$params['DS_MERCHANT_ORDER'],'DS_AMOUNT'=>'18000','DS_CURRENCY'=>'978','DS_MERCHANTCODE'=>'999008881','DS_TERMINAL'=>'001','DS_TRANSACTIONTYPE'=>'0','DS_RESPONSE'=>$response,'DS_AUTHORISATIONCODE'=>'QA-NO-REAL-CHARGE'];$encoded=$gateway->encodeMerchantParameters($payload);return $t->processRedsysNotification(['Ds_MerchantParameters'=>$encoded,'Ds_SignatureVersion'=>'HMAC_SHA256_V1','Ds_Signature'=>$bad?'invalid':$gateway->sign($encoded,$payload['DS_ORDER'])]);}
$count=count($GLOBALS['reservation_test_messages']);
try{notifyReceipt('0000',true);throw new RuntimeException('invalid signature accepted');}catch(InvalidArgumentException|RuntimeException $e){verify($e->getMessage()!=='invalid signature accepted','invalid signature blocked');}
verify(count($GLOBALS['reservation_test_messages'])===$count,'invalid signature sends no receipt');
$GLOBALS['reservation_test_mail_success']=false;notifyReceipt();
$d=$t->adminReservationDetail($receiptOrder);verify($d['order']['paid_cents']===18000&&$d['order']['outstanding_cents']===54000,'transport failure preserves confirmed balance');
$first=$GLOBALS['reservation_test_messages'][$count];
foreach(['Pago confirmado ahora: 180,00 €','Pagado hasta ahora (neto de devoluciones): 180,00 €','Pendiente de pagar: 540,00 €','Total de la reserva: 720,00 €','Hemos recibido tu pago','25/12/2026 14:00'] as $text)verify(str_contains($first['body'],$text),'receipt missing '.$text);
verify(!str_contains($first['body'],'Realizar este pago'),'receipt has no obsolete payment button');
$GLOBALS['reservation_test_mail_success']=true;notifyReceipt();verify(count($GLOBALS['reservation_test_messages'])===$count+2,'definite failure retries on callback');
notifyReceipt();notifyReceipt('0190');verify(count($GLOBALS['reservation_test_messages'])===$count+2,'accepted callbacks deduplicated and late denial sends nothing');
verify($t->adminReservationDetail($receiptOrder)['order']['email_delivery_status']===null,'receipt not treated as QR delivery');
echo "PASS automatic reservation email, balance, date, partial link, escaped HTML, deduplication, failure/retry, pending and missing email\n";
// Reminder tests use a synthetic mail transport and UTC timestamps, without sleeping.
$p->prepare('UPDATE events SET starts_at=DATE_ADD(NOW(),INTERVAL 10 DAY) WHERE id=?')->execute([$id]);
$worker=new Perigallo\Ticketing\ReservationReminders($p);
$make=function(string $email='qa@example.invalid',array $flags=[])use($id,$type,$t){
    $r=$t->adminCreateReservation(['request_id'=>keyId(),'event_id'=>$id,'ticket_type_id'=>$type['id'],'first_name'=>'Ana','last_name'=>'Ejemplo','phone'=>'600000000','email'=>$email,'quantity'=>1],'qa',true);
    return $t->adminReservationLink((int)$r['order']['id'],$flags+['request_id'=>keyId(),'expected_revision'=>$r['order']['reservation_revision'],'amount_euros'=>'40'],'qa');
};
$due=function($r)use($p){
    $p->prepare('UPDATE ticket_reservation_links SET reminder_due_utc=UTC_TIMESTAMP() WHERE id=?')->execute([$r['links'][0]['id']]);
};
$run=fn()=>$worker->processDue(new Mailer(),20);
$r=$make();
$l=$r['links'][0];
$delay=strtotime($l['reminder_due_utc'].' UTC')-time();
verify($delay<=259200&&$delay>=259190,'exactly 72h from email acceptance');
verify($run()['sent']===0,'no early reminders');
$due($r);
$before=count($GLOBALS['reservation_test_messages']);
verify($run()['sent']===1&&$run()['sent']===0,'send once only');
verify(count($GLOBALS['reservation_test_messages'])===$before+1,'one additional envelope');
$reminder=$GLOBALS['reservation_test_messages'][$before];
foreach(['Ana','40,00 €',$l['url'],'no repitas el pago','Realizar este pago'] as $piece)verify(str_contains($reminder['body'],$piece),'reminder includes '.$piece);
verify($t->adminReservationDetail((int)$r['order']['id'])['links'][0]['reminder_status']==='sent','visible in admin');
$manual=$make('');
$mid=(int)$manual['order']['id'];
$lid=(int)$manual['links'][0]['id'];
verify(!$manual['links'][0]['reminder_ready'],'manual not due');
$due($manual);
$manual=$t->adminReservationDetail($mid);
verify($manual['links'][0]['reminder_ready']&&$manual['order']['reminder_link_ids']===[$lid],'manual fallback is visible');
verify($run()['sent']===0,'manual does not email');
$expected=['expected_revision'=>$manual['order']['reservation_revision']];
$manual=$t->adminConfirmReservationReminder($mid,$lid,$expected,'qa');
verify(!$manual['links'][0]['reminder_ready']&&$manual['order']['reminder_link_ids']===[],'manual confirmed');
try{$t->adminConfirmReservationReminder($mid,$lid,$expected,'qa');throw new RuntimeException('manual duplicate');}catch(RuntimeException $e){verify($e->getCode()===409,'manual duplicate prevented');}
verify($make('qa@example.invalid',['send_email'=>false])['links'][0]['reminder_channel']===null,'respect initial email opt-out');
verify($make('', ['send_reminder'=>false])['links'][0]['reminder_channel']===null,'explicit opt-out');
$GLOBALS['reservation_test_mail_success']=false;
$failed=$make();
verify($failed['links'][0]['reminder_due_utc']===null,'initial email failed');
$GLOBALS['reservation_test_mail_success']=true;
$failed=$t->adminEmailReservationLink((int)$failed['order']['id'],(int)$failed['links'][0]['id'],'qa');
verify($failed['links'][0]['reminder_due_utc']!==null,'time starts on successful retry');
$due($failed);
$GLOBALS['reservation_test_mail_success']=false;
verify($run()['failed']===1&&$run()['failed']===0,'no loop if delivery fails');
$GLOBALS['reservation_test_mail_success']=true;
foreach(['paid','withdrawn','processing','expired','cancelled','changed','deadline','past','test'] as $scenario){
    $r=$make();
    $oid=(int)$r['order']['id'];$l=$r['links'][0];
    $due($r);
    $expected=['expected_revision'=>$r['order']['reservation_revision']];
    if($scenario==='paid')$t->adminReservationPayment($oid,$expected+['request_id'=>keyId(),'amount_euros'=>'65','method'=>'cash'],'qa');
    if($scenario==='processing')$t->startReservationLink($l['public_token']);
    if($scenario==='withdrawn'){
        $t->startReservationLink($l['public_token']);
        $r=$t->adminCancelReservationLink($oid,(int)$l['id'],$expected+['withdraw_only'=>true],'owner',true);
        $r=$t->adminReservationLink($oid,['expected_revision'=>$r['order']['reservation_revision'],'request_id'=>keyId(),'amount_euros'=>'65'],'qa');
        $due($r);
    }
    if($scenario==='expired')$p->prepare('UPDATE ticket_reservation_links SET expires_at=NOW() WHERE id=?')->execute([$l['id']]);
    if($scenario==='cancelled')$t->adminCancelReservationLink($oid,(int)$l['id'],$expected,'qa');
    if($scenario==='changed')$p->prepare('UPDATE ticket_orders SET email="other@example.invalid" WHERE id=?')->execute([$oid]);
    if($scenario==='deadline')$p->prepare('UPDATE ticket_orders SET reservation_expires_at=NOW() WHERE id=?')->execute([$oid]);
    if($scenario==='past')$p->prepare('UPDATE events SET starts_at=NOW() WHERE id=?')->execute([$id]);
    if($scenario==='test')$p->prepare('UPDATE ticket_orders SET is_test=1 WHERE id=?')->execute([$oid]);
    verify($run()['sent']===0,'suppressed '.$scenario);
    if($scenario==='past'){
        $t->adminCancelReservationLink($oid,(int)$l['id'],$expected,'qa');
        $p->prepare('UPDATE events SET starts_at=DATE_ADD(NOW(),INTERVAL 10 DAY) WHERE id=?')->execute([$id]);
    }
}
echo "PASS reminder at 72h, original link and recipient, opt-out, manual follow-up, no duplicate, holds or closed orders\n";
}
