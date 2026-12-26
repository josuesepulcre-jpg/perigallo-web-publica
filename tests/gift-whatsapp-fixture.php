<?php
declare(strict_types=1);

// Intercept the adapter's cURL calls. No sockets, customer records or bank requests.
namespace Perigallo\Ticketing {
    function curl_init(string $url): object { return (object)['url'=>$url]; }
    function curl_setopt_array(object $handle, array $opts): bool { $handle->options=$opts; return true; }
    function curl_getinfo(object $handle, int $key): int { return $handle->status; }
    function curl_close(object $handle): void {}
    function curl_exec(object $handle): string {
        global $waPosts, $waStatus, $waButton, $waReject;
        $handle->status=200;
        if ($handle->options[CURLOPT_CUSTOMREQUEST]==='GET') {
            if (!str_contains($handle->url, '/111/message_templates?name=bono_regalo_perigallo_v1')) throw new \LogicException('Incorrect gift account');
            return json_encode(['data'=>[[
                'name'=>'bono_regalo_perigallo_v1','status'=>$waStatus,'language'=>'es','category'=>'UTILITY',
                'components'=>[['type'=>'BUTTONS','buttons'=>[['type'=>'URL','url'=>$waButton]]]],
            ]]]);
        }
        $waPosts[] = [$handle->url,json_decode($handle->options[CURLOPT_POSTFIELDS],true)];
        if ($waReject) { $handle->status=400; return '{}'; }
        return '{"messages":[{"id":"test-only"}]}';
    }
}

namespace {
    if (!isset($t,$p,$purchase) || getenv('DB_DATABASE')!=='perigallo_reservation_qa' || function_exists('mail')) exit(1);
    $waPosts=[];
    $waStatus='APPROVED';
    $waButton='https://perigallo.com/entradas/regala/invitacion/#{{1}}';
    $waReject=false;
    $waInput=['delivery'=>'whatsapp','contact'=>'600 000 000','permission'=>true,'automatic'=>true]+$purchase;
    $contactFor=function(array $f) use ($p) {
        $q=$p->prepare('SELECT delivery_contact FROM gift_vouchers WHERE reference=?');
        $q->execute([$f['reference']]);
        return $q->fetchColumn();
    };
    putenv('APP_ENV=production');
    putenv('REDSYS_ENV=production');
    putenv('REDSYS_PRODUCTION_SECRET_KEY='.base64_encode(str_repeat('q',24)));
    putenv('REDSYS_PRODUCTION_URL=https://bank.invalid/');
    putenv('META_ACCESS_TOKEN=fixture');
    putenv('META_PHONE_NUMBER_ID=333');
    putenv('META_WABA_ID=444');
    putenv('GIFT_WHATSAPP_WABA_ID=');
    putenv('GIFT_WHATSAPP_PHONE_NUMBER_ID=');
    rejected(fn()=>$t->startGift($waInput),'must not use ticket sender');
    putenv('GIFT_WHATSAPP_WABA_ID=111');
    putenv('GIFT_WHATSAPP_PHONE_NUMBER_ID=222');
    $abandoned=$t->startGift($waInput);
    $p->prepare('UPDATE gift_vouchers SET created_at=NOW()-INTERVAL 2 DAY WHERE reference=?')->execute([$abandoned['reference']]);
    $declined=$t->startGift($waInput);
    check($contactFor($abandoned),null,'abandoned checkout clears phone');
    callback($declined,'0190');
    check($contactFor($declined),null,'denial clears phone');
    $auto=$t->startGift($waInput);
    check($contactFor($auto),'34600000000','normalize recipient');
    rejected(fn()=>callback($auto,'0000',1),'incorrect amount');
    rejected(fn()=>callback($auto,'0000',null,true),'invalid signature');
    check(count($waPosts),0,'never send before payment');
    callback($auto);
    callback($auto);
    check(count($waPosts),1,'one automatic message across repeated notifications');
    [$endpoint,$payload]=$waPosts[0];
    check(str_ends_with($endpoint,'/222/messages'),true,'dedicated gift sender');
    check($payload['to'],'34600000000','recipient only');
    check($payload['template']['name'],'bono_regalo_perigallo_v1','template');
    $components=$payload['template']['components'];
    $receipt=$t->giftStatus($auto['receipt'],true);
    check($receipt['deliveryStatus'],'accepted','acceptance is distinct from delivery');
    check($contactFor($auto),null,'phone erased after dispatch');
    check(array_column($components[0]['parameters'],'text'),['2 personas',implode('/',array_reverse(explode('-',$receipt['expiresOn']))),$receipt['printCode']],'no price or buyer data');
    check($components[1]['parameters'][0]['text'],parse_url($receipt['url'],PHP_URL_FRAGMENT),'private invitation button');
    foreach (['paused','wrong-url','rejected'] as $fault) {
        $f=$t->startGift($waInput);
        $waStatus=$fault==='paused'?'PAUSED':'APPROVED';
        $waButton=$fault==='wrong-url'?'https://example.invalid/#{{1}}':'https://perigallo.com/entradas/regala/invitacion/#{{1}}';
        $waReject=$fault==='rejected';
        callback($f);
        callback($f);
        $state=$t->giftStatus($f['receipt'],true);
        check($state['deliveryStatus'],'failed','no false success');
        check(isset($state['url']),true,'invitation available after failure');
        check($contactFor($f),null,'delete contact even on provider failure');
    }
    check(count($waPosts),2,'no duplicate or unapproved dispatch');
    echo "PASS automatic gift WhatsApp, consent, live template, recipient, callback replay and failure handling\n";
}
