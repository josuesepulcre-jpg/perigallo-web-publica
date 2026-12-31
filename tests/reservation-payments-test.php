<?php
declare(strict_types=1);
// Real InnoDB integration, isolated from production. No gateway, mail or Holded calls.
require dirname(__DIR__).'/api/src/bootstrap.php';
use Perigallo\Ticketing\{Database,Ticketing,Redsys,Mailer};
if(env_value('DB_DATABASE')!=='perigallo_reservation_qa'||!in_array(env_value('DB_HOST'),['127.0.0.1','localhost'],true)||env_value('APP_ENV')==='production'){echo "SKIP reservation payments: isolated QA database required\n";exit(0);}
putenv('REDSYS_ENV=test');putenv('PAYMENT_ENVIRONMENT=sandbox');putenv('REDSYS_MERCHANT_CODE=999008881');putenv('REDSYS_TERMINAL=1');putenv('REDSYS_SIGNATURE_VERSION=HMAC_SHA256_V1');putenv('REDSYS_TEST_SECRET_KEY='.base64_encode(str_repeat('q',24)));putenv('TICKET_QR_ENCRYPTION_KEY='.base64_encode(str_repeat('q',32)));
$p=Database::pdo();$t=new Ticketing($p,new Redsys(),new Mailer());
function keyForTest():string{return bin2hex(random_bytes(16));}
function check($actual,$expected,string $label):void{if($actual!==$expected)throw new RuntimeException($label.': '.json_encode([$actual,$expected]));}
function rejected(callable $f,string $label):void{try{$f();}catch(InvalidArgumentException|RuntimeException $e){if($e instanceof PDOException)throw $e;return;}throw new RuntimeException('Expected rejection: '.$label);}
function checkoutConflict(callable $start,string $label):void{
    try{$start();}
    catch(RuntimeException $e){check($e->getCode(),409,$label);return;}
    throw new RuntimeException('Unexpected gateway form: '.$label);
}
function gatewayNumber(array $form):string{
    return (new Redsys())->decodeMerchantParameters($form['fields']['Ds_MerchantParameters'])['DS_MERCHANT_ORDER'];
}
function fixture(int $capacity=40):array{global $p,$t;$event=$t->adminCreateEvent(['title'=>'QA Reservas '.keyForTest(),'capacity'=>$capacity]);$id=(int)$event['id'];$p->prepare('UPDATE events SET status="published",visible=1 WHERE id=?')->execute([$id]);$type=$t->adminCreateTicketType($id,['name'=>'Adulto','price_cents'=>6500,'capacity'=>$capacity,'tax_rate'=>0]);$p->prepare('UPDATE ticket_types SET status="on_sale",visible=1 WHERE id=?')->execute([$type['id']]);return ['request_id'=>keyForTest(),'event_id'=>$id,'ticket_type_id'=>(int)$type['id'],'first_name'=>'Juan','last_name'=>'García','phone'=>'600000000','email'=>'qa@example.invalid','quantity'=>8];}
function pay(array $r,string $amount,string $method='cash'):array{global $t;return $t->adminReservationPayment((int)$r['order']['id'],['request_id'=>keyForTest(),'expected_revision'=>$r['order']['reservation_revision'],'amount_euros'=>$amount,'method'=>$method],'qa');}
function callback(array $form,string $response='0000',?int $overrideAmount=null,bool $badSignature=false,array $overrides=[]):array{global $t;$gateway=new Redsys();$request=$gateway->decodeMerchantParameters($form['fields']['Ds_MerchantParameters']);$data=['DS_ORDER'=>$request['DS_MERCHANT_ORDER'],'DS_AMOUNT'=>(string)($overrideAmount??(int)$request['DS_MERCHANT_AMOUNT']),'DS_CURRENCY'=>'978','DS_MERCHANTCODE'=>'999008881','DS_TERMINAL'=>'001','DS_TRANSACTIONTYPE'=>'0','DS_RESPONSE'=>$response,'DS_AUTHORISATIONCODE'=>'QA-LOCAL'];$data=array_replace($data,$overrides);$encoded=$gateway->encodeMerchantParameters($data);return $t->processRedsysNotification(['Ds_MerchantParameters'=>$encoded,'Ds_SignatureVersion'=>'HMAC_SHA256_V1','Ds_Signature'=>$badSignature?'invalid':$gateway->sign($encoded,$data['DS_ORDER'])]);}
function qaPaymentLink(array $r,string $amount):array{global $t;return $t->adminReservationLink((int)$r['order']['id'],['request_id'=>keyForTest(),'expected_revision'=>$r['order']['reservation_revision'],'amount_euros'=>$amount],'qa');}
function activeTickets(int $id):int{global $p;return (int)$p->query('SELECT COUNT(*) FROM tickets t JOIN ticket_order_items i ON i.id=t.order_item_id WHERE i.order_id='.$id.' AND t.status="issued"')->fetchColumn();}
if(($argv[1]??'')==='group-race'){
    try {
        $t->startReservationGroup($argv[2],['request_id'=>keyForTest(),'alias'=>'QA','amount_euros'=>'40']);
        echo 'started';
    } catch (RuntimeException $error) {
        if ($error->getCode()!==409) throw $error;
        echo 'conflict';
    }
    exit(0);
}
if(($argv[1]??'')==='retry-race'){
    try {
        echo json_encode($t->startReservationLink($argv[2]),JSON_THROW_ON_ERROR);
    } catch (RuntimeException $error) {
        if ($error->getCode()!==409) throw $error;
        echo 'null';
    }
    exit(0);
}
if(($argv[1]??'')==='pay-race'){$body=json_decode(base64_decode($argv[2]),true);try{$t->adminReservationPayment((int)$body['order_id'],$body,'race');echo 'paid';}catch(RuntimeException $e){echo 'conflict';}exit(0);}
if(($argv[1]??'')==='race'){$body=json_decode(base64_decode($argv[2]),true);try{$t->adminCreateReservation($body,'race',true);echo 'reserved';}catch(RuntimeException $e){echo 'full';}exit(0);}

// Safe/idempotent schema; all prior migrations run only against this isolated DB.
if(!$p->query("SHOW TABLES LIKE 'events'")->fetchColumn())foreach(glob(dirname(__DIR__).'/database/migrations/*.sql') as $file)$p->exec(file_get_contents($file));
if(!$p->query("SHOW TABLES LIKE 'ticket_reservation_links'")->fetchColumn())
    $p->exec(file_get_contents(dirname(__DIR__).'/database/migrations/032_reservation_payments.sql'));
$p->exec(file_get_contents(dirname(__DIR__).'/database/migrations/034_reservation_link_retries.sql'));
$p->exec(file_get_contents(dirname(__DIR__).'/database/migrations/035_reservation_reminders.sql'));
$p->exec(file_get_contents(dirname(__DIR__).'/database/migrations/033_holded_reservation_receipts.sql'));
$p->exec(file_get_contents(dirname(__DIR__).'/database/migrations/036_reservation_time_cash_purpose.sql'));
$p->exec(file_get_contents(dirname(__DIR__)."/database/migrations/041_ticket_fixed_total.sql"));
require __DIR__."/ticket-fixed-total.php";
$body=fixture();$r=$t->adminCreateReservation($body,'qa',true);$id=(int)$r['order']['id'];check($r['order']['total_cents'],52000,'520 EUR total');check($r['order']['paid_cents'],0,'unpaid');check($r['order']['occupancy_status'],'confirmed','independent occupancy');check(activeTickets($id),0,'no active QR before payment');$e=$t->adminGetEvent($body['event_id']);check((int)$e['reserved'],8,'reserved seats, not sold');check((int)$e['sold'],0,'no sale before money');
check((int)$t->adminCreateReservation($body,'qa',true)['order']['id'],$id,'creation idempotency');$changed=$body;$changed['quantity']=9;rejected(fn()=>$t->adminCreateReservation($changed,'qa',true),'changed request key');
// Reservation time is a local clock value; older clients may omit it on edits.
check($r['order']['reservation_time'],null,'older reservation has no time');
$timeBody=fixture()+['reservation_time'=>'00:00'];
$timed=$t->adminCreateReservation($timeBody,'qa',true);
$timedId=(int)$timed['order']['id'];
check($timed['order']['reservation_time'],'00:00','midnight is saved');
check((int)$t->adminCreateReservation($timeBody,'qa',true)['order']['id'],$timedId,'timed create is idempotent');
rejected(fn()=>$t->adminCreateReservation(array_replace($timeBody,['reservation_time'=>'09:00']),'qa',true),'changing the time conflicts with the same request ID');
$timedEdit=array_replace($timeBody,['expected_revision'=>$timed['order']['reservation_revision'],'reservation_time'=>'14:30']);
rejected(fn()=>$t->adminUpdateReservation($timedId,array_replace($timedEdit,['reservation_time'=>'24:00']),'qa',true),'invalid time rejected');
$timed=$t->adminUpdateReservation($timedId,$timedEdit,'qa',true);
check($timed['order']['reservation_time'],'14:30','editing persists the time');
rejected(fn()=>$t->adminUpdateReservation($timedId,$timedEdit,'qa',true),'stale revision cannot overwrite the time');
$timedEdit['expected_revision']=$timed['order']['reservation_revision'];
unset($timedEdit['reservation_time']);
$timed=$t->adminUpdateReservation($timedId,$timedEdit,'qa',true);
check($timed['order']['reservation_time'],'14:30','omitting the time preserves it');
$timedEdit['expected_revision']=$timed['order']['reservation_revision'];
$timedEdit['quantity']=9;
$timed=$t->adminUpdateReservation($timedId,$timedEdit+['reservation_time'=>''],'qa',true);
check($timed['order']['reservation_time'],null,'clearing the time works in an edit that also changes seats');
check($timed['order']['reservation_expires_at'],null,'reservation time is separate from expiry');

$receipt=['request_id'=>keyForTest(),'expected_revision'=>$r['order']['reservation_revision'],'amount_euros'=>'120','method'=>'cash'];$r=$t->adminReservationPayment($id,$receipt,'qa');$r=$t->adminReservationPayment($id,$receipt,'qa');check(count($r['payments']),1,'manual idempotency');check($r['order']['paid_cents'],12000,'partial cash');check($r['order']['outstanding_cents'],40000,'pending 400');rejected(fn()=>$t->adminReservationPayment($id,$receipt+['extra'=>'ignored'],'qa',true),'refund requires confirmation');
$e=$t->adminGetEvent($body['event_id']);check((int)$e['revenue_cents'],12000,'partial event revenue');$report=$t->adminEventPaymentReport($body['event_id']);check((int)$report['totals']['cash_cents'],12000,'cash report includes partial receipts');$door=$t->adminEventAttendees($body['event_id'],true);check(count($door['pending_reservations']),1,'pending reservation on door list');check((int)$door['pending_reservations'][0]['outstanding_cents'],40000,'door shows debt, not total');
$r=qaPaymentLink($r,'200');$token=$r['links'][0]['public_token'];$form=$t->startReservationLink($token);checkoutConflict(fn()=>$t->startReservationLink($token),'double tap cannot replay checkout');check($t->adminReservationDetail($id)['order']['paid_cents'],12000,'opening link not payment');rejected(fn()=>pay($t->adminReservationDetail($id),'201'),'processing amount reserved');rejected(fn()=>$t->adminCancelReservation($id,['expected_revision'=>$r['order']['reservation_revision'],'reason'=>'QA'],'qa'),'cannot release seats during charge');
rejected(fn()=>callback($form,'0000',19999),'signed wrong amount');rejected(fn()=>callback($form,'0000',null,false,['DS_CURRENCY'=>'840']),'wrong currency');rejected(fn()=>callback($form,'0000',null,false,['DS_MERCHANTCODE'=>'other']),'wrong merchant');rejected(fn()=>callback($form,'0000',null,false,['DS_TERMINAL'=>'002']),'wrong terminal');rejected(fn()=>callback($form,'0000',null,true),'invalid signature');check($t->adminReservationDetail($id)['order']['paid_cents'],12000,'bad notification no money');callback($form,'0000',null,false,['DS_CARD_NUMBER'=>'do-not-store']);check((int)$p->query("SELECT COUNT(*) FROM payment_attempts WHERE raw_response LIKE '%do-not-store%'")->fetchColumn(),0,'card data never stored');$r=$t->adminReservationDetail($id);check($r['order']['paid_cents'],32000,'online 200');check($r['order']['outstanding_cents'],20000,'debt 200');callback($form);callback($form,'0190');check($t->adminReservationDetail($id)['order']['paid_cents'],32000,'duplicates and later denial do not erase accepted payment');
$r=pay($r,'200','card_present');check($r['order']['economic_status'],'paid','paid after mixed methods');check($r['order']['outstanding_cents'],0,'fully paid');check(activeTickets($id),8,'exactly 8 QR');check(count($r['payments']),3,'three receipts');$report=$t->adminEventPaymentReport($body['event_id']);check((int)$report['totals']['total_cents'],52000,'report actual total');check((int)$report['totals']['cash_cents'],12000,'cash breakdown');check((int)$report['totals']['card_online_cents'],20000,'online breakdown');check((int)$report['totals']['card_present_cents'],20000,'TPV breakdown');rejected(fn()=>pay($r,'1'),'no overpayments');
// Edits preserve receipts and revoke/add unused QR without duplicates.
$edit=['first_name'=>'Juan','last_name'=>'García','phone'=>'600000000','quantity'=>9,'expected_revision'=>$r['order']['reservation_revision']];$r=$t->adminUpdateReservation($id,$edit,'qa',true);check($r['order']['outstanding_cents'],6500,'more seats recompute debt');check(activeTickets($id),0,'QR blocked until new debt paid');$r=pay($r,'65','bank_transfer');check(activeTickets($id),9,'one new QR after payment');$edit['quantity']=8;$edit['expected_revision']=$r['order']['reservation_revision'];rejected(fn()=>$t->adminUpdateReservation($id,$edit,'qa',true),'cannot reduce below receipts');
$refund=['request_id'=>keyForTest(),'expected_revision'=>$r['order']['reservation_revision'],'amount_euros'=>'65','method'=>'bank_transfer','confirmed'=>true];$r=$t->adminReservationPayment($id,$refund,'qa',true);$r=$t->adminReservationPayment($id,$refund,'qa',true);check((int)$r['order']['refunded_cents'],6500,'refund idempotency');$edit['expected_revision']=$r['order']['reservation_revision'];$r=$t->adminUpdateReservation($id,$edit,'qa',true);check(activeTickets($id),8,'unused extra QR cancelled');check($r['order']['economic_status'],'paid','new total settled after refund');
rejected(fn()=>$t->adminCancelOrder($id,'qa','legacy'),'legacy cancellation cannot bypass ledger');rejected(fn()=>$t->adminRecordRefund($id,'qa','legacy'),'legacy refund cannot bypass ledger');$r=$t->adminCancelReservation($id,['expected_revision'=>$r['order']['reservation_revision'],'reason'=>'Cancelled in QA'],'qa');check($r['order']['paid_cents'],52000,'cancellation retains received money');check(activeTickets($id),0,'cancel disables QR');check((int)$t->adminGetEvent($body['event_id'])['available'],40,'cancel releases capacity');
$oldRevision=$r['order']['reservation_revision'];rejected(fn()=>$t->adminReservationPayment($id,['request_id'=>keyForTest(),'expected_revision'=>$oldRevision-1,'amount_euros'=>'1','method'=>'cash'],'qa'),'stale revision');
// Price editing is owner-only, contact-only edits remain possible for administrators.
$newBody=fixture();$newBody['quantity']=2;$newBody['unit_price_euros']='50';rejected(fn()=>$t->adminCreateReservation($newBody,'operator',false),'operator cannot override price');unset($newBody['unit_price_euros']);$new=$t->adminCreateReservation($newBody,'operator',false);$new=qaPaymentLink($new,'100');$cancelledLink=$new['links'][0];$new=$t->adminCancelReservationLink((int)$new['order']['id'],(int)$cancelledLink['id'],['expected_revision'=>$new['order']['reservation_revision']],'qa');rejected(fn()=>$t->startReservationLink($cancelledLink['public_token']),'cancelled link cannot charge');
$new=qaPaymentLink($new,'100');$expired=$new['links'][0];$p->prepare('UPDATE ticket_reservation_links SET expires_at=DATE_SUB(NOW(),INTERVAL 1 DAY) WHERE id=?')->execute([$expired['id']]);check($t->reservationPublicLink($expired['public_token'])['status'],'expired','link expiry');rejected(fn()=>$t->startReservationLink($expired['public_token']),'expired link cannot charge');
// Temporary holds do not expire after full settlement; manual reconciliation is explicit.
$expiring=fixture();$expiring['quantity']=1;$expiring['reservation_expires_at']=date('Y-m-d H:i:s',time()+3600);$temp=$t->adminCreateReservation($expiring,'qa',true);$temp=pay($temp,'65');check($temp['order']['reservation_expires_at'],null,'full payment clears expiry');
$lateBody=fixture();$lateBody['quantity']=1;$late=$t->adminCreateReservation($lateBody,'qa',true);$late=qaPaymentLink($late,'65');$lateLink=$late['links'][0];$lateForm=$t->startReservationLink($lateLink['public_token']);$late=$t->adminReservationDetail((int)$late['order']['id']);
rejected(fn()=>$t->adminCancelReservationLink((int)$late['order']['id'],(int)$lateLink['id'],['expected_revision'=>$late['order']['reservation_revision']],'qa',true),'processing requires external verification');
$late=$t->adminCancelReservationLink((int)$late['order']['id'],(int)$lateLink['id'],['expected_revision'=>$late['order']['reservation_revision'],'confirmed_no_charge'=>true,'reason'=>'Verified in QA gateway'],'qa',true);$late=pay($late,'65');callback($lateForm);$late=$t->adminReservationDetail((int)$late['order']['id']);check($late['order']['credit_cents'],6500,'unexpected late payment is retained as credit');check($late['order']['review_cents'],6500,'late capture needs review');check(activeTickets((int)$late['order']['id']),1,'late callback never duplicates tickets');

// Cancelling a failed old link or replaying its denial never restores an obsolete expiry.
$temporary=fixture();$temporary['quantity']=1;$temporary['reservation_expires_at']=date('Y-m-d H:i:s',time()+3600);$temporary=$t->adminCreateReservation($temporary,'qa',true);$temporary=qaPaymentLink($temporary,'65');$failedLink=$temporary['links'][0];$failedForm=$t->startReservationLink($failedLink['public_token']);callback($failedForm,'0190');$temporary=$t->adminReservationDetail((int)$temporary['order']['id']);
$temporary=$t->adminUpdateReservation((int)$temporary['order']['id'],['first_name'=>'Juan','last_name'=>'García','phone'=>'600000000','quantity'=>1,'occupancy_status'=>'confirmed','reservation_expires_at'=>'','expected_revision'=>$temporary['order']['reservation_revision']],'qa',true);callback($failedForm,'0190');$temporary=$t->adminCancelReservationLink((int)$temporary['order']['id'],(int)$failedLink['id'],['expected_revision'=>$temporary['order']['reservation_revision']],'qa');check($temporary['order']['reservation_expires_at'],null,'old failed link never changes revised expiry');

// Audit failure must roll back the receipt, state and generated QR together.
$faultBody=fixture();$faultBody['quantity']=1;$fault=$t->adminCreateReservation($faultBody,'qa',true);$p->exec('DROP TRIGGER IF EXISTS qa_reservation_audit_failure');$p->exec("CREATE TRIGGER qa_reservation_audit_failure BEFORE INSERT ON ticket_admin_audit_logs FOR EACH ROW BEGIN IF NEW.actor='qa-force-audit-failure' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='QA audit fault'; END IF; END");
try{try{$t->adminReservationPayment((int)$fault['order']['id'],['request_id'=>keyForTest(),'expected_revision'=>$fault['order']['reservation_revision'],'amount_euros'=>'65','method'=>'cash'],'qa-force-audit-failure');throw new RuntimeException('Audit fault was not propagated');}catch(PDOException $expected){}}finally{$p->exec('DROP TRIGGER qa_reservation_audit_failure');}
check($t->adminReservationDetail((int)$fault['order']['id'])['order']['paid_cents'],0,'audit failure rolls back money');check(activeTickets((int)$fault['order']['id']),0,'audit failure rolls back QR');
// Two administrators cannot collect more than the same outstanding balance.
$fundsBody=fixture();$fundsBody['quantity']=1;$funds=$t->adminCreateReservation($fundsBody,'qa',true);$processes=[];
for($i=0;$i<2;$i++){$payload=['order_id'=>$funds['order']['id'],'request_id'=>keyForTest(),'expected_revision'=>$funds['order']['reservation_revision'],'amount_euros'=>'40','method'=>'cash'];$pipes=[];$proc=proc_open([PHP_BINARY,__FILE__,'pay-race',base64_encode(json_encode($payload))],[1=>['pipe','w'],2=>['pipe','w']],$pipes);$processes[]=[$proc,$pipes];}
$results=[];foreach($processes as [$proc,$pipes]){$results[]=trim(stream_get_contents($pipes[1]));$errors=stream_get_contents($pipes[2]);fclose($pipes[1]);fclose($pipes[2]);if(proc_close($proc)!==0)throw new RuntimeException($errors);}sort($results);check($results,['conflict','paid'],'concurrent receipt lock');check($t->adminReservationDetail((int)$funds['order']['id'])['order']['paid_cents'],4000,'only one concurrent receipt');

// Two real processes compete for 5 seats: only one group of 3 may commit.
$race=fixture(5);$race['quantity']=3;$processes=[];for($i=0;$i<2;$i++){$race['request_id']=keyForTest();$pipes=[];$proc=proc_open([PHP_BINARY,__FILE__,'race',base64_encode(json_encode($race))],[1=>['pipe','w'],2=>['pipe','w']],$pipes);$processes[]=[$proc,$pipes];}$results=[];foreach($processes as [$proc,$pipes]){$results[]=trim(stream_get_contents($pipes[1]));$errors=stream_get_contents($pipes[2]);fclose($pipes[1]);fclose($pipes[2]);if(proc_close($proc)!==0)throw new RuntimeException($errors);}sort($results);check($results,['full','reserved'],'concurrent capacity lock');
// Mixed adult/child reservations share one balance, capacity pool and QR lifecycle.
$mixedBody=fixture(30);$adultType=$mixedBody['ticket_type_id'];$eventId=$mixedBody['event_id'];
$childType=$t->adminCreateTicketType($eventId,['name'=>'Menú infantil','price_cents'=>2800,'capacity'=>8,'tax_rate'=>0]);$childId=(int)$childType['id'];
$p->prepare('UPDATE ticket_types SET status="on_sale",active=1 WHERE id=?')->execute([$childId]);
unset($mixedBody['quantity'],$mixedBody['ticket_type_id']);$mixedBody['email']='';$mixedBody['items']=[['ticket_type_id'=>$adultType,'quantity'=>4],['ticket_type_id'=>$childId,'quantity'=>2]];
$mixed=$t->adminCreateReservation($mixedBody,'qa',true);$mixedId=(int)$mixed['order']['id'];
check(count($mixed['items']),2,'two menu lines');check((int)$mixed['order']['ticket_quantity'],6,'six places');check((int)$mixed['order']['total_cents'],31600,'4 adults and 2 children total 316');
check($t->adminCreateReservation($mixedBody,'qa',true)['order']['id'],$mixed['order']['id'],'mixed create retry');
$invalid=$mixedBody;$invalid['request_id']=keyForTest();$invalid['items'][1]['quantity']=9;rejected(fn()=>$t->adminCreateReservation($invalid,'qa',true),'child capacity checked independently');
$invalid['items']=[['ticket_type_id'=>$adultType,'quantity'=>1],['ticket_type_id'=>$adultType,'quantity'=>1]];rejected(fn()=>$t->adminCreateReservation($invalid,'qa',true),'duplicate menu rejected');
$other=fixture();$invalid['items']=[['ticket_type_id'=>$other['ticket_type_id'],'quantity'=>1]];rejected(fn()=>$t->adminCreateReservation($invalid,'qa',true),'menu must belong to same event');
$invalid['items']=[['ticket_type_id'=>$adultType,'quantity'=>1,'unit_price_euros'=>'1']];rejected(fn()=>$t->adminCreateReservation($invalid,'operator',false),'price permissions apply per menu');
$invalid['items']=[['ticket_type_id'=>$adultType,'quantity'=>29],['ticket_type_id'=>$childId,'quantity'=>1]];rejected(fn()=>$t->adminCreateReservation($invalid,'qa',true),'combined event capacity checked');
$mixed=pay($mixed,'100');
$edit=['first_name'=>'Familia','last_name'=>'Local','phone'=>'600000000','email'=>'','items'=>[['ticket_type_id'=>$adultType,'quantity'=>5],['ticket_type_id'=>$childId,'quantity'=>1]],'expected_revision'=>$mixed['order']['reservation_revision']];
$mixed=$t->adminUpdateReservation($mixedId,$edit,'qa',true);check((int)$mixed['order']['total_cents'],35300,'mixed edit total');check($mixed['order']['outstanding_cents'],25300,'mixed edit retains receipt');
$p->prepare('UPDATE ticket_types SET active=0 WHERE id=?')->execute([$childId]);
$invalid=$mixedBody;$invalid['request_id']=keyForTest();rejected(fn()=>$t->adminCreateReservation($invalid,'qa',true),'disabled child menu cannot be booked');
$edit['expected_revision']=$mixed['order']['reservation_revision'];$mixed=$t->adminUpdateReservation($mixedId,$edit,'qa',true);check(count($mixed['items']),2,'disabled historical menu preserved');
$edit['items'][1]['quantity']=2;$edit['expected_revision']=$mixed['order']['reservation_revision'];rejected(fn()=>$t->adminUpdateReservation($mixedId,$edit,'qa',true),'disabled menu cannot gain seats');
$edit['items']=array_slice($edit['items'],0,1);$mixed=$t->adminUpdateReservation($mixedId,$edit,'qa',true);check(count($mixed['items']),1,'removed menu hidden from live detail');check((int)$mixed['order']['total_cents'],32500,'remove child menu updates total');check(count($t->getOrderByToken($mixed['order']['public_token'])['items']),1,'public order excludes removed menu history');
$p->prepare('UPDATE ticket_types SET active=1 WHERE id=?')->execute([$childId]);$edit['items'][]=['ticket_type_id'=>$childId,'quantity'=>1];$edit['expected_revision']=$mixed['order']['reservation_revision'];$mixed=$t->adminUpdateReservation($mixedId,$edit,'qa',true);check(count($mixed['items']),2,'child menu can be restored');
$mixed=pay($mixed,'253');check(activeTickets($mixedId),6,'one QR per adult and child after settlement');
$qrIds=$p->query('SELECT t.id FROM tickets t JOIN ticket_order_items i ON i.id=t.order_item_id WHERE i.order_id='.$mixedId.' AND t.status="issued" ORDER BY t.id')->fetchAll(PDO::FETCH_COLUMN);
$edit['expected_revision']=$mixed['order']['reservation_revision'];$edit['first_name']='Contacto actualizado';$mixed=$t->adminUpdateReservation($mixedId,$edit,'qa',true);
check($p->query('SELECT t.id FROM tickets t JOIN ticket_order_items i ON i.id=t.order_item_id WHERE i.order_id='.$mixedId.' AND t.status="issued" ORDER BY t.id')->fetchAll(PDO::FETCH_COLUMN),$qrIds,'contact edit preserves all QR identities');
$edit['items'][0]['quantity']=6;$edit['expected_revision']=$mixed['order']['reservation_revision'];$mixed=$t->adminUpdateReservation($mixedId,$edit,'qa',true);check(activeTickets($mixedId),0,'extra place blocks unpaid tickets');$mixed=pay($mixed,'65');check(activeTickets($mixedId),7,'additional place creates one extra QR');
$p->prepare('UPDATE tickets SET entry_count=1 WHERE id=?')->execute([$qrIds[0]]);$edit['items'][0]['quantity']=7;$edit['expected_revision']=$mixed['order']['reservation_revision'];rejected(fn()=>$t->adminUpdateReservation($mixedId,$edit,'qa',true),'used mixed QR prevents seat changes');
echo "PASS mixed adult/child menus, activation, per-menu and event capacity, price permissions, edits, payments and QR preservation\n";

// Named seats use historical positions so removing one guest preserves the other QR codes.
$namedBody=fixture(3);
$namedBody['quantity']=3;
$named=$t->adminCreateReservation($namedBody,'qa',true);
$namedId=(int)$named['order']['id'];
$namedType=$namedBody['ticket_type_id'];
$namedBody['people']=[$namedType=>[
    ['position'=>1,'name'=>'Ana'],['position'=>2,'name'=>'Bruno'],['position'=>3,'name'=>'Carla'],
]];
$namedBody['expected_revision']=$named['order']['reservation_revision'];
$named=$t->adminUpdateReservation($namedId,$namedBody,'qa',false);
$named=qaPaymentLink($named,'65');
// A contact correction still works when the current capacity has been reduced below bookings.
$p->prepare('UPDATE events SET capacity=2 WHERE id=?')->execute([$namedBody['event_id']]);
$namedBody['phone']='600000001';
$namedBody['expected_revision']=$named['order']['reservation_revision'];
$namedBody['people'][$namedType][0]['name']='Ana María';
$named=$t->adminUpdateReservation($namedId,$namedBody,'qa',false);
check($named['order']['phone'],'600000001','contact correction above current capacity');
check($named['links'][0]['status'],'pending','contact correction leaves active payment link');
check(array_column($named['attendees'],'attendee_name'),['Ana María','Bruno','Carla'],'names editable before payment');
$named=pay($named,'195');
$buyerToken=$named['order']['public_token'];
$public=$t->getOrderByToken($buyerToken);
$initialCodes=array_column($public['tickets'],'public_code','attendee_name');
check(array_keys($initialCodes),['Ana María','Bruno','Carla'],'issued tickets include the edited names');
$namedBody['expected_revision']=$named['order']['reservation_revision'];
$namedBody['people'][$namedType]=[
    ['position'=>1,'name'=>'Ana María'],['position'=>3,'name'=>'Carla'],['position'=>null,'name'=>'Diana'],
];
$invalidPeople=$namedBody;
$invalidPeople['people'][$namedType][1]['position']=1;
rejected(fn()=>$t->adminUpdateReservation($namedId,$invalidPeople,'qa',false),'duplicate guest position');
$named=$t->adminUpdateReservation($namedId,$namedBody,'qa',false);
$updatedCodes=array_column($t->getOrderByToken($buyerToken)['tickets'],'public_code','attendee_name');
check(array_keys($updatedCodes),['Ana María','Carla','Diana'],'remove a specific guest and add another');
check($updatedCodes['Ana María'],$initialCodes['Ana María'],'first retained QR');
check($updatedCodes['Carla'],$initialCodes['Carla'],'retained QR after middle guest removal');
check(in_array($initialCodes['Bruno'],$updatedCodes,true),false,'removed guest QR is no longer valid');
$removedTicket=$p->prepare('SELECT status FROM tickets WHERE public_code=?');
$removedTicket->execute([$initialCodes['Bruno']]);
check($removedTicket->fetchColumn(),'cancelled','removed guest is cancelled for access control');
check($named['order']['paid_cents'],19500,'attendee edit keeps the payment history');
check(count($named['payments']),1,'attendee edit does not create a financial movement');
echo "PASS named seats, contact edits above capacity, payment links and individual QR preservation\n";

// Event availability respects both its physical capacity and enabled ticket quotas.
$quota=fixture(100);$quota['quantity']=6;$quotaType=$quota['ticket_type_id'];$quotaEvent=$quota['event_id'];
$p->prepare('UPDATE ticket_types SET capacity=80 WHERE id=?')->execute([$quotaType]);$quotaReservation=$t->adminCreateReservation($quota,'qa',true);
$e=$t->adminGetEvent($quotaEvent);check($e['capacity'],100,'physical event capacity unchanged');check($e['ticket_capacity'],80,'ticket quota is 80');check($e['available'],74,'80 tickets less six reservations');
$child=$t->adminCreateTicketType($quotaEvent,['name'=>'Infantil','price_cents'=>2800,'capacity'=>20,'tax_rate'=>0]);$p->prepare('UPDATE ticket_types SET status="on_sale",active=1 WHERE id=?')->execute([$child['id']]);
$e=$t->adminGetEvent($quotaEvent);check($e['ticket_capacity'],100,'enabled menu quotas are combined');check($e['available'],94,'combined 100 less six reservations');
$p->prepare('UPDATE ticket_types SET active=0 WHERE id=?')->execute([$child['id']]);check($t->adminGetEvent($quotaEvent)['available'],74,'disabled ticket quota excluded');
$p->prepare('UPDATE ticket_types SET active=1,status="draft" WHERE id=?')->execute([$child['id']]);check($t->adminGetEvent($quotaEvent)['available'],74,'draft ticket quota excluded');
$p->prepare('UPDATE ticket_types SET capacity=20,manual_reserve_capacity=10 WHERE id=?')->execute([$quotaType]);check($t->adminGetEvent($quotaEvent)['available'],24,'manual quota contributes once');
$p->prepare('UPDATE events SET capacity=20 WHERE id=?')->execute([$quotaEvent]);check($t->adminGetEvent($quotaEvent)['available'],14,'physical event capacity still caps saleable tickets');
$p->prepare('UPDATE ticket_types SET capacity=0,manual_reserve_capacity=0 WHERE id=?')->execute([$quotaType]);check($t->adminGetEvent($quotaEvent)['available'],0,'historical commitments beyond quota never underflow');
echo "PASS event availability respects enabled menus, manual quotas and physical capacity\n";
echo "PASS reservation lifecycle, mixed payments, signed callbacks, reports, refunds, idempotency, permissions, QR and concurrent capacity\n";

// Cash purposes must stay tied to a single movement, without exposing internal notes.
$cash=$t->adminCreateReservation(fixture()+['reservation_time'=>'13:45'],'qa',true);
$cashId=(int)$cash['order']['id'];
foreach(['deposit','advance'] as $i=>$purpose){
    $payment=['request_id'=>keyForTest(),'expected_revision'=>$cash['order']['reservation_revision'],
        'method'=>'cash','cash_purpose'=>$purpose,'amount_euros'=>'30','notes'=>'Internal memo'];
    foreach([['method'=>'card_present'],['method'=>'bank_transfer'],['cash_purpose'=>'other']] as $invalid){
        rejected(fn()=>$t->adminReservationPayment($cashId,array_replace($payment,$invalid),'qa'),'reject incompatible cash purpose');
    }
    $cash=$t->adminReservationPayment($cashId,$payment,'qa');
    $cash=$t->adminReservationPayment($cashId,$payment,'qa');
    rejected(fn()=>$t->adminReservationPayment($cashId,array_replace($payment,['cash_purpose'=>'']),'qa'),'changing purpose conflicts on retry');
    check(count($cash['payments']),$i+1,'no duplicate manual receipt');
    check($cash['payments'][$i]['cash_purpose'],$purpose,'per-receipt purpose');
    check($cash['payments'][$i]['notes'],'Internal memo','keep private ledger notes');
    check($cash['order']['reservation_time'],'13:45','manual payment preserves reservation time');
    check($cash['order']['outstanding_cents'],52000-3000*($i+1),'deduct each deposit once');
}
foreach($cash['payments'] as $row){
    $public=$t->reservationPublicReceipt(parse_url($row['receipt_url'],PHP_URL_FRAGMENT));
    check($public['cash_purpose'],$row['cash_purpose'],'correct historical purpose on public receipt');
    check(isset($public['notes']),false,'receipt does not expose internal notes');
}
rejected(fn()=>$t->adminReservationPayment($cashId,['request_id'=>keyForTest(),'expected_revision'=>$cash['order']['reservation_revision'],
    'method'=>'cash','confirmed'=>true,'amount_euros'=>'30','cash_purpose'=>'advance'],'qa',true),'no cash purpose on refunds');
echo "PASS reservation time, cash purposes, balance and receipt privacy\n";

// A receipt is scoped to one manual movement, even after subsequent collections or refunds.
$sample=fixture();
$sample['quantity']=4;
$sample['unit_price_euros']='120';
$sample['email']='';
$demo=$t->adminCreateReservation($sample,'qa',true);
$demoId=(int)$demo['order']['id'];
$manual=['request_id'=>keyForTest(),'expected_revision'=>$demo['order']['reservation_revision'],
    'method'=>'card_present','amount_euros'=>'120','reference'=>'Private reference','notes'=>'Internal memo'];
$demo=$t->adminReservationPayment($demoId,$manual,'qa');
$url=$demo['payments'][0]['receipt_url'];
$token=parse_url($url,PHP_URL_FRAGMENT);
check(str_starts_with($url,app_base_url().'/entradas/justificante/#'),true,'receipt route');
check(str_contains($url,$demo['order']['public_token']),false,'receipt URL never includes order token');
check($t->adminReservationDetail($demoId)['payments'][0]['receipt_url'],$url,'existing payment can be shared again');
check($t->adminReservationPayment($demoId,$manual,'qa')['payments'][0]['receipt_url'],$url,'retry has same receipt');
$view=$t->reservationPublicReceipt($token);
check($view['amount_cents'],12000,'receipt amount');
check($view['method'],'card_present','method');
check($view['outstanding_cents'],36000,'live balance');
check($view['reference'],$demo['order']['redsys_order'],'external reference');
check(array_diff(array_keys($view),['reference','name','event_title','is_test','amount_cents','paid_at','method','cash_purpose','total_cents','paid_cents','refunded_cents','outstanding_cents','occupancy_status']),[],'public fields only');
check(activeTickets($demoId),0,'reading receipt does not issue QR');
rejected(fn()=>$t->reservationPublicReceipt($demo['order']['public_token']),'order token is not a receipt');
rejected(fn()=>$t->reservationPublicReceipt(substr($token,0,-1).(str_ends_with($token,'A')?'B':'A')),'invalid receipt signature');
foreach(['bank_transfer','other','cash'] as $method){
    $demo=pay($demo,'120',$method);
    $last=end($demo['payments']);
    $otherToken=parse_url($last['receipt_url'],PHP_URL_FRAGMENT);
    check($t->reservationPublicReceipt($otherToken)['method'],$method,'manual method');
    rejected(fn()=>$t->reservationPublicReceipt($last['id'].substr($token,strpos($token,'-'))),'swapped payment id');
}
check($t->reservationPublicReceipt($token)['paid_cents'],48000,'live settled balance');
check($t->reservationPublicReceipt($token)['amount_cents'],12000,'original payment unchanged');
$demo=$t->adminReservationPayment($demoId,['request_id'=>keyForTest(),'confirmed'=>true,'method'=>'cash',
    'amount_euros'=>'35','expected_revision'=>$demo['order']['reservation_revision']],'qa',true);
check(isset($demo['payments'][4]['receipt_url']),false,'no receipt for a refund');
check($t->reservationPublicReceipt($token)['refunded_cents'],3500,'refund visible');
check($t->reservationPublicReceipt($token)['paid_cents'],44500,'net after refund');
$demo=$t->adminUpdateReservation($demoId,['first_name'=>'Nuevo','last_name'=>'Titular','phone'=>'600000000',
    'quantity'=>4,'expected_revision'=>$demo['order']['reservation_revision']],'qa',true);
rejected(fn()=>$t->reservationPublicReceipt($token),'old link cannot reveal a new holder');
$token=parse_url($demo['payments'][0]['receipt_url'],PHP_URL_FRAGMENT);
$t->adminCancelReservation($demoId,['expected_revision'=>$demo['order']['reservation_revision'],'reason'=>'QA'],'qa');
check($t->reservationPublicReceipt($token)['occupancy_status'],'cancelled','historical receipt shows cancellation');
check(isset($late['payments'][1]['receipt_url']),false,'no receipt for online payment under review');
echo "PASS signed manual receipt, isolated public fields, replay, current balance, refunds and holder changes\n";

// Reopening a checkout, explicit retries and out-of-order signed notifications.
$retryBody=fixture();
$retryBody['email']='';
$retryBody['quantity']=1;
$retry=qaPaymentLink($t->adminCreateReservation($retryBody,'qa',true),'65');
$retryId=(int)$retry['order']['id'];
$retryLink=$retry['links'][0];
$urlToken=$retryLink['public_token'];
check($retryLink['expires_at'],null,'no automatic seven-day limit');
$firstForm=$t->startReservationLink($urlToken);
check($t->reservationPublicLink($urlToken)['can_resume'],false,'no replay after leaving checkout');
checkoutConflict(fn()=>$t->startReservationLink($urlToken),'abandoned attempt blocks a second redirect');
foreach(['9998','9999','8210','8220','0909','9051',''] as $uncertain){
    check(callback($firstForm,$uncertain)['pending'],true,'unresolved '.$uncertain);
    checkoutConflict(fn()=>$t->startReservationLink($urlToken),'no redirect while unresolved '.$uncertain);
}
callback($firstForm,'0190',null,false,['DS_PERMITEREINTENTO'=>'S']);
checkoutConflict(fn()=>$t->startReservationLink($urlToken),'retry still offered at gateway');
check((int)$p->query('SELECT COUNT(*) FROM payment_attempts WHERE order_id='.$retryId)->fetchColumn(),1,'one unresolved attempt');
check($t->adminReservationDetail($retryId)['processing_cents'],6500,'hold preserved');
callback($firstForm,'9915');
check($t->reservationPublicLink($urlToken)['retry'],true,'cardholder cancelled checkout only');
rejected(fn()=>qaPaymentLink($t->adminReservationDetail($retryId),'1'),'retry keeps allocation');
$parallel=[];
for($i=0;$i<2;$i++){
    $proc=proc_open([PHP_BINARY,__FILE__,'retry-race',$urlToken],[1=>['pipe','w'],2=>['pipe','w']],$pipes);
    $parallel[]=[$proc,$pipes];
}
$forms=[];
foreach($parallel as [$proc,$pipes]){
    $forms[]=json_decode(stream_get_contents($pipes[1]),true,512,JSON_THROW_ON_ERROR);
    $errors=stream_get_contents($pipes[2]);
    fclose($pipes[1]);fclose($pipes[2]);
    if(proc_close($proc)!==0)throw new RuntimeException($errors);
}
$issued=array_values(array_filter($forms,'is_array'));
check(count($issued),1,'only one tab receives a signed form');
$secondForm=$issued[0];
check(gatewayNumber($secondForm)!==gatewayNumber($firstForm),true,'fresh bank order after cancellation');
callback($firstForm,'9915');
checkoutConflict(fn()=>$t->startReservationLink($urlToken),'delayed cancellation cannot reopen retry');
callback($secondForm,'0184');
$thirdForm=$t->startReservationLink($urlToken);
check(gatewayNumber($thirdForm)!==gatewayNumber($secondForm),true,'new card after failed authentication');
callback($thirdForm);
callback($thirdForm);
callback($secondForm,'0190');
check($t->reservationPublicLink($urlToken)['status'],'paid','same URL confirms payment');
rejected(fn()=>$t->startReservationLink($urlToken),'cannot reuse paid link');
check(count($t->adminReservationDetail($retryId)['payments']),1,'single receipt');
check((int)$p->query('SELECT COUNT(*) FROM payment_attempts WHERE order_id='.$retryId)->fetchColumn(),3,'all attempts retained');
check(activeTickets($retryId),1,'single QR');

$retryBody['request_id']=keyForTest();
$r=qaPaymentLink($t->adminCreateReservation($retryBody,'qa',true),'65');
$token=$r['links'][0]['public_token'];
$first=$t->startReservationLink($token);
callback($first,'0190');
$second=$t->startReservationLink($token);
callback($first);
rejected(fn()=>$t->startReservationLink($token),'contradictory approval disables current link');
check($t->adminReservationDetail((int)$r['order']['id'])['processing_cents'],6500,'later attempt still tracked');
callback($second,'0190');
check($t->reservationPublicLink($token)['status'],'paid','earlier approval preserved');
check($t->adminReservationDetail((int)$r['order']['id'])['order']['review_cents'],6500,'unexpected approval flagged');

$retryBody['request_id']=keyForTest();
$r=$t->adminCreateReservation($retryBody,'qa',true);
$deadline=date('Y-m-d H:i:s',time()+7200);
$r=$t->adminReservationLink((int)$r['order']['id'],['request_id'=>keyForTest(),'expected_revision'=>$r['order']['reservation_revision'],'amount_euros'=>'65','expires_at'=>$deadline],'qa');
check($r['links'][0]['expires_at'],$deadline,'operator deadline respected');
$token=$r['links'][0]['public_token'];
$first=$t->startReservationLink($token);
$p->prepare('UPDATE ticket_reservation_links SET expires_at=DATE_SUB(NOW(),INTERVAL 1 DAY) WHERE id=?')->execute([$r['links'][0]['id']]);
rejected(fn()=>$t->startReservationLink($token),'expired checkout cannot restart');
callback($first);
check($t->reservationPublicLink($token)['status'],'paid','signed approval after deadline still counts');
echo "PASS same-link retries, parallel starts, gateway ambiguity, expiration and delayed approvals\n";

require __DIR__.'/reservation-group-fixture.php';
