<?php
declare(strict_types=1);

use Perigallo\Ticketing\{TicketPrice, Redsys, Ticketing};

// Loaded by the isolated reservation test suite. No network or provider calls.
(static function (PDO $db, Ticketing $app): void {
    $data = ['phone'=>'+34600000000'] + fixture();
    $eid = $data['event_id'];
    $tid = $data['ticket_type_id'];
    $legacy = $app->adminUpdateTicketType($eid, $tid, ['price_cents'=>5455, 'tax_rate'=>10]);
    check($legacy['final_price_cents'], 6001, 'legacy base plus VAT');
    $fixed = $app->adminUpdateTicketType($eid, $tid, ['fixed_total_cents'=>6000, 'price_cents'=>1]);
    check([$fixed['price_cents'], $fixed['tax_cents'], $fixed['final_price_cents']], [5455,545,6000], 'server derives base');
    check($app->adminUpdateTicketType($eid, $tid, ['name'=>'Menú'])['fixed_total_cents'], 6000, 'preserve price');
    check($app->adminDuplicateTicketType($eid, $tid)['fixed_total_cents'], 6000, 'duplicate price');
    foreach ([['price_cents'=>6000], ['fee_cents'=>6001], ['fixed_total_cents'=>-1], ['fixed_total_cents'=>1.2], ['tax_rate'=>10.001]] as $bad) {
        rejected(fn()=>$app->adminUpdateTicketType($eid, $tid, $bad), 'invalid price');
    }
    check(TicketPrice::split(['fixed_total_cents'=>0])['total'], 0, 'free ticket');
    check(TicketPrice::split(['fixed_total_cents'=>6000, 'tax_rate'=>10, 'fee_cents'=>500])['base'], 5000, 'included fee');
    $event = $app->adminGetEvent($eid);
    $summary = array_column($app->listEvents(), null, 'slug')[$event['slug']];
    check((int)$summary['price_from_cents'], 6000, 'listing');
    check($app->getEventBySlug($event['slug'])['ticket_types'][0]['final_price_cents'], 6000, 'public ticket');
    $buy = fn(int $n)=>$data + [
        'event_slug'=>$event['slug'], 'privacy_accepted'=>true, 'terms_accepted'=>true,
        'age_requirement_accepted'=>true, 'dress_code_accepted'=>true,
        'attendees'=>array_fill(0, $n, ['name'=>'Invitado']), 'items'=>[['ticket_type_id'=>$tid,'quantity'=>$n]],
    ];
    foreach ([1, 2, 10] as $qty) {
        $order = $qty === 2 ? $app->createTestOrder($eid, $buy($qty)) : $app->createOrder($buy($qty));
        $form = (new Redsys())->decodeMerchantParameters($order['payment']['fields']['Ds_MerchantParameters']);
        check((int)$form['DS_MERCHANT_AMOUNT'], 6000*$qty, 'gateway amount');
        $item = $db->query('SELECT unit_base_cents, unit_tax_cents, unit_fee_cents, total_cents FROM ticket_order_items WHERE ticket_type_id='.$tid.' ORDER BY id DESC LIMIT 1')->fetch(PDO::FETCH_NUM);
        check(array_map('intval',$item), [5455,545,0,6000*$qty], 'stored amounts');
    }
    check((int)$app->adminCreateCashOrder($buy(2)+['cash_discount_euros'=>'5'], 'qa')['order']['total_cents'], 11500, 'cash discount');
    check($app->adminCreateReservation($data, 'qa', false)['order']['total_cents'], 48000, 'group reservation');
    check($app->adminUpdateTicketType($eid, $tid, ['fixed_total_cents'=>null])['final_price_cents'], 6001, 'restore base mode');
    echo "PASS fixed gross, legacy base, preview, gateway, discounted cash and group reservation\n";
})($p, $t);
