<?php
declare(strict_types=1);
namespace Perigallo\Ticketing;

use PDO;
use Throwable;

/** One follow-up for a specific request, never a new payment or a new URL. */
final class ReservationReminders
{
    public const HOURS = 72;

    public function __construct(private PDO $pdo) {}

    /** Shared by the sales list, the manual action and the delivery worker. */
    private const ELIGIBLE = '
        FROM ticket_reservation_links l
        JOIN ticket_orders o ON o.id=l.order_id
        WHERE l.status="pending" AND l.cancellation_reason IS NULL
          AND l.reminder_done_utc IS NULL AND l.reminder_due_utc<=UTC_TIMESTAMP()
          AND (l.expires_at IS NULL OR l.expires_at>NOW())
          AND o.sales_channel="reservation" AND o.is_test=0 AND o.environment="production"
          AND o.status="pending" AND o.payment_status<>"paid"
          AND (o.reservation_expires_at IS NULL OR o.reservation_expires_at>NOW())
          AND NOT EXISTS (SELECT 1 FROM ticket_reservation_links other
                           WHERE other.order_id=o.id AND other.status="processing")
          AND NOT EXISTS (SELECT 1 FROM ticket_reservation_payments r
                           WHERE r.order_id=o.id AND r.review_required=1)
          AND l.amount_cents>0 AND l.amount_cents<=o.total_cents-COALESCE(
              (SELECT SUM(IF(p.kind="refund",-p.amount_cents,p.amount_cents))
                 FROM ticket_reservation_payments p WHERE p.order_id=o.id),0)
          AND (SELECT MIN(e.starts_at) FROM ticket_order_items i JOIN events e ON e.id=i.event_id
                WHERE i.order_id=o.id AND i.quantity>0 AND e.is_test=0 AND e.status IN ("scheduled","published","sold_out"))>NOW()';

    public function manualDue(array $orderIds): array
    {
        if(!$orderIds)return [];
        $slots=implode(',',array_fill(0,count($orderIds),'?'));
        $q=$this->pdo->prepare('SELECT l.id,l.order_id '.self::ELIGIBLE.'
            AND l.reminder_channel="whatsapp" AND o.phone<>"" AND o.id IN ('.$slots.')');
        $q->execute($orderIds);
        $due=[];
        foreach($q as $row)$due[(int)$row['order_id']][]=(int)$row['id'];
        return $due;
    }

    private const EMAIL = self::ELIGIBLE.'
        AND l.reminder_channel="email" AND o.email<>""
        AND EXISTS (SELECT 1 FROM email_deliveries initial_mail
                     WHERE initial_mail.order_id=o.id AND initial_mail.status="sent"
                       AND initial_mail.sent_at IS NOT NULL AND BINARY initial_mail.recipient_email=BINARY o.email
                       AND initial_mail.idempotency_key=CONCAT("reservation-link:",l.id))';

    /** A durable claim precedes I/O. Never repeat a delivery with uncertain outcome. */
    private function claim(int $orderId,int $linkId): ?array
    {
        $this->pdo->beginTransaction();
        try{
            $lock=$this->pdo->prepare('SELECT id FROM ticket_orders WHERE id=? FOR UPDATE');
            $lock->execute([$orderId]);
            $lock->fetchColumn();
            $q=$this->pdo->prepare('SELECT o.email,o.first_name,o.redsys_order,l.amount_cents,l.public_token,l.expires_at,
                (SELECT e.title FROM ticket_order_items i JOIN events e ON i.event_id=e.id
                    WHERE i.order_id=o.id AND i.quantity>0 ORDER BY i.id LIMIT 1) event_title '
                .self::EMAIL.' AND o.id=? AND l.id=? FOR UPDATE');
            $q->execute([$orderId,$linkId]);
            $link=$q->fetch();
            if(!$link||!filter_var($link['email'],FILTER_VALIDATE_EMAIL)){
                $this->pdo->rollBack();
                return null;
            }
            $key='reservation-reminder:'.$linkId;
            $prior=$this->pdo->prepare('SELECT id FROM email_deliveries WHERE idempotency_key=?');
            $prior->execute([$key]);
            if($prior->fetchColumn()){
                $this->pdo->rollBack();
                return null;
            }
            $message=ReservationEmail::reminder($link);
            $this->pdo->prepare('INSERT INTO email_deliveries(order_id,idempotency_key,recipient_email,subject,body,status,created_at,updated_at)
                VALUES(?,?,?,?,?,"pending",NOW(),NOW())')->execute([$orderId,$key,$link['email'],$message['subject'],$message['body']]);
            $job=['id'=>(int)$this->pdo->lastInsertId(),'to'=>$link['email'],'message'=>$message];
            $this->pdo->commit();
            return $job;
        }catch(Throwable $e){
            if($this->pdo->inTransaction())$this->pdo->rollBack();
            throw $e;
        }
    }

    public function processDue(Mailer $mailer,int $limit): array
    {
        $limit=max(1,min(20,$limit));
        $rows=$this->pdo->query('SELECT l.order_id,l.id '.self::EMAIL.'
            AND NOT EXISTS (SELECT 1 FROM email_deliveries sent WHERE sent.idempotency_key=CONCAT("reservation-reminder:",l.id))
            ORDER BY l.reminder_due_utc,l.id LIMIT '.$limit)->fetchAll();
        $result=['sent'=>0,'failed'=>0];
        foreach($rows as $row){
            $job=$this->claim((int)$row['order_id'],(int)$row['id']);
            if(!$job)continue;
            // Do not keep a bank notification waiting while handing mail to the server.
            try{$sent=$mailer->sendReservationMessage($job['to'],$job['message']);}
            catch(Throwable){$sent=false;}
            $status=$sent?'sent':'failed';
            $this->pdo->prepare('UPDATE email_deliveries SET status=?,error_message=?,sent_at=IF(?="sent",NOW(),NULL),updated_at=NOW() WHERE id=?')
                ->execute([$status,$sent?null:'reminder_requires_review',$status,$job['id']]);
            if($sent)$this->pdo->prepare('UPDATE ticket_reservation_links SET reminder_done_utc=UTC_TIMESTAMP() WHERE id=?')->execute([$row['id']]);
            $result[$status]++;
        }
        return $result;
    }
}
