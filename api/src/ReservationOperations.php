<?php
declare(strict_types=1);
namespace Perigallo\Ticketing;

use PDO;
use RuntimeException;
use InvalidArgumentException;

/** Additional operations on canonical ticket_orders. No second inventory or gateway. */
trait ReservationOperations
{
    use ReservationGroupPayments;

    private ?bool $reservationSchema = null;

    private function reservationAudit(string $actor,string $action,int $id,array $context): void
    {
        $this->pdo->prepare('INSERT INTO ticket_admin_audit_logs (actor,action,entity_type,entity_id,context_json,created_at) VALUES (?,?,"ticket_order",?,?,NOW())')->execute([$actor,$action,$id,json_encode($context,JSON_THROW_ON_ERROR)]);
    }

    private function reservationSchemaAvailable(): bool
    {
        if ($this->reservationSchema !== null) return $this->reservationSchema;
        $q=$this->pdo->query("SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='ticket_orders' AND column_name='reservation_revision'");
        return $this->reservationSchema=(int)$q->fetchColumn()===1;
    }

    private function reservationRequireSchema(): void
    {
        if (!$this->reservationSchemaAvailable()) throw new RuntimeException('La gestión de pagos parciales todavía no está disponible.',503);
    }

    private function reservationKey(array $data): string
    {
        $key=(string)($data['request_id']??'');
        if (!preg_match('/^[A-Za-z0-9_-]{12,80}$/',$key)) throw new InvalidArgumentException('Falta una referencia válida para guardar esta operación.');
        return $key;
    }

    private function reservationHash(array $data): string { return hash('sha256',json_encode($data,JSON_THROW_ON_ERROR)); }

    private function reservationVersion(array $order,array $data): void
    {
        if (!array_key_exists('expected_revision',$data) || (int)$data['expected_revision']!==(int)$order['reservation_revision']) throw new RuntimeException('La reserva ha cambiado. Recarga su ficha antes de guardar.',409);
    }

    private function reservationTransaction(callable $operation): mixed
    {
        for($try=0;;$try++) {
            $this->pdo->beginTransaction();
            try { $result=$operation();$this->pdo->commit();$this->reservationRevenueCache=null;return $result; }
            catch(\Throwable $e) { if($this->pdo->inTransaction())$this->pdo->rollBack();if($e instanceof \PDOException && in_array((int)($e->errorInfo[1]??0),[1205,1213],true) && $try<2){usleep(10000);continue;}throw $e; }
        }
    }

    private function reservationLock(int $id): array
    {
        $o=$this->lockedOrder($id);
        if(($o['sales_channel']??'')!=='reservation')throw new RuntimeException('Esta operación corresponde a las reservas con pagos parciales.',409);
        return $o;
    }

    private function reservationActive(array $o): bool
    {
        return !in_array($o['status'],['cancelled','refunded','expired'],true) && ($o['status']==='paid'||empty($o['reservation_expires_at'])||strtotime($o['reservation_expires_at'])>time());
    }

    private function reservationFinance(array $o,array $payments): array
    {
        $received=0;$refunded=0;$methods=[];$review=0;
        foreach($payments as $p){$amount=(int)$p['amount_cents'];$refund=$p['kind']==='refund';if($refund)$refunded+=$amount;else $received+=$amount;$methods[$p['method']]=($methods[$p['method']]??0)+($refund?-$amount:$amount);if(isset($p['review_amount_cents']))$review+=(int)$p['review_amount_cents'];elseif(!empty($p['review_required']))$review+=$amount;}
        $net=$received-$refunded;$total=(int)$o['total_cents'];
        $economic=$net>=$total?'paid':($refunded>0?($net===0?'refunded':'partially_refunded'):($net>0?'partial':'pending'));
        $occupancy=in_array($o['status'],['cancelled','refunded'],true)?'cancelled':(!$this->reservationActive($o)?'expired':($o['order_status']==='confirmed'?'confirmed':'pending'));
        return ['is_reservation'=>true,'received_cents'=>$received,'refunded_cents'=>$refunded,'paid_cents'=>$net,'outstanding_cents'=>max(0,$total-$net),'credit_cents'=>max(0,$net-$total),'review_cents'=>$review,'payments_by_method'=>$methods,'economic_status'=>$economic,'occupancy_status'=>$occupancy,'reservation_revision'=>(int)$o['reservation_revision']];
    }

    private function reservationEnrichOrders(array $orders): array
    {
        $ids=array_values(array_map(fn($o)=>(int)$o['id'],array_filter($orders,fn($o)=>($o['sales_channel']??'')==='reservation')));
        if(!$ids||!$this->reservationSchemaAvailable())return $orders;
        $q=$this->pdo->prepare('SELECT order_id,kind,method,SUM(amount_cents) amount_cents,SUM(CASE WHEN review_required=1 THEN amount_cents ELSE 0 END) review_amount_cents FROM ticket_reservation_payments WHERE order_id IN ('.implode(',',array_fill(0,count($ids),'?')).') GROUP BY order_id,kind,method');$q->execute($ids);$by=[];foreach($q->fetchAll() as $p)$by[$p['order_id']][]=$p;
        // Existing list queries deliberately select a bounded set of order fields.
        $q=$this->pdo->prepare('SELECT id,reservation_revision,holded_exclusion_reason,TIME_FORMAT(reservation_time,"%H:%i") AS reservation_time FROM ticket_orders WHERE id IN ('.implode(',',array_fill(0,count($ids),'?')).')');
        $q->execute($ids);
        $details=array_column($q->fetchAll(),null,'id');
        $manualDue=(new ReservationReminders($this->pdo))->manualDue($ids);
        foreach($orders as &$o){
            if(($o['sales_channel']??'')!=='reservation')continue;
            $o['reservation_revision']=$details[$o['id']]['reservation_revision']??0;
            $o['reservation_time']=$details[$o['id']]['reservation_time']??null;
            $o['reminder_link_ids']=$manualDue[$o['id']]??[];
            $o['holded_by_receipt']=($details[$o['id']]['holded_exclusion_reason']??'')==='reservation_card_receipts';
            $o+=$this->reservationFinance($o,$by[$o['id']]??[]);
        }
        unset($o);
        return $orders;
    }

    private function reservationPayments(int $id): array
    {
        $q=$this->pdo->prepare('SELECT * FROM ticket_reservation_payments WHERE order_id=? ORDER BY paid_at,id');$q->execute([$id]);return $q->fetchAll();
    }

    private function reservationHolds(int $id): int
    {
        $q=$this->pdo->prepare('SELECT COALESCE(SUM(amount_cents),0) FROM ticket_reservation_links WHERE order_id=? AND status="processing"');$q->execute([$id]);return (int)$q->fetchColumn();
    }

    // A withdrawn URL can still have an unsettled gateway attempt. Keep the
    // processing hold until Redsys responds or the owner verifies no charge.
    private function reservationWithdrawnCents(int $id): int
    {
        $q=$this->pdo->prepare('SELECT COALESCE(SUM(amount_cents),0) FROM ticket_reservation_links
            WHERE order_id=? AND status="processing" AND cancellation_reason IS NOT NULL');
        $q->execute([$id]);
        return (int)$q->fetchColumn();
    }

    private function reservationCancelPendingLinks(int $id,string $reason): void
    {
        $this->pdo->prepare('UPDATE ticket_reservation_links SET status="cancelled",cancellation_reason=?,updated_at=NOW() WHERE order_id=? AND status="pending"')->execute([$reason,$id]);
    }

    private function reservationContact(array $data): array
    {
        $first=clean_string((string)($data['first_name']??''),120);$last=clean_string((string)($data['last_name']??''),160);$phone=clean_string((string)($data['phone']??''),60);$email=mb_strtolower(clean_string((string)($data['email']??''),190));
        if(!$first||!$last||!$phone)throw new InvalidArgumentException('Indica nombre, apellidos y teléfono del cliente.');
        if($email!==''&&!filter_var($email,FILTER_VALIDATE_EMAIL))throw new InvalidArgumentException('Revisa el correo electrónico.');
        return [$first,$last,trim($first.' '.$last),$email,$phone];
    }

    // Hora Cero has one shared quota. The private menu does not create a
    // public tariff or give the event a second pool of seats.
    private function reservationChildType(): ?int
    {
        $catalog=json_decode(file_get_contents(__DIR__.'/season-catalog.json'),true,512,JSON_THROW_ON_ERROR);
        $q=$this->pdo->prepare('SELECT t.id,t.name FROM ticket_types t JOIN events e ON e.id=t.event_id
            WHERE e.slug=? AND t.active=1 AND t.status NOT IN ("draft","archived") ORDER BY t.sort_order,t.id');
        $q->execute([$catalog['plans']['hora']['slug']]);
        $types=$q->fetchAll();
        foreach($types as $type)if(preg_match('/infantil/iu',$type['name']))return null;
        return isset($types[0])?(int)$types[0]['id']:null;
    }

    public function adminReservationMeta(): array
    {
        return $this->adminCashOrderMeta()+['shared_child_type_id'=>$this->reservationChildType()];
    }

    private function reservationUnitCents(mixed $value): int
    {
        if(!(is_string($value)||is_int($value)||is_float($value))||!preg_match('/^\d{1,7}(?:[.,]\d{1,2})?$/D',trim((string)$value))){
            throw new InvalidArgumentException('Indica el precio por persona con un máximo de dos decimales. Usa 0 para una invitación.');
        }
        return $this->cashDiscountCents($value);
    }

    private function reservationPrice(array $type,?int $requested,bool $canEditPrice,?int $oldPrice): array
    {
        $base=(int)$type['price_cents'];$taxRate=(float)($type['tax_rate']??0);$fee=(int)($type['fee_cents']??0);$tax=(int)round($base*$taxRate/100);$reference=$base+$tax+$fee;
        $price=$requested??$oldPrice??$reference;
        if(!$canEditPrice&&$price!==($oldPrice??$reference))throw new RuntimeException('Solo la cuenta propietaria puede ajustar el precio.',403);
        if($price===0)return [0,0,0,$taxRate,0,$reference];
        if($price<$fee||$price>100000000)throw new InvalidArgumentException('El precio por persona no es válido.');
        if($price!==$reference){$base=(int)round(($price-$fee)*100/(100+$taxRate));$tax=$price-$fee-$base;}
        return [$price,$base,$tax,$taxRate,$fee,$reference];
    }

    /** Old clients use one line per ticket type. New ones identify each price
     * group by its order item, independently of the shared inventory ID. */
    private function reservationRequestedItems(array $data): array
    {
        $items=$data['items']??[['ticket_type_id'=>$data['ticket_type_id']??0,'quantity'=>$data['quantity']??0]+(array_key_exists('unit_price_euros',$data)?['unit_price_euros'=>$data['unit_price_euros']]:[])];
        if(!is_array($items)||!$items||count($items)>100)throw new InvalidArgumentException('Indica entre 1 y 100 grupos de precios.');
        $out=[];$total=0;$keyed=isset(reset($items)['line_key']);
        foreach($items as $item){
            if(!is_array($item))throw new InvalidArgumentException('El desglose de menús no es válido.');
            $type=filter_var($item['ticket_type_id']??0,FILTER_VALIDATE_INT);$qty=filter_var($item['quantity']??0,FILTER_VALIDATE_INT);
            $key=$item['line_key']??$type;
            if($keyed!==isset($item['line_key'])||($keyed&&(!is_string($key)||!preg_match('/^(item|new)-[1-9][0-9]{0,18}$/D',$key)))){
                throw new InvalidArgumentException('Revisa los grupos de precios de la reserva.');
            }
            if(!$type||$type<1||!$qty||$qty<1||$qty>5000||isset($out[$key]))throw new InvalidArgumentException('Revisa las tarifas y cantidades de los menús.');
            $out[$key]=['ticket_type_id'=>$type,'quantity'=>$qty];
            if($keyed)$out[$key]['line_key']=$key;
            if(($item['child_menu']??false)===true)$out[$key]['child_menu']=true;
            if(array_key_exists('unit_price_euros',$item))$out[$key]['unit_price_euros']=$item['unit_price_euros'];
            $total+=$qty;
        }
        if($total>5000)throw new InvalidArgumentException('Indica entre 1 y 5000 personas en total.');
        if(!$keyed)ksort($out);
        return array_values($out);
    }

    private function reservationMenuLines(int $eventId,array $requested,bool $canEditPrice,array $oldItems=[],bool $wasActive=false,string $mode='standard'): array
    {
        $keyed=isset($requested[0]['line_key']);
        $oldByKey=[];$held=[];$needed=[];
        foreach($oldItems as $old){
            if(!(int)$old['quantity'])continue;
            $typeId=(int)$old['ticket_type_id'];
            $key=$keyed?'item-'.$old['id']:$typeId;
            if(isset($oldByKey[$key]))throw new RuntimeException('Actualiza la página para conservar todos los precios de esta reserva.',409);
            $oldByKey[$key]=$old;
            if($wasActive)$held[$typeId]=($held[$typeId]??0)+(int)$old['quantity'];
        }
        foreach($requested as $item){
            $typeId=$item['ticket_type_id'];
            $needed[$typeId]=($needed[$typeId]??0)+$item['quantity'];
        }
        // Check the combined quantity once per type, including every free seat.
        ksort($needed);$types=[];
        $q=$this->pdo->prepare('SELECT * FROM ticket_types WHERE id=? AND event_id=? FOR UPDATE');
        foreach($needed as $typeId=>$quantity){
            $q->execute([$typeId,$eventId]);$type=$q->fetch();
            if(!$type)throw new InvalidArgumentException('El menú no pertenece a este evento.');
            $types[$typeId]=$type;
            $extra=$quantity-($held[$typeId]??0);
            if($extra>0){
                $available=$mode==='manual_reserve'?$this->manualReserveAvailableForType($type):$this->standardAvailableForType($type);
                if($extra>$available)throw new RuntimeException('No hay suficientes plazas para '.$type['name'].' en el cupo seleccionado.',409);
            }
        }
        $lines=[];$sharedChild=null;
        foreach($requested as $item){
            $typeId=$item['ticket_type_id'];$type=$types[$typeId];
            $key=$item['line_key']??$typeId;
            $old=$oldByKey[$key]??null;
            if(($keyed&&str_starts_with($key,'item-')&&!$old)||($old&&(int)$old['ticket_type_id']!==$typeId)){
                throw new InvalidArgumentException('Este grupo de precios no corresponde a la reserva.');
            }
            $enabled=!empty($type['active'])&&!in_array($type['status'],['draft','archived'],true);
            if(!$enabled&&(!$old||$item['quantity']>(int)$old['quantity']))throw new InvalidArgumentException('El menú '.$type['name'].' no está activo para este evento.');
            $name=$old['ticket_type_name']??$type['name'];
            if(!empty($item['child_menu'])){
                $sharedChild??=$this->reservationChildType();
                if(!$keyed||$sharedChild!==$typeId||($old&&$name!=='Menú infantil'))throw new InvalidArgumentException('El menú infantil no está disponible para esta tarifa.');
                if(!$old&&!$canEditPrice)throw new RuntimeException('Solo la cuenta propietaria puede fijar el precio infantil.',403);
                if(!isset($item['unit_price_euros']))throw new InvalidArgumentException('Indica el precio del menú infantil.');
                $name='Menú infantil';
            }
            $privateChild=$name==='Menú infantil'&&!preg_match('/infantil/iu',$type['name']);
            $price=$old?(int)$old['unit_price_cents']:null;
            $requestedPrice=array_key_exists('unit_price_euros',$item)?$this->reservationUnitCents($item['unit_price_euros']):$price;
            if($old&&$requestedPrice===$price){
                [$base,$tax,$rate,$fee,$reference]=[$old['unit_base_cents'],$old['unit_tax_cents'],$old['tax_rate'],$old['unit_fee_cents'],$old['reference_unit_price_cents']];
                if(!$canEditPrice&&$item['quantity']>(int)$old['quantity']&&($privateChild||$price!==(int)$reference)){
                    throw new RuntimeException('Solo la cuenta propietaria puede añadir plazas con precio personalizado.',403);
                }
            }else{
                [$price,$base,$tax,$rate,$fee,$reference]=$this->reservationPrice($type,$requestedPrice,$canEditPrice,$price);
            }
            // There is no published child price to use as a comparison.
            if($privateChild)$reference=$price;
            $lines[]=['key'=>$key,'name'=>$name,'type'=>$type,'quantity'=>$item['quantity'],'price'=>$price,'base'=>$base,'tax'=>$tax,'rate'=>$rate,'fee'=>$fee,'reference'=>$reference,'total'=>$price*$item['quantity'],'old'=>$old];
        }
        return $lines;
    }

    private function reservationTime(mixed $value): ?string
    {
        if ($value === null || $value === '') return null;
        if (!is_string($value) || !preg_match('/\A(?:[01][0-9]|2[0-3]):[0-5][0-9]\z/', $value)) {
            throw new InvalidArgumentException('Indica una hora de reserva válida en formato HH:MM.');
        }
        return $value;
    }

    public function adminCreateReservation(array $data,string $actor,bool $canEditPrice): array
    {
        $this->reservationRequireSchema();$key=$this->reservationKey($data);$contact=$this->reservationContact($data);$requested=$this->reservationRequestedItems($data);$qty=array_sum(array_column($requested,'quantity'));$eventId=(int)($data['event_id']??0);
        if($eventId<1)throw new InvalidArgumentException('Selecciona un evento.');
        $occupancy=(string)($data['occupancy_status']??'confirmed');if(!in_array($occupancy,['confirmed','pending'],true))throw new InvalidArgumentException('Estado inicial de reserva no válido.');
        $expiry=trim((string)($data['reservation_expires_at']??''));$expiry=$expiry!==''?$this->cashReservationExpiry($expiry):($occupancy==='pending'?$this->cashReservationExpiry(''):null);
        $notes=clean_string((string)($data['notes']??''),1000);$mode=($data['inventory_mode']??'standard')==='manual_reserve'?'manual_reserve':'standard';$hash=array_key_exists('items',$data)?$this->reservationHash([$contact,$requested,$eventId,$occupancy,$data['reservation_expires_at']??'',$notes,$mode]):$this->reservationHash([$contact,$qty,$eventId,$requested[0]['ticket_type_id'],$data['unit_price_euros']??null,$occupancy,$data['reservation_expires_at']??'',$notes,$mode]);
        $time=$this->reservationTime($data['reservation_time']??null);
        if($time!==null)$hash=$this->reservationHash([$hash,$time]);
        $id=$this->reservationTransaction(function()use($data,$actor,$canEditPrice,$key,$contact,$requested,$qty,$eventId,$occupancy,$expiry,$notes,$mode,$hash,$time){
            $this->pdo->prepare('SELECT id FROM events WHERE id=? FOR UPDATE')->execute([$eventId]);
            $q=$this->pdo->prepare('SELECT id,reservation_request_hash FROM ticket_orders WHERE reservation_request_id=?');$q->execute([$key]);if($old=$q->fetch()){if($old['reservation_request_hash']!==$hash)throw new RuntimeException('La referencia de guardado ya corresponde a otra reserva.',409);return (int)$old['id'];}
            $event=$this->requireAdminEvent($eventId);if(in_array($event['status'],['draft','archived','cancelled'],true))throw new InvalidArgumentException('Selecciona un evento disponible para reservas.');
            $this->lockEventPlaces($eventId,$requested);$lines=$this->reservationMenuLines($eventId,$requested,$canEditPrice,[],false,$mode);$total=array_sum(array_column($lines,'total'));if($total>2000000000)throw new InvalidArgumentException('El importe de la reserva es demasiado alto.');
            $q=$this->pdo->prepare('INSERT INTO ticket_orders (public_token,redsys_order,first_name,last_name,name,email,phone,subtotal_cents,total_cents,currency,status,order_status,payment_status,delivery_status,sales_channel,inventory_mode,cash_payment_status,cash_payment_notes,reservation_expires_at,reservation_time,reservation_request_id,reservation_request_hash,reservation_revision,is_test,environment,holded_status,holded_excluded,holded_exclusion_reason,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,"pending",?,"pending","pending","reservation",?,"not_applicable",?,?,?,?,?,1,?, ?,"not_required",1,"reservation_unpaid",NOW(),NOW())');
            $q->execute([public_token(),$this->nextRedsysOrder(),...$contact,$total,$total,env_value('REDSYS_CURRENCY','978'),$occupancy==='confirmed'?'confirmed':'pending_payment',$mode,$notes?:null,$expiry,$time,$key,$hash,!empty($event['is_test'])?1:0,!empty($event['is_test'])?'sandbox':'production']);$id=(int)$this->pdo->lastInsertId();
            foreach($lines as $l)$this->insertOrderItem($id,$eventId,(int)$l['type']['id'],$l['name'],$l['quantity'],$l['price'],$l['base'],$l['tax'],$l['rate'],$l['fee'],$l['reference'],$l['total'],null);
            $this->reservationAudit($actor,'reservation_created',$id,['event_id'=>$eventId,'quantity'=>$qty,'items'=>$requested,'total_cents'=>$total,'occupancy_status'=>$occupancy,'reservation_time'=>$time,'request_id'=>$key]);
            if($total===0)$this->reservationSync($id);
            return $id;
        });return $this->adminReservationDetail($id);
    }

    public function adminReservationDetail(int $id): array
    {
        $this->reservationRequireSchema();$o=$this->adminOrderById($id);if(($o['sales_channel']??'')!=='reservation')throw new RuntimeException('Reserva no encontrada.',404);
        $q=$this->pdo->prepare('SELECT i.*,e.starts_at AS event_starts_at,e.slug AS event_slug FROM ticket_order_items i JOIN events e ON e.id=i.event_id WHERE i.order_id=? AND i.quantity>0 ORDER BY i.id');$q->execute([$id]);$items=$q->fetchAll();
        $q=$this->pdo->prepare('SELECT l.*, a.redsys_order AS attempt_reference,
            (SELECT status FROM email_deliveries WHERE idempotency_key=CONCAT("reservation-link:",l.id)) AS email_status,
            (SELECT status FROM email_deliveries WHERE idempotency_key=CONCAT("reservation-reminder:",l.id)) AS reminder_status
            FROM ticket_reservation_links l
            LEFT JOIN payment_attempts a ON a.id=l.attempt_id AND a.order_id=l.order_id AND a.reservation_link_id=l.id
            WHERE l.order_id=? ORDER BY l.id DESC');
        $q->execute([$id]);
        $links=$q->fetchAll();
        $group=$this->reservationGroupDetail($id,$links);
        $withdrawn=$this->reservationWithdrawnCents($id);
        foreach($links as &$l){
            $l['reminder_ready']=in_array((int)$l['id'],$o['reminder_link_ids'],true);
            $l['reminder_at']=$l['reminder_due_utc']?date('d/m/Y H:i',strtotime($l['reminder_due_utc'].' UTC')):null;
            $l['withdrawn']=$l['status']==='processing'&&$l['cancellation_reason']!==null;
            $l['url']=($l['withdrawn']||isset($l['payer_alias']))?null:app_base_url().'/entradas/pago-reserva/?token='.rawurlencode($l['public_token']);
            if($l['status']==='pending'&&$this->reservationLinkExpired($l))$l['status']='expired';
            $l['waiting_for_previous']=$withdrawn>0&&$l['status']==='pending';
        }
        unset($l);
        $q=$this->pdo->prepare('SELECT action,actor,context_json,created_at FROM ticket_admin_audit_logs WHERE entity_type="ticket_order" AND entity_id=? ORDER BY id DESC LIMIT 50');$q->execute([$id]);
        $payments=$this->reservationPayments($id);
        $receiptStates=HoldedReservationReceipts::states($this->pdo,$id);
        $aliases=[];
        foreach($links as $link)if(isset($link['payer_alias'],$link['attempt_id']))$aliases[$link['attempt_id']]=$link['payer_alias'];
        foreach($payments as &$payment){
            if(isset($payment['payment_attempt_id'],$aliases[$payment['payment_attempt_id']]))$payment['payer_alias']=$aliases[$payment['payment_attempt_id']];
            if(isset($receiptStates[$payment['id']]))$payment['holded_receipt_status']=$receiptStates[$payment['id']];
            $token=$this->reservationReceiptToken($o,$payment);
            if($token!==null)$payment['receipt_url']=app_base_url().'/entradas/justificante/#'.$token;
        }
        unset($payment);
        // The panel replaces this order in the event summary immediately after an edit.
        $o['child_quantity']=$o['invited_quantity']=$o['invited_child_quantity']=0;
        foreach($items as $item){
            $child=preg_match('/infantil/iu',$item['ticket_type_name']);
            $quantity=(int)$item['quantity'];
            if($child)$o['child_quantity']+=$quantity;
            if((int)$item['unit_price_cents']===0){
                $o['invited_quantity']+=$quantity;
                if($child)$o['invited_child_quantity']+=$quantity;
            }
        }
        $o=$this->withPaymentLinkDelivery([$o])[0];
        return ['order'=>$o,'items'=>$items,'attendees'=>$this->reservationAttendees($id),'payments'=>$payments,'links'=>$links,'group'=>$group,'history'=>$q->fetchAll(),'withdrawn_cents'=>$withdrawn,'processing_cents'=>$this->reservationHolds($id)];
    }

    // A read-only capability for one ledger entry. A change of holder invalidates old links.
    private function reservationReceiptToken(array $order, array $payment): ?string
    {
        if ($order['sales_channel'] !== 'reservation' || $payment['kind'] !== 'receipt'
            || !in_array($payment['method'], ['cash','card_present','bank_transfer','other'], true)
            || !empty($payment['review_required']) || (int)$payment['amount_cents'] <= 0) {
            return null;
        }
        $secret = env_value('APP_SECRET') ?: env_value('TICKET_QR_ENCRYPTION_KEY');
        if (!$secret) return null;
        $payload = json_encode(['reservation-receipt-v1', $order['public_token'], $order['name'],
            (string)$payment['id'], $payment['idempotency_key']], JSON_THROW_ON_ERROR);
        $signature = hash_hmac('sha256', $payload, $secret, true);
        return $payment['id'].'-'.rtrim(strtr(base64_encode($signature), '+/', '-_'), '=');
    }

    public function reservationPublicReceipt(string $token): array
    {
        $missing = new RuntimeException('Este justificante no está disponible.', 404);
        if (!preg_match('/^([1-9][0-9]{0,18})-[A-Za-z0-9_-]{43}$/D', $token, $match)) throw $missing;
        $query = $this->pdo->prepare('SELECT p.id,p.order_id,p.kind,p.method,p.cash_purpose,p.amount_cents,p.paid_at,
            p.idempotency_key,p.review_required,o.public_token,o.sales_channel,o.name,o.redsys_order,
            o.total_cents,o.status,o.order_status,o.reservation_expires_at,o.reservation_revision,o.is_test,
            (SELECT e.title FROM ticket_order_items i JOIN events e ON e.id=i.event_id
             WHERE i.order_id=o.id AND i.quantity>0 ORDER BY i.id LIMIT 1) AS event_title
            FROM ticket_reservation_payments p JOIN ticket_orders o ON o.id=p.order_id WHERE p.id=?');
        $query->execute([$match[1]]);
        $row = $query->fetch();
        if (!$row || !hash_equals($this->reservationReceiptToken($row, $row) ?? '', $token)) throw $missing;

        $balance = $this->reservationFinance($row, $this->reservationPayments((int)$row['order_id']));
        return [
            'reference' => $row['redsys_order'], 'name' => $row['name'], 'event_title' => $row['event_title'],
            'is_test' => (bool)$row['is_test'], 'amount_cents' => (int)$row['amount_cents'],
            'paid_at' => $row['paid_at'], 'method' => $row['method'], 'cash_purpose' => $row['cash_purpose'], 'total_cents' => (int)$row['total_cents'],
            'paid_cents' => $balance['paid_cents'], 'refunded_cents' => $balance['refunded_cents'],
            'outstanding_cents' => $balance['outstanding_cents'], 'occupancy_status' => $balance['occupancy_status'],
        ];
    }

    private function reservationAttendees(int $id): array
    {
        $q=$this->pdo->prepare('SELECT a.id, a.order_item_id, i.ticket_type_id, a.ticket_sequence, a.attendee_name
            FROM ticket_attendees a JOIN ticket_order_items i ON i.id=a.order_item_id
            WHERE a.order_id=? AND a.ticket_sequence<=i.quantity ORDER BY i.id,a.ticket_sequence');
        $q->execute([$id]);
        return $q->fetchAll();
    }

    /** Existing positions keep their relative order. New places follow the retained ones. */
    private function reservationPeople(array $data, array $before, array $after): array
    {
        if(!array_key_exists('people',$data))return [];
        if(!is_array($data['people']))throw new InvalidArgumentException('Revisa la lista de personas.');
        $people=[];
        foreach($data['people'] as $key=>$rows){
            if(!isset($after[$key])||!is_array($rows)||!array_is_list($rows)||count($rows)!==$after[$key][0]){
                throw new InvalidArgumentException('La lista de personas debe coincidir con las plazas de cada menú.');
            }
            $last=0;
            $newPlace=false;
            foreach($rows as $row){
                if(!is_array($row)||!array_key_exists('position',$row)||!is_string($row['name']??null)){
                    throw new InvalidArgumentException('Revisa los nombres de las personas.');
                }
                $position=$row['position'];
                if($position===null){
                    $newPlace=true;
                }elseif($newPlace||!is_int($position)||$position<=$last||$position>($before[$key][0]??0)){
                    throw new InvalidArgumentException('Una de las plazas ya no coincide con la reserva.');
                }else{
                    $last=$position;
                }
                $people[$key][]=['position'=>$position,'name'=>clean_string($row['name'],190)];
            }
        }
        return $people;
    }

    private function reservationUpdatePeople(int $orderId,int $itemId,array $people,array $attendees,bool $seatsChanged): void
    {
        $tickets=[];
        if($seatsChanged||$people){
            $q=$this->pdo->prepare('SELECT id FROM tickets WHERE order_item_id=? AND status NOT IN ("cancelled","refunded") ORDER BY id FOR UPDATE');
            $q->execute([$itemId]);
            foreach($q->fetchAll(PDO::FETCH_COLUMN) as $index=>$ticketId)$tickets[$index+1]=$ticketId;
        }
        $kept=array_filter(array_column($people,'position'));
        if($seatsChanged){
            $cancel=$this->pdo->prepare('UPDATE tickets SET status="cancelled",updated_at=NOW() WHERE id=?');
            foreach(array_diff_key($tickets,array_flip($kept)) as $ticketId)$cancel->execute([$ticketId]);
            $delete=$this->pdo->prepare('DELETE FROM ticket_attendees WHERE id=?');
            foreach(array_diff_key($attendees,array_flip($kept)) as $attendee)$delete->execute([$attendee['id']]);
        }
        if(!$people)return;
        $update=$this->pdo->prepare('UPDATE ticket_attendees SET ticket_sequence=?,attendee_name=?,updated_at=NOW() WHERE id=?');
        $insert=$this->pdo->prepare('INSERT INTO ticket_attendees (order_id,order_item_id,ticket_id,ticket_sequence,attendee_name,created_at,updated_at) VALUES (?,?,?,?,?,NOW(),NOW())');
        foreach($people as $index=>$person){
            $position=$person['position'];
            $existing=$position===null?null:($attendees[$position]??null);
            if($existing){
                if($existing['attendee_name']!==$person['name']||$position!==$index+1)$update->execute([$index+1,$person['name'],$existing['id']]);
            }elseif($person['name']!==''){
                $ticketId=$position===null?null:($tickets[$position]??null);
                $insert->execute([$orderId,$itemId,$ticketId,$index+1,$person['name']]);
            }
        }
    }

    private function reservationSync(int $id, ?int $newCardPayment=null): void
    {
        $o=$this->reservationLock($id);
        $payments=$this->reservationPayments($id);
        $f=$this->reservationFinance($o,$payments);
        $byCard=HoldedReservationReceipts::hasCardReceipt($payments);
        $terminal=in_array($o['status'],['cancelled','refunded','expired'],true);$paid=$f['outstanding_cents']===0;
        $status=$terminal?$o['status']:($paid?'paid':'pending');$paymentStatus=$f['paid_cents']>=(int)$o['total_cents']?'paid':($f['economic_status']==='refunded'?'refunded':'pending');
        $allCash=$f['paid_cents']>0&&($f['payments_by_method']['cash']??0)===$f['paid_cents'];$excluded=$byCard||!$paid||$terminal||$allCash||(int)$o['total_cents']===0;
        $this->pdo->prepare('UPDATE ticket_orders SET status=?,payment_status=?,reservation_expires_at=IF(? AND NOT ?,NULL,reservation_expires_at),paid_at=IF(? AND NOT ?,COALESCE(paid_at,NOW()),paid_at),reservation_revision=reservation_revision+1,delivery_status=IF(? AND NOT ?,"generated",delivery_status),holded_excluded=?,holded_exclusion_reason=?,holded_status=IF(? AND holded_status<>"synced","pending",holded_status),updated_at=NOW() WHERE id=?')->execute([$status,$paymentStatus,$paid?1:0,$terminal?1:0,$paid?1:0,$terminal?1:0,$paid?1:0,$terminal?1:0,$excluded?1:0,$excluded?($allCash?'cash_sale':'reservation_unpaid'):null,!$excluded?1:0,$id]);
        if($byCard && !$o['is_test'] && $o['environment']==='production'){
            if($newCardPayment!==null)HoldedReservationReceipts::enqueue($this->pdo,$id,$newCardPayment);
            HoldedReservationReceipts::refreshOrder($this->pdo,$id);
        }
        if(!empty($o['holded_document_id'])&&$f['refunded_cents']>0)$this->pdo->prepare('UPDATE ticket_orders SET holded_excluded=0,holded_status="requires_review",holded_last_error="Reserva con devolución registrada; revisar la rectificación fiscal antes de sincronizar." WHERE id=?')->execute([$id]);
        if($paid||$terminal)$this->finishReservationGroup($id,$terminal);
        if(!$terminal&&$paid){$this->generateTicketsOnce($id,'issued',true);$this->pdo->prepare('UPDATE tickets t JOIN ticket_order_items i ON i.id=t.order_item_id SET t.status="issued",t.updated_at=NOW() WHERE i.order_id=? AND t.status="blocked"')->execute([$id]);}
        elseif(!$terminal)$this->pdo->prepare('UPDATE tickets t JOIN ticket_order_items i ON i.id=t.order_item_id SET t.status="blocked",t.updated_at=NOW() WHERE i.order_id=? AND t.status="issued"')->execute([$id]);
    }

    public function adminReservationPayment(int $id,array $data,string $actor,bool $refund=false): array
    {
        $this->reservationRequireSchema();$key=$this->reservationKey($data);$amount=$this->cashDiscountCents($data['amount_euros']??'');if($amount<=0)throw new InvalidArgumentException('Indica un importe mayor que cero.');
        $method=(string)($data['method']??'');if(!in_array($method,['cash','card_present','bank_transfer','other'],true))throw new InvalidArgumentException('Selecciona efectivo, tarjeta presencial, transferencia u otro método manual.');
        if($refund&&($data['confirmed']??false)!==true)throw new InvalidArgumentException('Confirma que la devolución ya se ha realizado fuera de la aplicación.');
        $date=trim((string)($data['paid_at']??''));$when=$date!==''?$this->nullableDate($date):now_mysql();if(!$when||strtotime($when)>time()+300)throw new InvalidArgumentException('La fecha del pago no es válida o está en el futuro.');
        $reference=clean_string((string)($data['reference']??''),190);$notes=clean_string((string)($data['notes']??''),1000);$kind=$refund?'refund':'receipt';$hash=$this->reservationHash([$kind,$method,$amount,$date,$reference,$notes]);
        $purpose=$data['cash_purpose']??null;
        if($purpose==='')$purpose=null;
        if($purpose!==null){
            if($method!=='cash'||$refund||!in_array($purpose,['deposit','advance'],true)){
                throw new InvalidArgumentException('Elige señal o adelanto solo para un pago en efectivo.');
            }
            // Keep the original request hash for payments without a purpose, including retries.
            $hash=$this->reservationHash([$hash,$purpose]);
        }
        $this->reservationTransaction(function()use($id,$data,$actor,$key,$amount,$method,$when,$reference,$notes,$kind,$hash,$refund,$purpose){
            $o=$this->reservationLock($id);$q=$this->pdo->prepare('SELECT request_hash FROM ticket_reservation_payments WHERE order_id=? AND idempotency_key=?');$q->execute([$id,$key]);if($prior=$q->fetch()){if($prior['request_hash']!==$hash)throw new RuntimeException('Esta referencia ya se utilizó para otro pago.',409);return;}
            $this->reservationVersion($o,$data);$f=$this->reservationFinance($o,$this->reservationPayments($id));
            if($refund){if($amount>$f['paid_cents'])throw new InvalidArgumentException('La devolución supera el dinero recibido pendiente de devolver.');if($this->reservationHolds($id)>0)throw new RuntimeException('Hay un pago online en curso. Espera su confirmación antes de devolver.',409);}
            else {if(!$this->reservationActive($o))throw new RuntimeException('La reserva está cancelada o caducada. Revisa su estado antes de cobrar.',409);if($amount>$f['outstanding_cents']-$this->reservationHolds($id))throw new RuntimeException('El importe supera el saldo disponible; puede haber un pago online en curso.',409);}
            $this->pdo->prepare('INSERT INTO ticket_reservation_payments (order_id,kind,method,amount_cents,paid_at,reference,notes,actor,idempotency_key,request_hash,cash_purpose,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,NOW())')
                ->execute([$id,$kind,$method,$amount,$when,$reference?:null,$notes?:null,$actor,$key,$hash,$purpose]);
            $cardPayment=(!$refund && $method==='card_present')?(int)$this->pdo->lastInsertId():null;
            if($refund)$this->finishReservationGroup($id,true);
            $this->reservationCancelPendingLinks($id,'Saldo actualizado por una operación manual');
            $this->reservationSync($id,$cardPayment);
            $this->reservationAudit($actor,$refund?'reservation_refund_recorded':'reservation_payment_recorded',$id,['amount_cents'=>$amount,'method'=>$method,'cash_purpose'=>$purpose,'request_id'=>$key]);
        });return $this->adminReservationDetail($id);
    }

    public function adminReservationLink(int $id,array $data,string $actor): array
    {
        $this->reservationRequireSchema();$this->redsys->assertConfigured();$key=$this->reservationKey($data);$amount=$this->cashDiscountCents($data['amount_euros']??'');if($amount<=0)throw new InvalidArgumentException('Indica un importe mayor que cero.');
        $expires=trim((string)($data['expires_at']??''));$when=$expires===''?null:$this->cashReservationExpiry($expires);$hash=$this->reservationHash([$amount,$expires]);
        $this->reservationTransaction(function()use($id,$data,$actor,$key,$amount,$when,$hash){
            $o=$this->reservationLock($id);$q=$this->pdo->prepare('SELECT request_hash FROM ticket_reservation_links WHERE order_id=? AND idempotency_key=?');$q->execute([$id,$key]);if($prior=$q->fetch()){if($prior['request_hash']!==$hash)throw new RuntimeException('Esta referencia ya corresponde a otro enlace.',409);return;}
            $this->reservationVersion($o,$data);if(!$this->reservationActive($o))throw new RuntimeException('La reserva no admite nuevos enlaces de pago.',409);
            $f=$this->reservationFinance($o,$this->reservationPayments($id));
            $q=$this->pdo->prepare('SELECT
                COALESCE(SUM(CASE WHEN status="processing" AND cancellation_reason IS NULL THEN amount_cents ELSE 0 END),0) active_cents,
                COALESCE(SUM(CASE WHEN status="pending" AND (expires_at IS NULL OR expires_at>NOW()) THEN amount_cents ELSE 0 END),0) pending_cents
                FROM ticket_reservation_links WHERE order_id=?');
            $q->execute([$id]);
            $other=$q->fetch();
            if($other['pending_cents']>0&&$this->reservationWithdrawnCents($id)>0)throw new RuntimeException('Ya hay una solicitud en espera. Cancélala antes de preparar otra.',409);
            if($amount>$f['outstanding_cents']-$other['active_cents']-$other['pending_cents'])throw new RuntimeException('El importe supera el saldo libre de otros enlaces. Cancela primero los enlaces pendientes que quieras sustituir.',409);
            $expiry=$when;if(!empty($o['reservation_expires_at'])&&($expiry===null||$o['reservation_expires_at']<$expiry))$expiry=$o['reservation_expires_at'];
            $mode=null;
            if(($data['send_reminder']??true)===true&&!$o['is_test']){
                $mode=filter_var($o['email'],FILTER_VALIDATE_EMAIL)
                    ?(filter_var($data['send_email']??true,FILTER_VALIDATE_BOOLEAN)?'email':null)
                    :'whatsapp';
            }
            $this->pdo->prepare('INSERT INTO ticket_reservation_links
                (order_id,public_token,amount_cents,currency,expires_at,reservation_expiry_snapshot,idempotency_key,request_hash,created_by,created_at,updated_at,reminder_channel,reminder_due_utc)
                VALUES (?,?,?,?,?,?,?,?,?,NOW(),NOW(),?,IF(?="whatsapp",DATE_ADD(UTC_TIMESTAMP(),INTERVAL '.ReservationReminders::HOURS.' HOUR),NULL))')
                ->execute([$id,public_token(32),$amount,$o['currency'],$expiry,$o['reservation_expires_at'],$key,$hash,$actor,$mode,$mode]);
            $this->pdo->prepare('UPDATE ticket_orders SET reservation_revision=reservation_revision+1,updated_at=NOW() WHERE id=?')->execute([$id]);$this->reservationAudit($actor,'reservation_payment_link_created',$id,['amount_cents'=>$amount,'request_id'=>$key]);
        });
        $q=$this->pdo->prepare('SELECT id FROM ticket_reservation_links WHERE order_id=? AND idempotency_key=?');$q->execute([$id,$key]);
        $linkId=(int)$q->fetchColumn();
        $detail=$this->adminReservationDetail($id);
        $sendEmail=array_key_exists('send_email',$data)
            ? filter_var($data['send_email'],FILTER_VALIDATE_BOOLEAN)
            : (bool)filter_var($detail['order']['email']??'',FILTER_VALIDATE_EMAIL);
        if(!$sendEmail)return $detail+['reservation_email'=>['status'=>'skipped','recipient'=>'']];
        // El enlace ya está guardado aunque el correo no esté disponible.
        if(!filter_var($detail['order']['email']??'',FILTER_VALIDATE_EMAIL))return $detail+['reservation_email'=>['status'=>'skipped','recipient'=>'']];
        return $this->adminEmailReservationLink($id,$linkId,$actor);
    }

    public function adminEmailReservationLink(int $id,int $linkId,string $actor): array
    {
        $job=$this->reservationTransaction(function()use($id,$linkId,$actor){
            $o=$this->reservationLock($id);
            $q=$this->pdo->prepare('SELECT * FROM ticket_reservation_links WHERE id=? AND order_id=?');$q->execute([$linkId,$id]);$link=$q->fetch();
            if(!$link)throw new RuntimeException('Enlace no encontrado.',404);
            $key='reservation-link:'.$linkId;
            $q=$this->pdo->prepare('SELECT * FROM email_deliveries WHERE idempotency_key=?');$q->execute([$key]);$prior=$q->fetch();
            if($prior&&in_array($prior['status'],['sent','pending'],true))return ['status'=>$prior['status'],'recipient'=>$prior['recipient_email']];
            if(!$this->reservationActive($o)||$link['status']!=='pending'||$this->reservationLinkExpired($link))throw new RuntimeException('El enlace ya no está disponible para enviar.',409);
            if(!filter_var($o['email'],FILTER_VALIDATE_EMAIL))throw new InvalidArgumentException('Añade un correo válido en Editar reserva.');
            $finance=$this->reservationFinance($o,$this->reservationPayments($id));
            if($finance['outstanding_cents']<(int)$link['amount_cents'])throw new RuntimeException('El saldo ha cambiado. Genera un enlace actualizado.',409);
            $q=$this->pdo->prepare('SELECT e.title,e.starts_at,e.location,SUM(i.quantity) AS quantity FROM ticket_order_items i JOIN events e ON e.id=i.event_id WHERE i.order_id=? GROUP BY e.id,e.title,e.starts_at,e.location');$q->execute([$id]);$event=$q->fetch();
            $message=ReservationEmail::message($o,$finance,$event,$link);
            if($this->reservationWithdrawnCents($id)>0){
                $message['body']="Estamos comprobando el intento anterior. El nuevo enlace solo permitirá pagar cuando se confirme que no hubo cargo. Si ya pagaste, no repitas el pago.\n\n".$message['body'];
            }
            if($prior){$emailId=(int)$prior['id'];$this->pdo->prepare('UPDATE email_deliveries SET recipient_email=?,subject=?,body=?,status="pending",error_message=NULL,updated_at=NOW() WHERE id=?')->execute([$o['email'],$message['subject'],$message['body'],$emailId]);}
            else{$this->pdo->prepare('INSERT INTO email_deliveries(order_id,idempotency_key,recipient_email,subject,body,status,created_at,updated_at) VALUES(?,?,?,?,?,"pending",NOW(),NOW())')->execute([$id,$key,$o['email'],$message['subject'],$message['body']]);$emailId=(int)$this->pdo->lastInsertId();}
            $this->reservationAudit($actor,'reservation_email_requested',$id,['link_id'=>$linkId,'email_id'=>$emailId]);
            return ['id'=>$emailId,'message'=>$message,'recipient'=>$o['email']];
        });
        if(isset($job['id'])){
            try{$sent=$this->mailer->sendReservationMessage($job['recipient'],$job['message']);}catch(\Throwable $e){$sent=false;}
            $job['status']=$sent?'sent':'failed';
            $this->pdo->prepare('UPDATE email_deliveries SET status=?,error_message=?,sent_at=IF(?="sent",NOW(),NULL),updated_at=NOW() WHERE id=?')->execute([$job['status'],$sent?null:'mail_not_accepted',$job['status'],$job['id']]);
            if($sent)$this->pdo->prepare('UPDATE ticket_reservation_links SET reminder_due_utc=DATE_ADD(UTC_TIMESTAMP(),INTERVAL '.ReservationReminders::HOURS.' HOUR)
                WHERE id=? AND reminder_channel="email" AND reminder_due_utc IS NULL')->execute([$linkId]);
        }
        return $this->adminReservationDetail($id)+['reservation_email'=>['status'=>$job['status'],'recipient'=>$job['recipient']]];
    }

    public function adminConfirmReservationReminder(int $id,int $linkId,array $data,string $actor): array
    {
        $this->reservationTransaction(function()use($id,$linkId,$data,$actor){
            $o=$this->reservationLock($id);
            $this->reservationVersion($o,$data);
            $due=(new ReservationReminders($this->pdo))->manualDue([$id]);
            if(!in_array($linkId,$due[$id]??[],true))throw new RuntimeException('Este recordatorio ya no está pendiente. Actualiza la reserva.',409);
            $this->pdo->prepare('UPDATE ticket_reservation_links SET reminder_done_utc=UTC_TIMESTAMP() WHERE id=? AND order_id=?')->execute([$linkId,$id]);
            $this->reservationAudit($actor,'reservation_reminder_marked_sent',$id,['link_id'=>$linkId,'channel'=>'whatsapp']);
        });
        return $this->adminReservationDetail($id);
    }

    public function adminCancelReservationLink(int $id,int $linkId,array $data,string $actor,bool $canReconcile=false): array
    {
        $this->reservationTransaction(function()use($id,$linkId,$data,$actor,$canReconcile){
            $o=$this->reservationLock($id);$q=$this->pdo->prepare('SELECT * FROM ticket_reservation_links WHERE id=? AND order_id=? FOR UPDATE');$q->execute([$linkId,$id]);$link=$q->fetch();if(!$link)throw new RuntimeException('Enlace no encontrado.',404);if($link['status']==='cancelled')return;$this->reservationVersion($o,$data);
            if(($data['withdraw_only']??false)===true){
                if(!$canReconcile)throw new RuntimeException('Solo la cuenta propietaria puede desactivar un enlace en curso.',403);
                if($link['status']!=='processing'||!$link['attempt_id'])throw new RuntimeException('El intento ya no está en curso. Actualiza la ficha.',409);
                if($link['cancellation_reason']!==null)return;
                $this->pdo->prepare('UPDATE ticket_reservation_links SET cancellation_reason="Enlace desactivado a la espera de Redsys",updated_at=NOW() WHERE id=?')->execute([$linkId]);
                $this->pdo->prepare('UPDATE ticket_orders SET reservation_revision=reservation_revision+1,updated_at=NOW() WHERE id=?')->execute([$id]);
                $this->reservationAudit($actor,'reservation_link_withdrawn',$id,['link_id'=>$linkId,'attempt_id'=>$link['attempt_id'],'amount_cents'=>$link['amount_cents']]);
                return;
            }
            if($link['status']==='processing'){
                $reason=clean_string((string)($data['reason']??''),1000);
                if(!$canReconcile||($data['confirmed_no_charge']??false)!==true||!$reason)throw new RuntimeException('El pago está en curso. La cuenta propietaria debe comprobar en Redsys que no hubo cargo antes de cerrar el intento.',409);
                $this->pdo->prepare('UPDATE payment_attempts SET status="manual_review",updated_at=NOW() WHERE id=? AND status="created"')->execute([$link['attempt_id']]);
                $this->reservationAudit($actor,'reservation_payment_attempt_reconciled',$id,['link_id'=>$linkId,'reason'=>$reason,'external_no_charge_confirmed'=>true]);
            }elseif(!in_array($link['status'],['pending','failed'],true))throw new RuntimeException('Este enlace ya no se puede cancelar.',409);
            $this->pdo->prepare('UPDATE ticket_reservation_links SET status="cancelled",cancellation_reason="Cancelado por administración",updated_at=NOW() WHERE id=?')->execute([$linkId]);
            if($link['status']==='processing')$this->reservationRestoreExpiry($id,$link);$this->reservationSync($id);$this->reservationAudit($actor,'reservation_payment_link_cancelled',$id,['link_id'=>$linkId]);
        });return $this->adminReservationDetail($id);
    }

    private const EARLIER_CAPTURE = 'Cobro confirmado en un intento anterior';

    private function reservationLinkExpired(array $link): bool
    {
        return $link['expires_at']!==null && strtotime($link['expires_at'])<=time();
    }

    public function reservationPublicLink(string $token): array
    {
        $q=$this->pdo->prepare('SELECT l.*,o.status order_state,o.reservation_expires_at,o.redsys_order,
            (SELECT e.title FROM ticket_order_items i JOIN events e ON e.id=i.event_id WHERE i.order_id=o.id ORDER BY i.id LIMIT 1) event_title
            FROM ticket_reservation_links l JOIN ticket_orders o ON o.id=l.order_id WHERE l.public_token=?');
        $q->execute([$token]);
        $l=$q->fetch();
        if(!$l||str_starts_with($token,'group:'))throw new RuntimeException('Enlace no encontrado.',404);
        $status=$l['status'];
        if($l['cancellation_reason']===self::EARLIER_CAPTURE)$status='paid';
        elseif($status!=='paid'&&$l['cancellation_reason']!==null)$status='cancelled';
        elseif(in_array($status,['pending','processing'],true)){
            $order=['status'=>$l['order_state'],'reservation_expires_at'=>$l['reservation_expires_at']];
            if(!$this->reservationActive($order)||$this->reservationLinkExpired($l))$status='expired';
            elseif($status==='pending'&&$this->reservationWithdrawnCents((int)$l['order_id'])>0)$status='processing';
        }
        return ['reference'=>$l['redsys_order'],'event_title'=>$l['event_title'],'amount_cents'=>(int)$l['amount_cents'],
            'status'=>$status,'expires_at'=>$l['expires_at'],'can_resume'=>false,
            'retry'=>$status==='pending'&&!empty($l['attempt_id'])];
    }

    public function startReservationLink(string $token): array
    {
        $this->reservationRequireSchema();
        $this->redsys->assertConfigured();
        $q=$this->pdo->prepare('SELECT order_id FROM ticket_reservation_links WHERE public_token=?');
        $q->execute([$token]);
        $id=(int)$q->fetchColumn();
        if(!$id||str_starts_with($token,'group:'))throw new RuntimeException('Enlace no encontrado.',404);
        return $this->reservationTransaction(function()use($token,$id){
            $o=$this->reservationLock($id);
            $q=$this->pdo->prepare('SELECT * FROM ticket_reservation_links WHERE public_token=? AND order_id=? FOR UPDATE');
            $q->execute([$token,$id]);
            $l=$q->fetch();
            if(!$l||$l['cancellation_reason']!==null||!$this->reservationActive($o)||
                !in_array($l['status'],['pending','processing'],true)||$this->reservationLinkExpired($l))
                throw new RuntimeException('Este enlace ya no admite pagos.',409);
            return $this->reservationCheckout($o,$l,'/entradas/pago-reserva/?token='.rawurlencode($token));
        });
    }

    /** Caller holds the order and the child link in the same transaction. */
    private function reservationCheckout(array $o,array $l,string $returnPath): array
    {
        // Only the transaction that creates the attempt may issue its signed form.
        // Redsys treats a second redirect with the same order as SIS0051.
        if($l['status']!=='pending')throw new RuntimeException('Estamos comprobando el intento anterior. No repitas el pago.',409);
        $id=(int)$o['id'];
        $f=$this->reservationFinance($o,$this->reservationPayments($id));
        $amount=(int)$l['amount_cents'];
        if($amount>$f['outstanding_cents'])throw new RuntimeException('El saldo ha cambiado. Solicita un enlace actualizado.',409);
        if($this->reservationWithdrawnCents($id)>0)throw new RuntimeException('Estamos comprobando el pago anterior. No repitas el pago.',409);
        if($amount>$f['outstanding_cents']-$this->reservationHolds($id))throw new RuntimeException('Hay otro pago en curso. Espera su confirmación.',409);
        $number=$this->nextRedsysOrder();
        $this->pdo->prepare('INSERT INTO payment_attempts (order_id,redsys_order,environment,amount_cents,currency,signature_version,payment_method,status,reservation_link_id,created_at,updated_at) VALUES (?,?,?,?,?,?,"card","created",?,NOW(),NOW())')
            ->execute([$id,$number,env_value('REDSYS_ENV','test'),$amount,$o['currency'],env_value('REDSYS_SIGNATURE_VERSION','HMAC_SHA256_V1'),$l['id']]);
        $attempt=(int)$this->pdo->lastInsertId();
        $this->pdo->prepare('UPDATE ticket_reservation_links SET attempt_id=?,status="processing",updated_at=NOW() WHERE id=?')->execute([$attempt,$l['id']]);
        $this->pdo->prepare('UPDATE ticket_orders SET status="payment_processing",order_status="confirmed",reservation_expires_at=NULL,updated_at=NOW() WHERE id=?')->execute([$id]);
        $q=$this->pdo->prepare('SELECT e.* FROM events e JOIN ticket_order_items i ON i.event_id=e.id WHERE i.order_id=? LIMIT 1');
        $q->execute([$id]);
        return $this->redsysForm($number,$amount,$q->fetch(),$o['public_token'],'card',$returnPath);
    }

    private function reservationQueuePaymentEmail(array $order,int $attemptId,int $amount): void
    {
        if(!filter_var($order['email']??'',FILTER_VALIDATE_EMAIL))return;
        $q=$this->pdo->prepare('SELECT e.title,e.starts_at,e.location,SUM(i.quantity) AS quantity FROM ticket_order_items i JOIN events e ON e.id=i.event_id WHERE i.order_id=? GROUP BY e.id,e.title,e.starts_at,e.location');$q->execute([$order['id']]);$event=$q->fetch();
        $finance=$this->reservationFinance($order,$this->reservationPayments((int)$order['id']));
        $message=ReservationEmail::payment($order,$finance,$event,$amount);
        $this->pdo->prepare('INSERT INTO email_deliveries(order_id,idempotency_key,recipient_email,subject,body,status,error_message,created_at,updated_at) VALUES(?,?,?,?,?,"pending","reservation_receipt_ready",NOW(),NOW())')->execute([$order['id'],'reservation-payment:'.$attemptId,$order['email'],$message['subject'],$message['body']]);
    }

    /** Runs after commit. Only a definite transport failure is eligible for retry. */
    private function reservationSendPaymentEmail(int $attemptId): void
    {
        try {
            $q=$this->pdo->prepare('SELECT * FROM email_deliveries WHERE idempotency_key=?');$q->execute(['reservation-payment:'.$attemptId]);$job=$q->fetch();if(!$job)return;
            $claim=$this->pdo->prepare('UPDATE email_deliveries SET status="pending",error_message="reservation_receipt_sending",updated_at=NOW() WHERE id=? AND ((status="pending" AND error_message="reservation_receipt_ready") OR (status="failed" AND error_message="mail_not_accepted"))');$claim->execute([$job['id']]);if($claim->rowCount()!==1)return;
            try{$sent=$this->mailer->sendReservationMessage($job['recipient_email'],['subject'=>$job['subject'],'heading'=>'Hemos recibido tu pago','body'=>$job['body'],'url'=>'']);}catch(\Throwable $e){$sent=false;}
            $this->pdo->prepare('UPDATE email_deliveries SET status=?,error_message=?,sent_at=IF(?="sent",NOW(),NULL),updated_at=NOW() WHERE id=?')->execute([$sent?'sent':'failed',$sent?null:'mail_not_accepted',$sent?'sent':'failed',$job['id']]);
        } catch(\Throwable $e) {
            // A receipt failure must never undo an already confirmed payment.
            error_log('Reservation payment email requires review for attempt '.$attemptId);
        }
    }

    private function reservationRestoreExpiry(int $id,array $link): void
    {
        if($this->reservationHolds($id)===0 && !empty($link['reservation_expiry_snapshot'])) {
            $o=$this->reservationLock($id);$f=$this->reservationFinance($o,$this->reservationPayments($id));
            if($f['outstanding_cents']>0)$this->pdo->prepare('UPDATE ticket_orders SET reservation_expires_at=? WHERE id=?')->execute([$link['reservation_expiry_snapshot'],$id]);
        }
    }

    private function reservationDeclined(string $response, bool $group): bool
    {
        return in_array($response,[
            '0101','0102','0104','0106','0116','0118','0121','0123','0125','0126','0129','0130',
            '0162','0163','0171','0172','0173','0174','0180','0181','0182','0184','0187','0190',
            '0191','0193','0201','0202','0204','0206','0290','9064','9078','9093','9094','9253','9915'
        ],true) || ($group && in_array($response,['0107','0110','0112','0114','0115','0117'],true));
    }

    /** Runs only after the shared callback verified signature, merchant, amount and environment. */
    private function reservationRedsysNotification(array $attempt,array $o,array $params,string $hash,string $response,bool $accepted): array
    {
        $id=(int)$o['id'];$q=$this->pdo->prepare('SELECT * FROM ticket_reservation_links WHERE id=? AND order_id=? FOR UPDATE');$q->execute([$attempt['reservation_link_id'],$id]);$link=$q->fetch();if(!$link||(int)$link['amount_cents']!==(int)$attempt['amount_cents'])throw new RuntimeException('La referencia del pago parcial no coincide.');
        $current=(int)$link['attempt_id']===(int)$attempt['id'];
        if(!$current&&!in_array($attempt['status'],['denied','accepted'],true))throw new RuntimeException('Intento bancario no reconocido.');
        $withdrawn=$link['cancellation_reason']!==null;
        // Only a definitive decline/cancellation can release a replacement automatically.
        // Silence, authentication and technical errors never release the hold.
        $groupAttempt=str_starts_with($link['public_token'],'group:');
        $declined=$this->reservationDeclined($response,$groupAttempt);
        $gatewayRetry=strtoupper(trim((string)($params['DS_PERMITEREINTENTO']??'')));
        $retryOpen=!in_array($gatewayRetry,['','N','NO','0','FALSE'],true);
        if(!ctype_digit($response)||strlen($response)!==4||trim((string)($params['DS_RESPONSE']??''))===''||
            (!$accepted&&(!$declined||$retryOpen))){
            // An explicit retry at Redsys takes precedence over a later Monitor snapshot.
            if($groupAttempt && $retryOpen && $current && $attempt['status']==='created'){
                $this->pdo->prepare('UPDATE payment_attempts SET raw_response=?,updated_at=NOW() WHERE id=?')
                    ->execute([json_encode(['gateway_retry_open'=>true]),$attempt['id']]);
            }
            $this->pdo->commit();
            return ['ok'=>true,'accepted'=>false,'pending'=>true,'order'=>$attempt['redsys_order']];
        }
        // An accepted notification is terminal: a later denial cannot undo money received.
        if($attempt['status']==='accepted'||($attempt['status']==='denied'&&!$accepted)){$this->pdo->commit();if($attempt['status']==='accepted')$this->reservationSendPaymentEmail((int)$attempt['id']);return ['ok'=>true,'accepted'=>$attempt['status']==='accepted','duplicate'=>true,'order'=>$attempt['redsys_order']];}
        $this->pdo->prepare('UPDATE payment_attempts SET response_code=?,authorisation_code=?,status=?,notification_hash=?,notification_received_at=NOW(),raw_response=?,updated_at=NOW() WHERE id=?')->execute([$response,$params['DS_AUTHORISATIONCODE']??'',$accepted?'accepted':'denied',$hash,json_encode(array_intersect_key($params,array_flip(['DS_ORDER','DS_AMOUNT','DS_CURRENCY','DS_MERCHANTCODE','DS_TERMINAL','DS_TRANSACTIONTYPE','DS_RESPONSE','DS_AUTHORISATIONCODE'])),JSON_UNESCAPED_UNICODE),$attempt['id']]);
        if($accepted){
            if($withdrawn)$this->reservationCancelPendingLinks($id,'Cobro confirmado tras desactivar el enlace anterior');
            $f=$this->reservationFinance($o,$this->reservationPayments($id));$review=!$this->reservationActive($o)||(int)$attempt['amount_cents']>$f['outstanding_cents']||!$current||$link['status']!=='processing'||$attempt['status']==='manual_review';$this->pdo->prepare('INSERT INTO ticket_reservation_payments (order_id,kind,method,amount_cents,paid_at,reference,actor,idempotency_key,request_hash,payment_attempt_id,review_required,created_at) VALUES (?,"receipt","card_online",?,NOW(),?,"redsys",?,?,?,?,NOW())')->execute([$id,$attempt['amount_cents'],$params['DS_AUTHORISATIONCODE']??$attempt['redsys_order'],'redsys-'.$attempt['id'],$hash,$attempt['id'],$review?1:0]);
            $cardPayment=(int)$this->pdo->lastInsertId();
            if(!$current&&$link['status']==='processing'){
                // A contradictory late approval must stop further starts without
                // losing the newer checkout that may still be open in Redsys.
                $this->pdo->prepare('UPDATE ticket_reservation_links SET cancellation_reason=?,updated_at=NOW() WHERE id=?')->execute([self::EARLIER_CAPTURE,$link['id']]);
            }else{
                $this->pdo->prepare('UPDATE ticket_reservation_links SET status="paid",updated_at=NOW() WHERE id=?')->execute([$link['id']]);
                if($link['status']==='processing')$this->reservationRestoreExpiry($id,$link);
            }
            if($review&&!$this->reservationActive($o))$this->pdo->prepare('UPDATE ticket_orders SET status="expired" WHERE id=? AND status NOT IN ("cancelled","refunded")')->execute([$id]);
            $this->reservationSync($id,$cardPayment);
            $this->reservationAudit('redsys',$review?'reservation_online_payment_review':'reservation_online_payment_confirmed',$id,['attempt_id'=>$attempt['id'],'amount_cents'=>$attempt['amount_cents'],'review_required'=>$review]);if(!$review)$this->reservationQueuePaymentEmail($o,(int)$attempt['id'],(int)$attempt['amount_cents']);}
        elseif($current&&$link['status']==='processing'){
            $next=$withdrawn?($link['cancellation_reason']===self::EARLIER_CAPTURE?'paid':'failed'):($groupAttempt?'failed':'pending');
            $this->pdo->prepare('UPDATE ticket_reservation_links SET status=?,updated_at=NOW() WHERE id=?')->execute([$next,$link['id']]);
            $this->reservationRestoreExpiry($id,$link);
            $this->reservationSync($id);
            if($groupAttempt)$this->auditGroupDecline($attempt,$response,'notification');
        }
        $this->pdo->commit();$this->reservationRevenueCache=null;if($accepted)$this->reservationSendPaymentEmail((int)$attempt['id']);return ['ok'=>true,'accepted'=>$accepted,'order'=>$attempt['redsys_order']];
    }
    public function adminUpdateReservation(int $id,array $data,string $actor,bool $canEditPrice): array
    {
        $this->reservationRequireSchema();
        $contact=$this->reservationContact($data);
        $q=$this->pdo->prepare('SELECT event_id FROM ticket_order_items WHERE order_id=? ORDER BY id LIMIT 1');
        $q->execute([$id]);
        $eventId=(int)$q->fetchColumn();
        if(!$eventId)throw new RuntimeException('Reserva no encontrada.',404);
        $this->reservationTransaction(function()use($id,$data,$actor,$canEditPrice,$contact,$eventId){
            $this->pdo->prepare('SELECT id FROM events WHERE id=? FOR UPDATE')->execute([$eventId]);
            $o=$this->reservationLock($id);
            $this->reservationVersion($o,$data);
            if(in_array($o['status'],['cancelled','refunded'],true))throw new RuntimeException('La reserva está cancelada.',409);

            $q=$this->pdo->prepare('SELECT * FROM ticket_order_items WHERE order_id=? ORDER BY id FOR UPDATE');
            $q->execute([$id]);
            $items=$q->fetchAll();
            $activeItems=array_filter($items,fn($i)=>(int)$i['quantity']>0);
            if(!array_key_exists('items',$data)){
                if(count($activeItems)!==1)throw new RuntimeException('Conserva el desglose de todos los menús de esta reserva.',409);
                $data['ticket_type_id']??=reset($activeItems)['ticket_type_id'];
            }
            $requested=$this->reservationRequestedItems($data);
            $keyed=isset($requested[0]['line_key']);
            $before=[];
            foreach($activeItems as $i){
                $key=$keyed?'item-'.$i['id']:(int)$i['ticket_type_id'];
                $before[$key]=[(int)$i['quantity'],(int)$i['unit_price_cents']];
            }
            ksort($before);
            $qty=array_sum(array_column($requested,'quantity'));
            $oldQty=array_sum(array_column($items,'quantity'));
            $wasActive=$this->reservationActive($o);
            $extraPlaces=$qty-($wasActive?$oldQty:0);
            if($extraPlaces>0)$this->lockEventPlaces($eventId,[['quantity'=>$extraPlaces]]);
            $lines=$this->reservationMenuLines($eventId,$requested,$canEditPrice,$items,$wasActive,$o['inventory_mode']??'standard');
            $total=array_sum(array_column($lines,'total'));
            if($total>2000000000)throw new InvalidArgumentException('El importe de la reserva es demasiado alto.');
            $f=$this->reservationFinance($o,$this->reservationPayments($id));
            if($total<(int)$o['total_cents']&&$total<$f['paid_cents'])throw new RuntimeException('El nuevo total es inferior a lo cobrado. Registra primero la devolución ya realizada.',409);

            $occupancy=(string)($data['occupancy_status']??'confirmed');
            if(!in_array($occupancy,['confirmed','pending'],true))throw new InvalidArgumentException('Estado de ocupación no válido.');
            $orderStatus=$occupancy==='confirmed'?'confirmed':'pending_payment';
            $expiry=trim((string)($data['reservation_expires_at']??''));
            $expiry=$expiry!==''?$this->cashReservationExpiry($expiry):($occupancy==='pending'?$this->cashReservationExpiry(''):null);
            $after=[];
            foreach($lines as $l)$after[$l['key']]=[$l['quantity'],$l['price']];
            ksort($after);
            $people=$this->reservationPeople($data,$before,$after);
            $financialChange=$before!==$after;
            $replacedPeople=false;
            foreach($people as $key=>$rows){
                if(count(array_filter(array_column($rows,'position')))<min($before[$key][0]??0,$after[$key][0]))$replacedPeople=true;
            }
            $validityChange=$expiry!==$o['reservation_expires_at']||$orderStatus!==$o['order_status']||!$wasActive;
            if($financialChange||$validityChange||$replacedPeople){
                $held=$this->reservationHolds($id);
                if($held>0){
                    if($held!==$this->reservationWithdrawnCents($id))throw new RuntimeException('Hay un pago en curso. Desactiva el enlace al principio del formulario para modificar las plazas.',409);
                    if($validityChange)throw new RuntimeException('Espera al resultado de Redsys antes de cambiar la vigencia.',409);
                    if($total<$f['paid_cents']+$held)throw new RuntimeException('El total debe cubrir lo cobrado y el importe pendiente de confirmar en Redsys.',409);
                }
            }
            if($financialChange||$replacedPeople){
                $q=$this->pdo->prepare('SELECT t.id FROM tickets t JOIN ticket_order_items i ON i.id=t.order_item_id WHERE i.order_id=? AND t.entry_count>0 LIMIT 1 FOR UPDATE');
                $q->execute([$id]);
                if($q->fetchColumn())throw new RuntimeException('Ya se ha utilizado una entrada. Conserva las plazas y el importe de esta reserva.',409);
                if($financialChange&&!empty($o['holded_document_id']))throw new RuntimeException('La reserva ya tiene un documento fiscal. Debe gestionarse su rectificación antes de cambiar el importe.',409);
            }

            $attendees=[];
            if($people||$financialChange){
                foreach($this->reservationAttendees($id) as $a)$attendees[$keyed?'item-'.$a['order_item_id']:$a['ticket_type_id']][(int)$a['ticket_sequence']]=$a;
            }
            // Preserve the tickets of retained guests. Removed menus keep their order item for history.
            foreach($activeItems as $item){
                $key=$keyed?'item-'.$item['id']:(int)$item['ticket_type_id'];
                $newQty=$after[$key][0]??0;
                $oldItemQty=(int)$item['quantity'];
                $rows=$people[$key]??[];
                $named=$attendees[$key]??[];
                if(!isset($people[$key])&&$newQty<$oldItemQty){
                    for($position=1;$position<=$newQty;$position++){
                        $rows[]=['position'=>$position,'name'=>$named[$position]['attendee_name']??''];
                    }
                }
                $seatsRemoved=count(array_filter(array_column($rows,'position')))<$oldItemQty;
                if(isset($people[$key])||$newQty<$oldItemQty)$this->reservationUpdatePeople($id,(int)$item['id'],$rows,$named,$seatsRemoved);
                if(!$newQty&&$oldItemQty){
                    $this->pdo->prepare('UPDATE ticket_order_items SET quantity=0,total_cents=0,reference_total_cents=0 WHERE id=?')->execute([$item['id']]);
                }
            }
            foreach($lines as $l){
                $type=$l['type'];
                $typeId=(int)$type['id'];
                $key=$l['key'];
                if($l['old']){
                    if(($before[$key]??null)===$after[$key])continue;
                    $this->pdo->prepare('UPDATE ticket_order_items SET ticket_type_name=?,quantity=?,unit_price_cents=?,unit_base_cents=?,unit_tax_cents=?,tax_rate=?,unit_fee_cents=?,reference_unit_price_cents=?,reference_total_cents=?,total_cents=? WHERE id=?')
                        ->execute([$l['old']['ticket_type_name'],$l['quantity'],$l['price'],$l['base'],$l['tax'],$l['rate'],$l['fee'],$l['reference'],$l['reference']===null?null:$l['reference']*$l['quantity'],$l['total'],$l['old']['id']]);
                }else{
                    $itemId=$this->insertOrderItem($id,$eventId,$typeId,$l['name'],$l['quantity'],$l['price'],$l['base'],$l['tax'],$l['rate'],$l['fee'],$l['reference'],$l['total'],null);
                    if(isset($people[$key]))$this->reservationUpdatePeople($id,$itemId,$people[$key],[],false);
                }
            }

            $notes=clean_string((string)($data['notes']??''),1000);
            $time=array_key_exists('reservation_time',$data)
                ?$this->reservationTime($data['reservation_time'])
                :($o['reservation_time']===null?null:substr($o['reservation_time'],0,5));
            if($financialChange||$validityChange||$replacedPeople){
                $this->pdo->prepare('UPDATE ticket_orders SET first_name=?,last_name=?,name=?,email=?,phone=?,subtotal_cents=?,total_cents=?,cash_payment_notes=?,reservation_time=?,status="pending",order_status=?,reservation_expires_at=?,updated_at=NOW() WHERE id=?')
                    ->execute([...$contact,$total,$total,$notes?:null,$time,$orderStatus,$expiry,$id]);
                if($financialChange||$validityChange)$this->reservationCancelPendingLinks($id,'La reserva ha sido modificada');
                $this->reservationSync($id);
            }else{
                $this->pdo->prepare('UPDATE ticket_orders SET first_name=?,last_name=?,name=?,email=?,phone=?,cash_payment_notes=?,reservation_time=?,reservation_revision=reservation_revision+1,updated_at=NOW() WHERE id=?')
                    ->execute([...$contact,$notes?:null,$time,$id]);
            }
            if($financialChange||$validityChange||!$wasActive||$contact[2]!==$o['name']||$contact[3]!==($o['email']??'')||$contact[4]!==$o['phone']){
                $this->finishReservationGroup($id,true);
            }
            $this->reservationAudit($actor,'reservation_updated',$id,['previous_quantity'=>$oldQty,'quantity'=>$qty,'items'=>$requested,'previous_total_cents'=>$o['total_cents'],'total_cents'=>$total,'occupancy_status'=>$occupancy,'reservation_time'=>$time]);
        });
        return $this->adminReservationDetail($id);
    }

    public function adminCancelReservation(int $id,array $data,string $actor): array
    {
        $reason=clean_string((string)($data['reason']??''),1000);if(!$reason)throw new InvalidArgumentException('Indica el motivo de cancelación.');
        $this->reservationTransaction(function()use($id,$data,$actor,$reason){$o=$this->reservationLock($id);if($o['status']==='cancelled')return;$this->reservationVersion($o,$data);if($this->reservationHolds($id)>0)throw new RuntimeException('Hay un pago online en curso. Espera su confirmación antes de liberar las plazas.',409);
            $this->finishReservationGroup($id,true);
            $this->pdo->prepare('UPDATE ticket_orders SET status="cancelled",order_status="cancelled",reservation_revision=reservation_revision+1,updated_at=NOW() WHERE id=?')->execute([$id]);
            if(($o['holded_exclusion_reason']??'')==='reservation_card_receipts')HoldedReservationReceipts::refreshOrder($this->pdo,$id);
            $this->pdo->prepare('UPDATE tickets t JOIN ticket_order_items i ON i.id=t.order_item_id SET t.status="cancelled",t.updated_at=NOW() WHERE i.order_id=?')->execute([$id]);$this->reservationCancelPendingLinks($id,'Reserva cancelada');$this->reservationAudit($actor,'reservation_cancelled',$id,['reason'=>$reason,'payments_preserved'=>true]);
        });return $this->adminReservationDetail($id);
    }

    private ?array $reservationRevenueCache = null;
    private function reservationRevenue(int $eventId): int
    {
        if(!$this->reservationSchemaAvailable())return 0;
        if($this->reservationRevenueCache===null){$q=$this->pdo->query('SELECT i.event_id,SUM(CASE WHEN p.kind="refund" THEN -CAST(p.amount_cents AS SIGNED) ELSE p.amount_cents END) amount FROM ticket_reservation_payments p JOIN ticket_orders o ON o.id=p.order_id JOIN (SELECT DISTINCT order_id,event_id FROM ticket_order_items) i ON i.order_id=o.id WHERE o.is_test=0 GROUP BY i.event_id');$this->reservationRevenueCache=array_column($q->fetchAll(),'amount','event_id');}
        return (int)($this->reservationRevenueCache[$eventId]??0);
    }

    private function reservationEventOrders(int $eventId): array
    {
        if(!$this->reservationSchemaAvailable())return [];
        $q=$this->pdo->prepare('SELECT o.*,(SELECT SUM(i.quantity) FROM ticket_order_items i WHERE i.order_id=o.id) ticket_quantity FROM ticket_orders o WHERE o.sales_channel="reservation" AND o.is_test=0 AND EXISTS (SELECT 1 FROM ticket_order_items i WHERE i.order_id=o.id AND i.event_id=?) ORDER BY o.created_at,o.id');$q->execute([$eventId]);return $this->reservationEnrichOrders($q->fetchAll());
    }

    private function reservationPaymentReport(int $eventId,array $legacy,array $totals): array
    {
        $labels=['cash'=>'Efectivo','card_present'=>'Tarjeta presencial','card_online'=>'Tarjeta online','bank_transfer'=>'Transferencia','other'=>'Otros'];
        foreach($this->reservationEventOrders($eventId) as $o){if((int)$o['received_cents']===0)continue;$parts=[];foreach($o['payments_by_method'] as $method=>$amount){if(!$amount)continue;$parts[]=($labels[$method]??$method).' '.number_format($amount/100,2,',','.').' €';$key=match($method){'cash'=>'cash_cents','card_present','card_online'=>'card_cents','bank_transfer'=>'bank_transfer_cents',default=>'other_cents'};$totals[$key]=($totals[$key]??0)+(int)$amount;if(in_array($method,['card_present','card_online'],true))$totals[$method.'_cents']=($totals[$method.'_cents']??0)+(int)$amount;}
            $legacy[]=['order_id'=>$o['id'],'customer_name'=>$o['name'],'order_reference'=>$o['redsys_order'],'ticket_quantity'=>$o['ticket_quantity'],'total_cents'=>$o['paid_cents'],'reservation_total_cents'=>$o['total_cents'],'outstanding_cents'=>$o['outstanding_cents'],'payment_method'=>count($parts)>1?'mixed':(array_key_first($o['payments_by_method'])??'other'),'notes'=>implode(' · ',$parts).' · Pendiente '.number_format($o['outstanding_cents']/100,2,',','.').' €'.($o['status']==='cancelled'?' · Reserva cancelada':'')];$totals['total_cents']+=(int)$o['paid_cents'];
        }return ['orders'=>$legacy,'totals'=>$totals];
    }

}
