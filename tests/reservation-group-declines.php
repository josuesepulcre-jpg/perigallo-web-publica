<?php
declare(strict_types=1);

use Perigallo\Ticketing\{Redsys,RedsysGroupQuery};

if (!isset($p,$t) || env_value('DB_DATABASE')!=='perigallo_reservation_qa' || env_value('REDSYS_ENV')!=='test') throw new RuntimeException('QA only');

// The worker and XML signature checks run unmodified. Substitute only the HTTPS transport.
function groupMonitor(array $fields=[],bool $invalid=false,?Closure $during=null,bool $multiple=false):RedsysGroupQuery{
    $gateway=new Redsys();
    return new RedsysGroupQuery($gateway,static function(string $body) use ($fields,$invalid,$during,$multiple,$gateway){
        $query=html_entity_decode($body,ENT_XML1);
        preg_match('~<Version .*?</Version>~',$query,$block);
        preg_match('~<Ds_Order>([0-9]+)</Ds_Order>~',$query,$order);
        preg_match('~<Signature>(.*?)</Signature>~',$query,$signature);
        check(str_contains($query,'<Monitor>'),true,'read-only request');
        check($gateway->validateSignature($block[0],$signature[1],$order[1]),true,'signed request');
        if($during)$during();
        $row='<Response>';
        foreach(array_replace(['Ds_MerchantCode'=>'999008881','Ds_Terminal'=>'1','Ds_Order'=>$order[1],
            'Ds_TransactionType'=>'0','Ds_Currency'=>'978','Ds_Amount'=>'12000','Ds_State'=>'F',
            'Ds_Response'=>'0101','Ds_CardNumber'=>'MASKED-DO-NOT-STORE'],$fields) as $key=>$value){
            if($value!==null)$row.='<'.$key.'>'.$value.'</'.$key.'>';
        }
        $row.='</Response>';
        $v='<Version Ds_Version="0.0"><Message>'.$row.($multiple?$row:'').'</Message></Version>';
        $answer='<Messages>'.$v.'<Signature>'.($invalid?'invalid':$gateway->sign($v,$order[1])).'</Signature></Messages>';
        return '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><consultaOperacionesReturn>'
            .htmlspecialchars($answer,ENT_XML1).'</consultaOperacionesReturn></soap:Body></soap:Envelope>';
    });
}
function dueGroup(array $form):void{
    global $p;
    $p->prepare('UPDATE payment_attempts SET created_at=NOW()-INTERVAL 5 MINUTE,updated_at=NOW()-INTERVAL 5 MINUTE WHERE redsys_order=?')
        ->execute([gatewayNumber($form)]);
}
$personal=qaPaymentLink($t->adminCreateReservation(array_replace(fixture(),['email'=>'','quantity'=>1]),'qa',true),'65');
$personalForm=$t->startReservationLink($personal['links'][0]['public_token']);
dueGroup($personalForm);
check(callback($personalForm,'0115')['pending'],true,'unchanged individual rules');
$case=fixture();
$case['quantity']=11;$case['email']='';$case['unit_price_euros']='120';
$g=groupAction(pay($t->adminCreateReservation($case,'qa',true),'1200'));
$groupToken=sharedToken($g);
$last=contribution('Prueba','120');
$lastForm=$t->startReservationGroup($groupToken,$last);
check($t->publicReservationGroup($groupToken)['available_cents'],0,'last place held');
$seen=[];
$notDue=$t->checkGroupDeclines(new RedsysGroupQuery(new Redsys(),static function($xml)use(&$seen){
    $seen[]=$xml;
    return '<empty/>';
}));
foreach([$personalForm,$lastForm] as $excluded){
    check(str_contains(implode('',$seen),gatewayNumber($excluded)),false,'no lookup on individual or fresh attempt');
}
check($t->reservationPublicLink($personal['links'][0]['public_token'])['status'],'processing','individual link untouched');
rejected(fn()=>callback($lastForm,'0101',null,true),'unsigned decline');
rejected(fn()=>callback($lastForm,'0101',1),'wrong decline amount');
foreach([['Ds_State'=>'S','Ds_Response'=>null],['Ds_State'=>'P'],['Ds_State'=>'A'],['Ds_Response'=>'0000'],
    ['Ds_Response'=>'9998'],['Ds_Response'=>'0909'],['Ds_Response'=>'9051'],['Ds_Response'=>'8210'],
    ['Ds_PermiteReintento'=>'SI'],['Ds_ErrorCode'=>'XML0024'],['Ds_Amount'=>'12001'],['Ds_Order'=>'123456789012'],
    ['Ds_Currency'=>'840'],['Ds_Terminal'=>'2'],['Ds_MerchantCode'=>'1'],['Ds_TransactionType'=>'3'],
    ['Ds_AuthorisationCode'=>'123456']] as $values){
    dueGroup($lastForm);
    check($t->checkGroupDeclines(groupMonitor($values))['released'],0,'unresolved or mismatched response '.json_encode($values));
}
dueGroup($lastForm);
check($t->checkGroupDeclines(groupMonitor([],true))['errors']>0,true,'unsigned query response');
dueGroup($lastForm);
check($t->checkGroupDeclines(groupMonitor([],false,null,true))['released'],0,'ambiguous transaction history');
check($t->publicReservationGroup($groupToken)['available_cents'],0,'no release on ambiguity');
dueGroup($lastForm);
check($t->checkGroupDeclines(groupMonitor())['released'],1,'signed final denial releases the last place');
$view=$t->publicReservationGroup($groupToken,$last['request_id']);
check([$view['paid_cents'],$view['available_cents'],$view['processing_cents'],$view['mine']['status']],[120000,12000,0,'failed'],'group automatically usable again');
check(str_contains($p->query('SELECT raw_response FROM payment_attempts WHERE redsys_order='.$p->quote(gatewayNumber($lastForm)))->fetchColumn(),'MASKED'),false,'no card data stored');
callback($lastForm,'0101');
$again=$t->startReservationGroup($groupToken,contribution('Prueba','120'));
check(gatewayNumber($again)!==gatewayNumber($lastForm),true,'fresh order after automatic release');
callback($again,'0101',null,false,['DS_PERMITEREINTENTO'=>'SI']);
dueGroup($again);
check($t->checkGroupDeclines(groupMonitor())['released'],0,'explicit gateway retry protected');
callback($again,'0115',null,false,['DS_PERMITEREINTENTO'=>'NO']);
check($t->publicReservationGroup($groupToken)['available_cents'],12000,'signed final notification takes effect immediately');
$final=$t->startReservationGroup($groupToken,contribution('Prueba','120'));
dueGroup($final);
check($t->checkGroupDeclines(groupMonitor([],false,fn()=>callback($final)))['released'],0,'concurrent payment wins');
callback($final,'0101');
check($t->publicReservationGroup($groupToken)['paid_cents'],132000,'late denial cannot reverse a payment');
callback($lastForm);
callback($lastForm);
$review=$t->adminReservationDetail((int)$g['order']['id']);
check([$review['order']['review_cents'],count($review['payments'])],[12000,3],'contradictory late capture recorded once for review');
echo "PASS group decline notifications, signed Monitor fallback, retries, incomplete sessions, races and late captures\n";
