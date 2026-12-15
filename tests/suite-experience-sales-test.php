<?php
declare(strict_types=1);
// Run with the isolated database of reservation-payments-test.php. No network or delivery worker.
require dirname(__DIR__).'/api/src/bootstrap.php';
use Perigallo\Ticketing\{Database, Ticketing, Redsys, Mailer};

if (env_value('DB_DATABASE') !== 'perigallo_reservation_qa' || env_value('DB_HOST') !== '127.0.0.1' || env_value('APP_ENV') !== 'test') {
    throw new RuntimeException('An isolated local test database is required.');
}
foreach (['REDSYS_ENV=test','PAYMENT_ENVIRONMENT=sandbox','REDSYS_MERCHANT_CODE=999008881','REDSYS_TERMINAL=1',
    'REDSYS_SIGNATURE_VERSION=HMAC_SHA256_V1','REDSYS_TEST_SECRET_KEY='.base64_encode(str_repeat('q',24)),
    'TICKET_QR_ENCRYPTION_KEY='.base64_encode(str_repeat('q',32)), 'HOLDED_ENABLED=false'] as $setting) putenv($setting);
$p = Database::pdo();
$t = new Ticketing($p, new Redsys(), new Mailer());
function verify(bool $state, string $test): void { if (!$state) throw new RuntimeException($test); }
function conflict(callable $fn): void {
    try { $fn(); } catch (RuntimeException $error) {
        if ($error instanceof PDOException || $error->getCode() !== 409) throw $error;
        return;
    }
    throw new RuntimeException('Expected a conflict');
}
function notifyPayment(array $order, string $result = '0000'): void {
    global $t;
    $gateway = new Redsys();
    $request = $gateway->decodeMerchantParameters($order['payment']['fields']['Ds_MerchantParameters']);
    $ref = $request['DS_MERCHANT_ORDER'];
    $encoded = $gateway->encodeMerchantParameters([
        'DS_ORDER'=>$ref,'DS_AMOUNT'=>$request['DS_MERCHANT_AMOUNT'],'DS_CURRENCY'=>'978','DS_MERCHANTCODE'=>'999008881',
        'DS_TERMINAL'=>'001','DS_TRANSACTIONTYPE'=>'0','DS_RESPONSE'=>$result,'DS_AUTHORISATIONCODE'=>'LOCAL',
    ]);
    $t->processRedsysNotification(['Ds_MerchantParameters'=>$encoded,'Ds_SignatureVersion'=>'HMAC_SHA256_V1',
        'Ds_Signature'=>$gateway->sign($encoded,$ref)]);
}
function orderId(array $order): int {
    global $p;
    $ref = (new Redsys())->decodeMerchantParameters($order['payment']['fields']['Ds_MerchantParameters'])['DS_MERCHANT_ORDER'];
    $q = $p->prepare('SELECT id FROM ticket_orders WHERE redsys_order=?');
    $q->execute([$ref]);
    return (int) $q->fetchColumn();
}
if (($argv[1] ?? '') === 'race') {
    try { $t->createOrder(json_decode(base64_decode($argv[2]), true)); echo 'held'; }
    catch (InvalidArgumentException $e) { if (!str_contains($e->getMessage(), 'plazas')) throw $e; echo 'full'; }
    exit;
}
if (!$p->query("SHOW TABLES LIKE 'events'")->fetchColumn()) {
    foreach (glob(dirname(__DIR__).'/database/migrations/*.sql') as $file) $p->exec(file_get_contents($file));
}
$id = $p->query('SELECT UUID()')->fetchColumn();
$plan = [
    'action'=>'publish', 'title'=>'Calçotada '.substr($id,0,8), 'description'=>'Un menú de temporada.', 'price_cents'=>4250,
    'capacity'=>3, 'starts_at'=>date('Y-m-d 21:00:00',strtotime('+10 days')), 'ends_at'=>date('Y-m-d 00:15:00',strtotime('+11 days')),
];
$sales = $t->changeSuiteSales($id, $plan, '');
verify($sales['published'] && $sales['available'] === 3, 'public stock');
conflict(fn () => $t->changeSuiteSales($id, $plan, ''));
$event = $t->getEventBySlug($sales['slug']);
verify($event['suite_programme'] && count($event['ticket_types']) === 1 && $event['ticket_types'][0]['final_price_cents'] === 4250, 'single admission price');
conflict(fn () => $t->adminUpdateEvent($event['id'], ['capacity'=>999]));
conflict(fn () => $t->adminSetEventPublication($event['id'], false));
$buy = fn (int $n) => [
    'event_slug'=>$event['slug'], 'first_name'=>'Demo', 'last_name'=>'Local', 'email'=>'demo@example.test', 'phone'=>'+34600000000',
    'privacy_accepted'=>true, 'terms_accepted'=>true, 'age_requirement_accepted'=>true, 'dress_code_accepted'=>true,
    'attendees'=>array_fill(0,$n,['name'=>'Invitado']), 'items'=>[['ticket_type_id'=>$event['ticket_types'][0]['id'],'quantity'=>$n]],
];
$declined = $t->createOrder($buy(1));
verify($t->suiteSales($id)['reserved'] === 1, 'reserve while paying');
notifyPayment($declined,'0190');
verify($t->suiteSales($id)['available'] === 3, 'denial releases places');
$paid = $t->createOrder($buy(2));
notifyPayment($paid);
notifyPayment($paid);
$stock = $t->suiteSales($id);
verify($stock['sold'] === 2 && $stock['available'] === 1 && $stock['reserved'] === 0, 'payment and callback retry');
$paused = $t->changeSuiteSales($id, ['action'=>'pause','version'=>$sales['version']], '');
verify(!$paused['published'] && !$t->getEventBySlug($sales['slug']), 'pause removes the offer');
conflict(fn () => $t->changeSuiteSales($id, array_merge($plan,['capacity'=>1,'version'=>$paused['version']]),''));
$sales = $t->changeSuiteSales($id, $plan + ['version'=>$paused['version']], '');
verify($t->getEventBySlug($sales['slug'])['ticket_types'][0]['id'] === $event['ticket_types'][0]['id'], 'same ticket after resuming');
$late = $t->createOrder($buy(1));
$p->prepare('UPDATE ticket_orders SET reservation_expires_at=DATE_SUB(NOW(),INTERVAL 1 MINUTE) WHERE id=?')->execute([orderId($late)]);
verify($t->suiteSales($id)['available'] === 1, 'expiry releases last seat');
$workers = [];
for ($i=0; $i<2; $i++) {
    $proc = proc_open([PHP_BINARY,'-d','disable_functions=mail',__FILE__,'race',base64_encode(json_encode($buy(1)))],[1=>['pipe','w']],$pipes);
    $workers[] = [$proc,$pipes[1]];
}
$results = [];
foreach ($workers as [$proc,$stream]) {
    $results[] = stream_get_contents($stream);
    fclose($stream);
    verify(proc_close($proc) === 0, 'worker failed');
}
sort($results);
verify($results === ['full','held'], 'only one order gets the final seat');
notifyPayment($late);
verify($t->suiteSales($id)['sold'] === 2 && $t->suiteSales($id)['available'] === 0, 'late payment cannot oversell');
verify($t->getEventBySlug($sales['slug'])['ticket_types'][0]['status'] === 'sold_out', 'checkout disabled at capacity');
$t->adminRecordRefund(orderId($paid),'qa','Prueba');
notifyPayment($paid);
verify($t->suiteSales($id)['available'] === 2, 'refund releases seats even on repeated notifications');
echo "Suite sales stock, pause, replay, expiry, refund and concurrent checkout OK\n";
