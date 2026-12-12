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
            if ($this->mode==='paged' && !isset($filters['cursor'])) return ['items'=>[],'has_more'=>true,'cursor'=>'next'];
            return ['items'=>$this->documents,'has_more'=>false];
        }
        public function createSalesReceipt(array $payload): array
        {
            $this->writes[]=$payload;
            $line=$payload['items'][0];
            $id='qa-'.bin2hex(random_bytes(6));
            $total=round($line['price']*1.10,2);
            if ($this->mode==='lost') throw new HoldedException('Lost',null,null,true,'holded_network');
            $this->documents[]=['id'=>$id,'date'=>$payload['date'],'description'=>$payload['description'],
                'currency'=>'EUR','draft'=>$this->mode!=='approved','total'=>number_format($total,2,',','.')];
            if ($this->mode==='timeout') throw new HoldedException('Timeout',null,null,true,'holded_network');
            return $this->mode==='no_id'?[]:['id'=>$id];
        }
    }
}
namespace {
require dirname(__DIR__).'/api/src/bootstrap.php';
use Perigallo\Ticketing\{Database,Ticketing,Redsys,Mailer,HoldedSyncService,HoldedClient,HoldedReservationReceipts};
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
$oversize=addCard(booking(),'480');
check($worker->sync((int)$oversize['payments'][0]['id']),'requires_review','existing invoice rule per payment');
$online=booking();
$id=(int)$online['order']['id'];
$online=$t->adminReservationLink($id,['request_id'=>nonce(),'amount_euros'=>'180','expected_revision'=>$online['order']['reservation_revision']],'qa');
$form=$t->startReservationLink($online['links'][0]['public_token']);
$request=$gateway->decodeMerchantParameters($form['fields']['Ds_MerchantParameters']);
$body=['DS_ORDER'=>$request['DS_MERCHANT_ORDER'],'DS_AMOUNT'=>'18000','DS_CURRENCY'=>'978','DS_MERCHANTCODE'=>'999008881',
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
check(count($fake->writes),3,'one ticket for repeated notification');
check(round($fake->writes[2]['items'][0]['price']*110),18000.0,'exact 180 VAT included');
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
echo "PASS Holded reservation receipts: manual, Redsys, mixed callbacks, dry run, VAT, pagination, missing ID, verification, no aggregate, no refund or test documents\n";
}
