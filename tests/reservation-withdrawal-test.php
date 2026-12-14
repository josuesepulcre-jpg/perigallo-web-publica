<?php
declare(strict_types=1);
// Reuse the isolated schema, fixtures, and synthetic gateway from the integration suite.
require __DIR__.'/reservation-payments-test.php';

foreach (['accepted','denied','verified'] as $resolution) {
    $body=fixture();
    $body['email']='';
    $body['quantity']=20;
    $original=qaPaymentLink($t->adminCreateReservation($body,'qa',true),'600');
    $id=(int)$original['order']['id'];
    $link=$original['links'][0];
    $lid=(int)$link['id'];
    $token=$link['public_token'];
    $gateway=$t->startReservationLink($token);
    $withdraw=['expected_revision'=>$original['order']['reservation_revision'],'withdraw_only'=>true];
    $edit=['first_name'=>'Prueba','last_name'=>'Local','phone'=>'600000000','quantity'=>19];
    rejected(fn()=>$t->adminUpdateReservation($id,$edit+$withdraw,'qa',true),'live attempt blocks seat change');
    rejected(fn()=>$t->adminCancelReservationLink($id,$lid,$withdraw,'qa',false),'owner required');
    $disabled=$t->adminCancelReservationLink($id,$lid,$withdraw,'owner',true);
    check($disabled['withdrawn_cents'],60000,'unsettled 600');
    check($disabled['links'][0]['url'],null,'withdrawn link cannot be copied');
    check($t->reservationPublicLink($token)['status'],'cancelled','old URL disabled');
    rejected(fn()=>$t->startReservationLink($token),'old URL cannot replay checkout');
    $edit['expected_revision']=$disabled['order']['reservation_revision'];
    rejected(fn()=>$t->adminUpdateReservation($id,['quantity'=>9]+$edit,'qa',true),'total must cover attempt');
    rejected(fn()=>pay($disabled,'701'),'hold preserved for offline payment');
    $updated=$t->adminUpdateReservation($id,$edit,'qa',true);
    check((int)$updated['order']['ticket_quantity'],19,'19 seats');
    check((int)$updated['order']['outstanding_cents'],123500,'1235 outstanding');
    $queued=qaPaymentLink($updated,$resolution==='accepted'?'600':'1235');
    $replacement=$queued['links'][0]['public_token'];
    check($queued['links'][0]['waiting_for_previous'],true,'replacement is conditional');
    check($t->reservationPublicLink($replacement)['status'],'processing','payment button hidden');
    check($t->reservationPublicLink($replacement)['can_resume'],false,'no resume for a replacement');
    rejected(fn()=>$t->startReservationLink($replacement),'no parallel checkout');
    rejected(fn()=>qaPaymentLink($queued,'1'),'only one replacement may be waiting');
    foreach(['9998','9999','0909','8210'] as $code){
        callback($gateway,$code);
        rejected(fn()=>$t->startReservationLink($replacement),'intermediate response holds replacement');
    }
    if($resolution==='accepted'){
        callback($gateway);
        callback($gateway);
        $after=$t->adminReservationDetail($id);
        check(count($after['payments']),1,'late approval recorded once');
        check($after['order']['outstanding_cents'],63500,'only 635 still due');
        check($t->reservationPublicLink($replacement)['status'],'cancelled','replacement cancelled');
        rejected(fn()=>$t->startReservationLink($replacement),'cannot pay after late approval');
        continue;
    }
    if($resolution==='verified'){
        $close=['expected_revision'=>$queued['order']['reservation_revision']];
        rejected(fn()=>$t->adminCancelReservationLink($id,$lid,$close,'owner',true),'unverified release');
        $t->adminCancelReservationLink($id,$lid,$close+['confirmed_no_charge'=>true,'reason'=>'QA verified no charge'],'owner',true);
    }else{
        callback($gateway,'0190');
    }
    check($t->reservationPublicLink($replacement)['status'],'pending','enable only once settled without payment');
    rejected(fn()=>$t->startReservationLink($token),'withdrawn URL still blocked');
    $newForm=$t->startReservationLink($replacement);
    callback($newForm);
    check($t->adminReservationDetail($id)['order']['paid_cents'],123500,'new amount paid once');
}
echo "PASS withdrawal, late approval, terminal denial, manual verification and replacement collection\n";
