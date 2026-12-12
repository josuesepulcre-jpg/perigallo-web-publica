<?php
declare(strict_types=1);

namespace Perigallo\Ticketing;

use PDO;
use RuntimeException;
use Throwable;

/**
 * One outbox entry per confirmed card movement. Only the worker accesses Holded.
 * A reservation with card receipts is excluded from whole-order invoicing.
 */
final class HoldedReservationReceipts
{
    public function __construct(private PDO $pdo, private HoldedClient $client) {}

    public static function hasCardReceipt(array $payments): bool
    {
        foreach ($payments as $p) {
            if ($p['kind'] === 'receipt' && in_array($p['method'], ['card_present','card_online'], true)) return true;
        }
        return false;
    }

    /** Caller holds the order lock. No network or billing credentials in the payment transaction. */
    public static function enqueue(PDO $db, int $orderId, int $paymentId): void
    {
        if (!$db->inTransaction()) throw new RuntimeException('Falta la transacción de reserva.');
        $q = $db->prepare('INSERT INTO holded_reservation_receipts
            (payment_id,status,next_attempt_at,created_at,updated_at)
            SELECT p.id,IF(p.review_required=1,"requires_review","pending"),NOW(),NOW(),NOW()
            FROM ticket_reservation_payments p JOIN ticket_orders o ON o.id=p.order_id
            WHERE p.id=? AND p.order_id=? AND p.kind="receipt" AND p.method IN ("card_online","card_present")
              AND p.amount_cents>0 AND o.sales_channel="reservation" AND o.is_test=0 AND o.environment="production"
            ON DUPLICATE KEY UPDATE payment_id=VALUES(payment_id)');
        $q->execute([$paymentId,$orderId]);
    }

    public static function states(PDO $db, int $orderId): array
    {
        $q = $db->prepare('SELECT p.id,COALESCE(r.status,"unlinked") FROM ticket_reservation_payments p
            JOIN ticket_orders o ON o.id=p.order_id
            LEFT JOIN holded_reservation_receipts r ON r.payment_id=p.id
            WHERE p.order_id=? AND p.kind="receipt" AND p.method IN ("card_online","card_present")
              AND o.is_test=0 AND o.environment="production" AND o.holded_document_id IS NULL');
        $q->execute([$orderId]);
        return $q->fetchAll(PDO::FETCH_KEY_PAIR);
    }

    /** Recalculate under the same order lock on booking changes and on worker completion. */
    public static function refreshOrder(PDO $db, int $orderId): void
    {
        $q = $db->prepare('SELECT p.kind,p.method,r.status,r.error_code FROM ticket_reservation_payments p
            LEFT JOIN holded_reservation_receipts r ON r.payment_id=p.id WHERE p.order_id=?');
        $q->execute([$orderId]);
        $status = 'synced';
        $message = null;
        foreach ($q->fetchAll() as $row) {
            if ($row['kind']==='receipt' && $row['method']==='cash') continue;
            if ($row['kind']==='refund' || !$row['status'] || $row['status']==='requires_review') {
                $status='requires_review';
                $message=match ($row['error_code']) {
                    'invoice_required' => 'El cliente ha solicitado factura. Revisar la reserva en Holded.',
                    'holded_tax_mapping' => 'Revisar el desglose de impuestos y gastos de la reserva.',
                    'not_a_draft' => 'Holded devolvió un ticket que no está en borrador. Revisar antes de continuar.',
                    default => 'Revisar los movimientos de esta reserva en Holded.',
                };
                break;
            }
            if ($row['status']!=='synced') $status='pending';
        }
        $q = $db->prepare('UPDATE ticket_orders SET holded_excluded=1,
            holded_exclusion_reason="reservation_card_receipts",holded_document_type="salesreceipt",
            holded_status=IF(status IN ("cancelled","expired","refunded"),"requires_review",?),
            holded_last_error=IF(status IN ("cancelled","expired","refunded"),"Comprobar el cierre de la reserva en Holded.",?),
            holded_next_attempt_at=NULL,
            holded_synced_at=IF(?="synced",COALESCE(holded_synced_at,NOW()),NULL)
            WHERE id=? AND sales_channel="reservation" AND holded_document_id IS NULL AND holded_sync_attempts=0');
        $q->execute([$status,$message,$status,$orderId]);
    }

    public function due(int $limit): array
    {
        $result = ['synced'=>0,'pending'=>0,'verifying'=>0,'requires_review'=>0];
        if (!$this->client->enabled() || $this->client->dryRun()) return $result;
        $rows = $this->pdo->query('SELECT payment_id FROM holded_reservation_receipts
            WHERE (status IN ("pending","verifying") AND next_attempt_at<=NOW())
               OR (status="processing" AND updated_at<DATE_SUB(NOW(),INTERVAL 30 MINUTE))
            ORDER BY next_attempt_at,payment_id LIMIT '.max(1,min(100,$limit)))->fetchAll(PDO::FETCH_COLUMN);
        foreach ($rows as $id) {
            $status=$this->sync((int)$id);
            if (isset($result[$status])) $result[$status]++;
        }
        return $result;
    }

    /** Claim once. A crash or an ambiguous write permits only subsequent reads. */
    public function sync(int $paymentId): string
    {
        if (!$this->client->enabled() || $this->client->dryRun()) return 'pending';
        $db=$this->pdo;
        $db->beginTransaction();
        try {
            $q=$db->prepare('SELECT *, (next_attempt_at<=NOW()) due,
                (updated_at<DATE_SUB(NOW(),INTERVAL 30 MINUTE)) stale
                FROM holded_reservation_receipts WHERE payment_id=? FOR UPDATE');
            $q->execute([$paymentId]);
            $job=$q->fetch();
            if (!$job || !($job['status']==='processing' ? $job['stale'] :
                (in_array($job['status'],['pending','verifying'],true) && $job['due']))) {
                $db->rollBack();
                return $job['status']??'not_required';
            }
            $db->prepare('UPDATE holded_reservation_receipts SET status="processing",attempts=attempts+1,
                updated_at=NOW() WHERE payment_id=?')->execute([$paymentId]);
            $db->commit();
        } catch (Throwable $e) {
            if ($db->inTransaction()) $db->rollBack();
            throw $e;
        }

        $payment=$this->payment($paymentId);
        $reference='Reserva Perigallo '.$payment['redsys_order'].' / Pago '.$paymentId;
        $date=substr($payment['paid_at'],0,10);
        $mayWrite=$job['status']==='pending' && empty($job['document_id']);
        $posting=false;
        $documentId=$job['document_id'];
        $attempt=(int)$job['attempts']+1;
        $status='requires_review';
        $retryAfter=0;
        $error=null;
        try {
            $payload=$this->payload($payment,$reference,$date);
            $found=$this->lookup($date,$reference,$payment['redsys_order']);
            if (!$found && $mayWrite) {
                // Commit the guard before the POST. Never replay a possibly accepted write.
                $mayWrite=false;
                $posting=true;
                $response=$this->client->createSalesReceipt($payload);
                $posting=false;
                $documentId=$response['id']??$response['data']['id']??null;
                if ($documentId) {
                    $db->prepare('UPDATE holded_reservation_receipts SET document_id=?
                        WHERE payment_id=? AND status="processing"')->execute([$documentId,$paymentId]);
                }
                $found=$this->lookup($date,$reference,$payment['redsys_order']);
            }
            if (!$found) {
                $status='verifying';
                $error='awaiting_receipt';
            } elseif (empty($found['id']) || ($documentId && $found['id']!==$documentId)
                || strtoupper((string)($found['currency']??''))!=='EUR'
                || substr((string)$found['date'],0,10)!==$date
                || self::remoteCents($found['total']??'')!==(int)$payment['amount_cents']) {
                $error='receipt_mismatch';
            } else {
                $documentId=$found['id'];
                if (($found['draft']??null)===true) $status='synced';
                else $error='not_a_draft';
            }
        } catch (HoldedException $e) {
            $error=$e->safeCode;
            $retryAfter=(int)$e->retryAfterSeconds;
            if ($e->httpStatus===429) $status=($mayWrite || $posting)?'pending':'verifying';
            elseif ($e->retryable) $status=$mayWrite?'pending':'verifying';
        } catch (Throwable $e) {
            $error='receipt_internal_error';
        }
        if ($attempt>=5 && $status!=='synced') $status='requires_review';
        $delay=max($retryAfter,[60,300,900,3600,21600][min($attempt-1,4)]);
        $db->beginTransaction();
        try {
            $q=$db->prepare('SELECT id FROM ticket_orders WHERE id=? FOR UPDATE');
            $q->execute([$payment['order_id']]);
            $q->fetchColumn();
            $q=$db->prepare('UPDATE holded_reservation_receipts SET status=?,document_id=?,error_code=?,
                next_attempt_at=IF(? IN ("pending","verifying"),DATE_ADD(NOW(),INTERVAL ? SECOND),NULL),
                updated_at=NOW() WHERE payment_id=? AND status="processing" AND attempts=?');
            $q->execute([$status,$documentId,$error,$status,$delay,$paymentId,$attempt]);
            if ($q->rowCount()) self::refreshOrder($db,(int)$payment['order_id']);
            $db->commit();
        } catch (Throwable $e) {
            if ($db->inTransaction()) $db->rollBack();
            throw $e;
        }
        return $status;
    }

    private function payment(int $paymentId): array
    {
        $q=$this->pdo->prepare('SELECT p.id,p.order_id,p.kind,p.method,p.paid_at,p.amount_cents,p.review_required,
            o.redsys_order,o.sales_channel,o.is_test,o.environment,o.status,o.currency,o.billing_requested,
            o.holded_exclusion_reason,o.holded_excluded,o.holded_document_id,o.holded_sync_attempts,
            a.status attempt_status,a.amount_cents attempt_cents,a.environment attempt_environment,
            (SELECT COUNT(*) FROM ticket_reservation_payments f WHERE f.order_id=o.id AND f.kind="refund") refunds
            FROM ticket_reservation_payments p JOIN ticket_orders o ON o.id=p.order_id
            LEFT JOIN payment_attempts a ON a.id=p.payment_attempt_id AND a.order_id=o.id WHERE p.id=?');
        $q->execute([$paymentId]);
        return $q->fetch() ?: throw new RuntimeException('Movimiento no disponible.');
    }

    private function payload(array $p,string $reference,string $date): array
    {
        $policy=new HoldedFiscalPolicy();
        if ($p['sales_channel']!=='reservation' || $p['is_test'] || $p['environment']!=='production'
            || $p['currency']!=='978' || $p['kind']!=='receipt' || $p['review_required'] || (int)$p['amount_cents']<=0
            || !$p['holded_excluded'] || $p['holded_exclusion_reason']!=='reservation_card_receipts'
            || $p['holded_document_id'] || $p['holded_sync_attempts'] || $p['refunds']
            || in_array($p['status'],['cancelled','refunded','expired'],true)
            || !in_array($p['method'],['card_present','card_online'],true)
            || ($p['method']==='card_online' && ($p['attempt_status']!=='accepted'
                || !in_array($p['attempt_environment'],['production','real'],true)
                || (int)$p['attempt_cents']!==(int)$p['amount_cents']))) {
            throw new HoldedException('Comprobar el cobro.',safeCode:'ineligible_receipt');
        }
        if ($this->client->configIssues() || $policy->configurationIssues('salesreceipt')) {
            throw new HoldedException('Revisar configuración.',safeCode:'holded_configuration');
        }
        if ($policy->documentType([
            'payment_method'=>$p['method'],
            'billing_requested'=>$p['billing_requested'],
            'total_cents'=>$p['amount_cents'],
        ])!=='salesreceipt') {
            throw new HoldedException('Revisar factura.',safeCode:'invoice_required');
        }
        $q=$this->pdo->prepare('SELECT DISTINCT i.tax_rate,i.unit_fee_cents,e.title FROM ticket_order_items i
            JOIN events e ON e.id=i.event_id WHERE i.order_id=? AND i.quantity>0');
        $q->execute([$p['order_id']]);
        $lines=$q->fetchAll();
        if (count($lines)!==1 || $lines[0]['unit_fee_cents'] || $lines[0]['tax_rate']===null
            || abs((float)$lines[0]['tax_rate']-(float)env_value('HOLDED_DEFAULT_TAX_RATE'))>0.001) {
            throw new HoldedException('Revisar desglose.',safeCode:'holded_tax_mapping');
        }
        $rate=(float)$lines[0]['tax_rate'];
        $method=$p['method']==='card_present'?'Tarjeta presencial':'Tarjeta online';
        $base=round((int)$p['amount_cents']/(100+$rate),6);
        return [
            'date'=>$date,'description'=>$reference,'notes'=>$reference.' · '.$method,
            'payment_method_id'=>(string)env_value('HOLDED_PAYMENT_METHOD_ID'),
            'number_line_id'=>(string)env_value('HOLDED_SALES_RECEIPT_SERIES_ID'),
            'items'=>[[
                'name'=>clean_string('Pago de reserva · '.$lines[0]['title'].' · '.$method,255),
                'type'=>'service','units'=>1,'price'=>$base,
                'account'=>(string)env_value('HOLDED_SALES_ACCOUNT_ID'),
                'taxes'=>[(string)env_value('HOLDED_DEFAULT_TAX_ID')],
            ]],
        ];
    }

    /** Read every page. A duplicate or incomplete search must never lead to a POST. */
    private function lookup(string $date,string $reference,string $order): ?array
    {
        $filters=['start_date'=>$date,'end_date'=>$date,'limit'=>200];
        $found=null;
        $seen=[];
        do {
            $page=$this->client->salesReceipts($filters);
            if (!is_array($page['items']??null) || !isset($page['has_more'])) {
                throw new HoldedException('Lectura incompleta.',safeCode:'incomplete_search');
            }
            foreach ($page['items'] as $row) {
                $description=trim((string)($row['description']??''));
                if ($description==='Pedido Perigallo '.$order || ($description===$reference && $found)) {
                    throw new HoldedException('Posible duplicado.',safeCode:'duplicate_document');
                }
                if ($description===$reference) $found=$row;
            }
            if (!$page['has_more']) break;
            $cursor=$page['cursor']??'';
            if (!$cursor || isset($seen[$cursor]) || count($seen)>=20) {
                throw new HoldedException('Paginación incompleta.',safeCode:'incomplete_search');
            }
            $seen[$cursor]=true;
            $filters['cursor']=$cursor;
        } while (true);
        return $found;
    }

    private static function remoteCents(mixed $value): int
    {
        $text=trim((string)$value);
        if (str_contains($text,',')) $text=str_replace(['.',','],['','.'],$text);
        return preg_match('/^\d+(?:\.\d{1,2})?$/D',$text) ? (int)round((float)$text*100) : -1;
    }
}
