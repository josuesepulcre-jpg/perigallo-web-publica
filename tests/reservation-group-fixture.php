<?php
declare(strict_types=1);
// Included only by the isolated integration suite, using its sandbox callbacks.
if (!isset($p,$t) || env_value('DB_DATABASE')!=='perigallo_reservation_qa' || env_value('REDSYS_ENV')!=='test') throw new RuntimeException('QA only');
$p->exec(file_get_contents(dirname(__DIR__).'/database/migrations/040_reservation_group_payments.sql'));
function groupAction(array $r,bool $revoke=false,bool $replace=false):array{
    global $t;
    return $t->adminReservationGroup((int)$r['order']['id'],['expected_revision'=>$r['order']['reservation_revision'],
        'replace_pending'=>$replace,'group_id'=>$r['group']['id']??null],'qa',$revoke);
}
function sharedToken(array $r):string{return parse_url($r['group']['url'],PHP_URL_FRAGMENT);}
function contribution(string $name,string $amount):array{return ['alias'=>$name,'amount_euros'=>$amount,'request_id'=>keyForTest()];}
$groupBody=array_replace(fixture(),['email'=>'','quantity'=>12,'notes'=>'PRIVATE']);
$gr=pay($t->adminCreateReservation($groupBody,'qa',true),'10');
$gr=qaPaymentLink($gr,'40');
rejected(fn()=>groupAction($gr),'replacement requires confirmation');
$gr=groupAction($gr,false,true);
check($gr['links'][0]['status'],'cancelled','replace only when confirmed');
$gid=(int)$gr['order']['id'];
$gt=sharedToken($gr);
check(sharedToken(groupAction($gr)),$gt,'reuse existing group');
$view=$t->publicReservationGroup($gt);
check([$view['places'],$view['other_cents'],$view['available_cents']],[12,1000,77000],'existing payment and capacity');
foreach(['PRIVATE','600000000','García',$gr['order']['public_token'],$gr['order']['redsys_order'],'@example'] as $hidden){
    check(str_contains(json_encode($view,JSON_UNESCAPED_UNICODE),$hidden),false,'no private fields');
}
rejected(fn()=>$t->publicReservationGroup(str_repeat('b',64)),'unknown token');
foreach(['0','-1','1.999','2e1','770.01',''] as $v)rejected(fn()=>$t->startReservationGroup($gt,contribution('Ana',$v)),'invalid amount');
foreach(['','<b>Alba</b>',str_repeat('a',41),'a@b.es'] as $v)rejected(fn()=>$t->startReservationGroup($gt,contribution($v,'1')),'invalid alias');
$a=contribution('María y José','220,75');
$formA=$t->startReservationGroup($gt,$a);
checkoutConflict(fn()=>$t->startReservationGroup($gt,$a),'double tap cannot replay group payment');
checkoutConflict(fn()=>$t->startReservationGroup($gt,['request_id'=>$a['request_id'],'resume'=>true]),'old clients cannot resume a group attempt');
check($t->publicReservationGroup($gt,$a['request_id'])['mine']['can_resume'],false,'no group resume button');
rejected(fn()=>$t->startReservationGroup($gt,array_replace($a,['amount_euros'=>'20'])),'idempotent amount');
check($t->publicReservationGroup($gt)['mine'],null,'other devices cannot resume');
check($t->publicReservationGroup($gt,$a['request_id'])['mine']['status'],'processing','only own attempt');
check($t->publicReservationGroup($gt)['payments'],[],'no unconfirmed names');
$gr=$t->adminReservationDetail($gid);
check($gr['links'][0]['url'],null,'no separate public child link');
rejected(fn()=>$t->startReservationLink($gr['links'][0]['public_token']),'no alternate checkout');
rejected(fn()=>pay($gr,'550'),'manual payment respects holds');
rejected(fn()=>$t->startReservationGroup($gt,contribution('Alba','549.26')),'group hold');
$denied=$t->startReservationGroup($gt,contribution('Alba','549.25'));
check($t->publicReservationGroup($gt)['available_cents'],0,'concurrent reservations of funds');
callback($denied,'9051');
check($t->publicReservationGroup($gt)['available_cents'],0,'duplicate order is not a decline');
callback($denied,'9999');
check($t->publicReservationGroup($gt)['available_cents'],0,'ambiguous response keeps hold');
callback($denied,'0116');
check($t->publicReservationGroup($gt)['available_cents'],54925,'decline releases funds');
$retryGroup=$t->startReservationGroup($gt,contribution('Alba','549.25'));
check(gatewayNumber($retryGroup)!==gatewayNumber($denied),true,'group retry after decline has its own order');
callback($retryGroup,'9915');
rejected(fn()=>callback($formA,'0000',222),'wrong amount');
rejected(fn()=>callback($formA,'0000',null,true),'invalid signature');
check($t->publicReservationGroup($gt)['paid_cents'],1000,'receipt requires valid authorization');
callback($formA);
callback($formA);
$view=$t->publicReservationGroup($gt);
check($view['payments'],[['payer_alias'=>'María y José','amount_cents'=>22075]],'only one confirmed payment');
check(activeTickets($gid),0,'partial contribution does not issue QR');
$gr=$t->adminReservationDetail($gid);
check($gr['payments'][1]['payer_alias'],'María y José','admin ledger identifies payer');
$gr=qaPaymentLink($gr,'49.25');
check($t->publicReservationGroup($gt)['available_cents'],50000,'coexist with individual amount');
$formB=$t->startReservationGroup($gt,contribution('Ana','500'));
$formC=$t->startReservationLink($gr['links'][0]['public_token']);
callback($formC);
callback($formB);
$view=$t->publicReservationGroup($gt);
check([$view['paid_cents'],$view['outstanding_cents'],$view['closed'],activeTickets($gid)],[78000,0,true,12],'one order paid and QR for 12 guests');
rejected(fn()=>$t->startReservationGroup($gt,contribution('Ana','1')),'final balance blocks further contributions');
$gr=groupAction($t->adminReservationDetail($gid),true);
rejected(fn()=>$t->publicReservationGroup($gt),'revocation removes access');
$small=array_replace(fixture(),['quantity'=>1,'email'=>'']);
$gr=groupAction($t->adminCreateReservation($small,'qa',true));
$gt=sharedToken($gr);
$jobs=[];
for($n=0;$n<2;$n++){
    $pipes=[];
    $proc=proc_open([PHP_BINARY,__DIR__.'/reservation-payments-test.php','group-race',$gt],[1=>['pipe','w'],2=>['pipe','w']],$pipes);
    $jobs[]=[$proc,$pipes];
}
$out=[];
foreach($jobs as [$proc,$pipes]){
    $out[]=trim(stream_get_contents($pipes[1]));
    $err=stream_get_contents($pipes[2]);
    fclose($pipes[1]);fclose($pipes[2]);
    if(proc_close($proc)!==0) throw new RuntimeException($err);
}
sort($out);
check($out,['conflict','started'],'two real simultaneous payers cannot exceed 65');
check($t->publicReservationGroup($gt)['available_cents'],2500,'one hold only');
$gr=groupAction($t->adminCreateReservation(array_replace($small,['request_id'=>keyForTest()]),'qa',true));
$gt=sharedToken($gr);
$late=$t->startReservationGroup($gt,contribution('Luis','10'));
$gr=groupAction($gr,true);
rejected(fn()=>$t->startReservationGroup($gt,contribution('Luis','1')),'revoked link cannot start payments');
callback($late);
$gr=groupAction($t->adminReservationDetail((int)$gr['order']['id']));
check($t->publicReservationGroup(sharedToken($gr))['other_cents'],1000,'late payment honored without naming previous group');
check($t->publicReservationGroup(sharedToken($gr))['payments'],[],'new link does not reveal old group names');
$t->adminCancelReservation((int)$gr['order']['id'],['expected_revision'=>$gr['order']['reservation_revision'],'reason'=>'QA'],'qa');
rejected(fn()=>$t->publicReservationGroup(sharedToken($gr)),'cancelled reservation private');
echo "PASS group contributions, concurrency, retries, confirmation, revocation, privacy, fixed and manual payments, QR\n";

require __DIR__.'/admin-sales-links-fixture.php';

require __DIR__.'/reservation-group-declines.php';
