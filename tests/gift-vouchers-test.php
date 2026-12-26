<?php
declare(strict_types=1);
// Run with mail disabled. Reuse the isolated ticketing integration fixtures.
if (function_exists('mail')) throw new RuntimeException('Run with -d disable_functions=mail');
require __DIR__.'/reservation-payments-test.php';
$p->exec(file_get_contents(dirname(__DIR__).'/database/migrations/037_gift_vouchers.sql'));
$purchase = ['people'=>2,'email'=>'qa@example.invalid','accepted'=>true,'amount_cents'=>1];
foreach ([['people'=>0],['people'=>7],['people'=>1.5],['accepted'=>false],['email'=>'bad']] as $invalid) {
    rejected(fn()=>$t->startGift($invalid+$purchase),'invalid checkout');
}
$form = $t->startGift($purchase);
$receipt = fn() => $t->giftStatus($form['receipt'],true);
check($receipt()['amountCents'],7600,'server sets price');
check(isset($receipt()['url']),false,'return does not grant redemption');
rejected(fn()=>$t->giftStatus($form['receipt'],false),'receipt is not a gift');
rejected(fn()=>callback($form,'0000',1),'incorrect amount');
rejected(fn()=>callback($form,'0000',null,true),'invalid signature');
foreach (['DS_CURRENCY'=>'840','DS_MERCHANTCODE'=>'other','DS_TERMINAL'=>'002','DS_TRANSACTIONTYPE'=>'7','DS_RESPONSE'=>''] as $key=>$value) {
    rejected(fn()=>callback($form,'0000',null,false,[$key=>$value]),$key);
}
check($receipt()['status'],'pending','invalid notifications do not issue');
callback($form);
$paid=$receipt();
check($paid['status'],'paid','issued');
$token=parse_url($paid['url'], PHP_URL_FRAGMENT);
$info=$t->giftStatus($token,false);
check($info['people'],2,'redeem full party');
check($info['reference'],$form['reference'],'reservation reference');
check(str_contains(json_encode($info),'@'),false,'buyer remains private');
check(isset($info['url']),false,'no sharing secrets returned to verifier');
callback($form);
callback($form,'0190');
check($receipt(),$paid,'no reissue on replay');
$failed=$t->startGift(['people'=>1]+$purchase);
callback($failed,'0190');
check($t->giftStatus($failed['receipt'],true)['status'],'denied','rejection');
$p->prepare("UPDATE gift_vouchers SET status='void' WHERE reference=?")->execute([$form['reference']]);
rejected(fn()=>$t->giftStatus($token,false),'void');
echo "PASS gift price, signed notification, receipt separation, idempotency, privacy and revocation\n";
