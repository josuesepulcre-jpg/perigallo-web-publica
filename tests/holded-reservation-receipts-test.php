<?php
declare(strict_types=1);
// No real Holded transport or credentials are loaded by this test.
namespace Perigallo\Ticketing {
    final class HoldedClient
    {
        public bool $dry = false;
        public array $documents = [];
        public array $writes = [];
        public string $mode = '';
        public function configIssues(): array {return [];}
        public function enabled(): bool {return true;}
        public function dryRun(): bool {return $this->dry;}
        public function salesReceipts(array $filters): array
        {
            if ($this->mode==='failed_lookup') throw new HoldedException('Read error',null,null,true,'holded_network');
            if ($this->mode==='not_visible') return ['items'=>[],'has_more'=>false];
            if ($this->mode==='paged' && !isset($filters['cursor'])) return ['items'=>[],'has_more'=>true,'cursor'=>'next'];
            return ['items'=>$this->documents,'has_more'=>false];
        }
        public function createSalesReceipt(array $payload): array
        {
            $this->writes[]=$payload;
            $id='qa-'.bin2hex(random_bytes(6));
            $total=0;
            foreach ($payload['items'] as $line) {
                $total+=round($line['price']*$line['units']*(empty($line['taxes'])?1:1.10),2);
            }
            if ($this->mode==='mismatch') $total-=0.01;
            if ($this->mode==='lost') throw new HoldedException('Lost',null,null,true,'holded_network');
            $this->documents[]=['id'=>$id,'date'=>$payload['date'],'description'=>$payload['description'],
                'currency'=>'EUR','draft'=>$this->mode!=='approved','total'=>number_format($total,2,',','.')];
            if ($this->mode==='timeout') throw new HoldedException('Timeout',null,null,true,'holded_network');
            return in_array($this->mode,['no_id','failed_lookup'],true)?[]:['id'=>$id];
        }
    }
}
namespace {
require dirname(__DIR__).'/api/src/bootstrap.php';
use Perigallo\Ticketing\{Database,Ticketing,Redsys,Mailer,HoldedSyncService,HoldedClient,HoldedReservationReceipts,HoldedFiscalPolicy};
if (env_value('DB_DATABASE')!=='perigallo_reservation_qa'||env_value('DB_HOST')!=='127.0.0.1'||env_value('APP_ENV')!=='test') throw new RuntimeException('Isolated test DB required');
$db=Database::pdo();
foreach (['HOLDED_DEFAULT_TAX_ID'=>'iva','HOLDED_DEFAULT_TAX_RATE'=>'10','HOLDED_PAYMENT_METHOD_ID'=>'card',
    'HOLDED_TREASURY_ID'=>'test','HOLDED_SALES_RECEIPT_SERIES_ID'=>'qa','HOLDED_SALES_ACCOUNT_ID'=>'qa',
    'TICKET_QR_ENCRYPTION_KEY'=>str_repeat('q',32),'HOLDED_SIMPLIFIED_MAX_CENTS'=>'40000',
    'REDSYS_ENV'=>'test','REDSYS_MERCHANT_CODE'=>'999008881','REDSYS_TERMINAL'=>'1','PAYMENT_ENVIRONMENT'=>'sandbox',
    'REDSYS_SIGNATURE_VERSION'=>'HMAC_SHA256_V1','REDSYS_TEST_SECRET_KEY'=>base64_encode(str_repeat('q',24))] as $k=>$v) putenv("$k=$v");
function check($value,$expected,$label){if($value!==$expected)throw new RuntimeException($label.' '.json_encode([$value,$expected]));}
function nonce(){return bin2hex(random_bytes(16));}
$gateway=new Redsys();
$t=new Ticketing($db,$gateway,new Mailer());
$fake=new HoldedClient();
$worker=new HoldedReservationReceipts($db,$fake);
$legacy=new HoldedSyncService($db,$fake);
$event=$t->adminCreateEvent(['title'=>'QA Holded '.nonce(),'capacity'=>100]);
$eventId=(int)$event['id'];
$db->exec('UPDATE events SET status="published",visible=1 WHERE id='.$eventId);
$type=$t->adminCreateTicketType($eventId,['name'=>'Menú','price_cents'=>10909,'capacity'=>100,'tax_rate'=>10]);
$db->exec('UPDATE ticket_types SET status="on_sale",visible=1 WHERE id='.(int)$type['id']);
// A rounded taxable base must not increase the amount sent to Holded.
$fixed = $t->adminCreateTicketType($eventId, ['name'=>'Precio final', 'fixed_total_cents'=>6000,
    'capacity'=>4, 'tax_rate'=>10, 'visible'=>true, 'active'=>true, 'status'=>'on_sale']);
$test = $t->createTestOrder($eventId, [
    'first_name'=>'Demo', 'last_name'=>'Local', 'email'=>'test@example.invalid', 'phone'=>'+34600000000',
    'privacy_accepted'=>true, 'terms_accepted'=>true, 'age_requirement_accepted'=>true, 'dress_code_accepted'=>true,
    'items'=>[['ticket_type_id'=>$fixed['id'], 'quantity'=>3]], 'attendees'=>array_fill(0,3,['name'=>'Invitado']),
]);
$receiptClient = new HoldedClient();
$issue = new ReflectionMethod(HoldedSyncService::class, 'issueDocument');
$issue->invoke(new HoldedSyncService($db,$receiptClient), [
    'id'=>(int)$db->query('SELECT order_id FROM ticket_order_items WHERE ticket_type_id='.(int)$fixed['id'])->fetchColumn(),
    'paid_at'=>now_mysql(), 'redsys_order'=>'QA', 'payment_method'=>'card',
], 'salesreceipt');
check($receiptClient->documents[0]['total'], '180,00', 'three tickets with VAT included');
function booking(){
    global $t,$eventId,$type;
    return $t->adminCreateReservation(['request_id'=>nonce(),'event_id'=>$eventId,'ticket_type_id'=>$type['id'],
        'first_name'=>'Caso','last_name'=>'Local','phone'=>'600000000','quantity'=>4],'qa',true);
}
function addCard($r,$amount='120',$method='card_present'){
    global $t;
    $body=['request_id'=>nonce(),'expected_revision'=>$r['order']['reservation_revision'],'amount_euros'=>$amount,
        'method'=>$method,'notes'=>'PRIVATE','reference'=>'PRIVATE'];
    $id=(int)$r['order']['id'];
    $t->adminReservationPayment($id,$body,'qa');
    return $t->adminReservationPayment($id,$body,'qa');
}
function retryDue($pid){
    global $db;
    $db->exec('UPDATE holded_reservation_receipts SET next_attempt_at=NOW() WHERE payment_id='.(int)$pid);
}
$r=addCard(booking());
$oid=(int)$r['order']['id'];
$pid=(int)$r['payments'][0]['id'];
check(count($r['payments']),1,'retry manual');
check($r['payments'][0]['holded_receipt_status'],'pending','queued immediately');
check($r['order']['outstanding_cents'],36000,'outstanding');
$fake->dry=true;
check($worker->sync($pid),'pending','dry run');
check(count($fake->writes),0,'no writes while off');
$fake->dry=false;
$fake->mode='no_id';
check($worker->sync($pid),'synced','read back missing id');
check($worker->sync($pid),'synced','idempotent');
check(count($fake->writes),1,'one ticket');
$first=$fake->writes[0];
check(str_contains(json_encode($first),'PRIVATE'),false,'no private memo');
check($first['items'][0]['taxes'],['iva'],'tax configured');
check(round($first['items'][0]['price']*110),12000.0,'exact 120 VAT included');
check($first['date'],substr($r['payments'][0]['paid_at'],0,10),'date of payment');
$r=addCard($t->adminReservationDetail($oid),'360');
$second=(int)$r['payments'][1]['id'];
$fake->mode='timeout';
check($worker->sync($second),'verifying','unknown POST result');
retryDue($second);
$fake->mode='paged';
check($worker->sync($second),'synced','recover without second POST');
check(count($fake->writes),2,'one per movement');
check($fake->writes[0]['description']!==$fake->writes[1]['description'],true,'per receipt reference');
check($t->adminReservationDetail($oid)['order']['holded_status'],'synced','aggregate');
$legacy->queuePaidProductionOrder($oid);
check($legacy->syncOrder($oid),'pending','no duplicate order ticket for EUR 480');
check(count($fake->writes),2,'no aggregate write');
$refund=$t->adminReservationPayment($oid,['request_id'=>nonce(),'expected_revision'=>$r['order']['reservation_revision'],
    'method'=>'card_present','amount_euros'=>'10','confirmed'=>true],'qa',true);
check($refund['order']['holded_status'],'requires_review','manual review after refund');
check(isset($refund['payments'][2]['holded_receipt_status']),false,'refund is not a receipt');
$cash=addCard(booking(),'120','cash');
check(isset($cash['payments'][0]['holded_receipt_status']),false,'exclude cash');
$test=booking();
$db->exec('UPDATE ticket_orders SET is_test=1,environment="sandbox" WHERE id='.(int)$test['order']['id']);
$test=addCard($test);
check(isset($test['payments'][0]['holded_receipt_status']),false,'exclude test');
function onlineAdvance(int $cents) {
    global $t,$gateway,$db,$fake,$worker;
    $before=count($fake->writes);
    $online=booking();
    $id=(int)$online['order']['id'];
    $online=$t->adminReservationLink($id,['request_id'=>nonce(),'amount_euros'=>number_format($cents/100,2,'.',''),'expected_revision'=>$online['order']['reservation_revision']],'qa');
    $form=$t->startReservationLink($online['links'][0]['public_token']);
    $request=$gateway->decodeMerchantParameters($form['fields']['Ds_MerchantParameters']);
    $body=['DS_ORDER'=>$request['DS_MERCHANT_ORDER'],'DS_AMOUNT'=>(string)$cents,'DS_CURRENCY'=>'978','DS_MERCHANTCODE'=>'999008881',
        'DS_TERMINAL'=>'001','DS_TRANSACTIONTYPE'=>'0','DS_RESPONSE'=>'0000','DS_AUTHORISATIONCODE'=>'local'];
    $encoded=$gateway->encodeMerchantParameters($body);
    $callback=['Ds_MerchantParameters'=>$encoded,'Ds_SignatureVersion'=>'HMAC_SHA256_V1','Ds_Signature'=>$gateway->sign($encoded,$body['DS_ORDER'])];
    $t->processRedsysNotification($callback);
    $t->processRedsysNotification($callback);
    $online=$t->adminReservationDetail($id);
    check(count($online['payments']),1,'repeated accepted callback');
    $movement=$online['payments'][0];
    check($movement['holded_receipt_status'],'pending','online queued');
    $db->exec('UPDATE payment_attempts SET environment="production" WHERE id='.(int)$movement['payment_attempt_id']);
    check($worker->sync((int)$movement['id']),'synced','online advance');
    check(count($fake->writes),$before+1,'one ticket for repeated notification');
    check((int)round($fake->writes[$before]['items'][0]['price']*110),$cents,'exact amount VAT included');
}
onlineAdvance(18000);
$fake->mode='lost';
$lost=(int)addCard(booking())['payments'][0]['id'];
check($worker->sync($lost),'verifying','network unknown');
retryDue($lost);
check($worker->sync($lost),'verifying','read only recovery');
check(count($fake->writes),4,'never blindly replay');
$fake->mode='approved';
$approved=(int)addCard(booking())['payments'][0]['id'];
check($worker->sync($approved),'requires_review','unexpected approval');
$stale=(int)addCard(booking())['payments'][0]['id'];
$db->exec('UPDATE holded_reservation_receipts SET status="processing",updated_at=DATE_SUB(NOW(),INTERVAL 1 HOUR) WHERE payment_id='.$stale);
check($worker->sync($stale),'verifying','stale worker never issues again');
check(count($fake->writes),5,'stale job only reads');
// Run the same dispatcher as cron against an isolated, due card movement.
$fake->mode='';
$scheduled=addCard(booking(),'105');
$scheduledId=(int)$scheduled['payments'][0]['id'];
$db->exec('UPDATE holded_reservation_receipts SET next_attempt_at="2000-01-01" WHERE payment_id='.$scheduledId);
putenv('HOLDED_AUTO_SEND_EMAIL=false');
$summary=$legacy->due(1);
check($summary['reservation_receipts']['synced'],1,'cron dispatch');
check($t->adminReservationDetail((int)$scheduled['order']['id'])['payments'][0]['holded_receipt_status'],'synced','cron result');
// Card drafts have no amount ceiling, even when a non-card threshold is configured.
$policy=new HoldedFiscalPolicy();
foreach ([39999,40000,40001,48000,625000] as $cents) {
    foreach (['card','card_online','card_present'] as $method) {
        $charge=['payment_method'=>$method,'total_cents'=>$cents];
        check($policy->documentType($charge),'salesreceipt','card amount '.$cents);
        check($policy->documentType($charge+['billing_requested'=>1]),'invoice','explicit invoice');
    }
}
check($policy->documentType(['payment_method'=>'bizum','total_cents'=>40001]),'invoice','unchanged non-card policy');
check($policy->documentType(['payment_method'=>'card','total_cents'=>48000,'holded_document_id'=>'already-linked',
    'holded_document_type'=>'invoice']),'invoice','existing invoice must remain linked');
check($policy->documentType(['payment_method'=>'card','total_cents'=>48000,'holded_sync_attempts'=>1,
    'holded_document_type'=>'invoice']),'invoice','existing invoice attempt must not switch type');
onlineAdvance(40001);
$oversize=addCard(booking(),'480');
$largeId=(int)$oversize['payments'][0]['id'];
$before=count($fake->writes);
check($worker->sync($largeId),'synced','full 480 EUR in person');
check($worker->sync($largeId),'synced','full payment replay');
check($legacy->syncOrder((int)$oversize['order']['id']),'pending','no second order document');
check(count($fake->writes),$before+1,'only one high-value receipt');
check(end($fake->documents)['total'],'480,00','full movement total');

$examples=[
    ['web','not_visible',4,10909,1091],
    ['manual_card','paged',4,10909,1091],
    ['manual_card','failed_lookup',4,10909,1091],
    ['web','rounded',2,4545,455],
    ['web','rounded',4,4545,455],
    ['manual_card','rounded',10,4545,455],
    ['web','rounded',6,10909,1091],
    ['manual_card','mismatch',4,10909,1091],
];
foreach ($examples as [$channel,$mode,$units,$base,$tax]) {
    $sale=booking();
    $oid=(int)$sale['order']['id'];
    $amount=($base+$tax)*$units;
    $db->prepare('UPDATE ticket_order_items SET quantity=?,unit_base_cents=?,unit_tax_cents=?,unit_price_cents=?,total_cents=?
        WHERE order_id=?')->execute([$units,$base,$tax,$base+$tax,$amount,$oid]);
    $db->prepare('UPDATE ticket_orders SET sales_channel=?,status="paid",payment_status="paid",paid_at=NOW(),
        holded_excluded=0,holded_exclusion_reason=NULL,total_cents=? WHERE id=?')->execute([$channel,$amount,$oid]);
    $db->prepare('INSERT INTO payment_attempts (order_id,redsys_order,environment,amount_cents,currency,
        signature_version,payment_method,status,created_at,updated_at)
        SELECT id,redsys_order,"production",total_cents,currency,"HMAC_SHA256_V1","card","accepted",NOW(),NOW()
        FROM ticket_orders WHERE id=?')->execute([$oid]);
    $legacy->queuePaidProductionOrder($oid);
    $before=count($fake->writes);
    $fake->mode=$mode;
    if ($mode==='mismatch') {
        check($legacy->syncOrder($oid),'requires_review','review amount mismatch');
        check(count($fake->writes),$before+1,'no extra ticket on mismatch');
        check($db->query("SELECT holded_document_id FROM ticket_orders WHERE id=$oid")->fetchColumn(),end($fake->documents)['id'],'retain mismatched ticket ID');
        continue;
    }
    if ($mode==='failed_lookup') {
        check($legacy->syncOrder($oid),'requires_review','no retry after ambiguous document write');
        check(count($fake->writes),$before+1,'only one ambiguous write');
        continue;
    }
    if ($mode==='not_visible') {
        check($legacy->syncOrder($oid),'errors','delay read until draft visible');
    }
    $fake->mode='paged';
    check($legacy->syncOrder($oid),'synced','high-value '.$channel.' receipt');
    check($legacy->syncOrder($oid),'synced','idempotent '.$channel);
    check(count($fake->writes),$before+1,'one draft per sale');
    check(count($fake->writes[$before]['items']),$mode==='rounded'?$units:1,'split only when grouping affects VAT');
    check(end($fake->documents)['total'],number_format($amount/100,2,',','.'),'matches gross charge');
    check($db->query("SELECT holded_document_type FROM ticket_orders WHERE id=$oid")->fetchColumn(),'salesreceipt','ticket not invoice');
}
echo "PASS Holded reservation receipts: manual, Redsys, card drafts above EUR 400, linked invoice, mixed callbacks, dry run, VAT, pagination, missing ID, verification, no aggregate, no refund or test documents\n";
}
