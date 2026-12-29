<?php
declare(strict_types=1);

namespace Perigallo\Ticketing;

use InvalidArgumentException;
use RuntimeException;

/** Delivery of current payment requests, independent of ticket delivery and the ledger. */
trait AdminSales
{
    private function withPaymentLinkDelivery(array $orders): array
    {
        $targets = $reservations = [];
        foreach ($orders as $o) {
            if (!$this->reservationActive($o) || !empty($o['is_test'])) continue;
            $id = (int)$o['id'];
            if (!empty($o['is_reservation']) && $o['outstanding_cents'] > 0) {
                $reservations[$id] = trim((string)$o['email']);
                $targets[$id] = [];
            } elseif ($o['sales_channel'] === 'manual_card' && !empty($o['public_token']) &&
                in_array($o['status'], ['pending','payment_processing'], true) && $o['payment_status'] !== 'paid' && $o['total_cents'] > 0) {
                $targets[$id]['card:'.$id] = ['amount_cents'=>(int)$o['total_cents'], 'processing'=>$o['status']==='payment_processing'];
            }
        }
        if (!$targets) return $orders;

        if ($reservations) {
            $slots = implode(',',array_fill(0,count($reservations),'?'));
            $groups = $this->groupSchemaAvailable();
            // A group member's checkout attempt is not another link for the holder.
            $q = $this->pdo->prepare('SELECT l.id,l.order_id,l.amount_cents,l.status,l.reminder_channel,l.reminder_done_utc,
                    e.status AS email_status,e.sent_at,e.recipient_email,r.status AS reminder_status,
                    r.sent_at AS reminder_sent_at,r.recipient_email AS reminder_email
                FROM ticket_reservation_links l
                LEFT JOIN email_deliveries e ON e.order_id=l.order_id AND e.idempotency_key=CONCAT("reservation-link:",l.id)
                LEFT JOIN email_deliveries r ON r.order_id=l.order_id AND r.idempotency_key=CONCAT("reservation-reminder:",l.id)
                WHERE l.order_id IN ('.$slots.') AND l.cancellation_reason IS NULL
                  AND (l.status="processing" OR (l.status="pending" AND (l.expires_at IS NULL OR l.expires_at>NOW())))'.
                ($groups?' AND NOT EXISTS (SELECT 1 FROM ticket_reservation_contributions c WHERE c.link_id=l.id)':'').
                ' ORDER BY l.id DESC');
            $q->execute(array_keys($reservations));
            foreach ($q as $l) {
                $item = ['amount_cents'=>(int)$l['amount_cents'], 'processing'=>$l['status']==='processing', 'email_status'=>$l['email_status']];
                // A corrected contact must not inherit a confirmation for the previous address.
                $email = $reservations[$l['order_id']];
                $sent = $l['email_status']==='sent' && strcasecmp((string)$l['recipient_email'],$email)===0;
                $reminded = $l['reminder_status']==='sent' && strcasecmp((string)$l['reminder_email'],$email)===0;
                if ($sent || $reminded) {
                    $item['source'] = 'email';
                    $item['sent_at'] = $sent ? $l['sent_at'] : $l['reminder_sent_at'];
                } elseif ($l['reminder_channel']==='whatsapp' && $l['reminder_done_utc']) {
                    $item['source'] = 'whatsapp';
                    $item['sent_at'] = date('Y-m-d H:i:s',strtotime($l['reminder_done_utc'].' UTC'));
                } elseif ($l['email_status']==='sent' || $l['reminder_status']==='sent') {
                    $item['email_status'] = 'other_recipient';
                }
                $targets[$l['order_id']]['link:'.$l['id']] = $item;
            }
            if ($groups) {
                $q = $this->pdo->prepare('SELECT id,order_id FROM ticket_reservation_groups
                    WHERE active_order IN ('.$slots.') AND settled_at IS NULL AND (expires_at IS NULL OR expires_at>NOW())');
                $q->execute(array_keys($reservations));
                foreach ($q as $g) $targets[$g['order_id']]['group:'.$g['id']] = ['amount_cents'=>null];
            }
        }

        // Read all confirmations in one batch, independent of the detail view's 50-entry history.
        $ids = array_keys(array_filter($targets));
        if ($ids) {
            $q = $this->pdo->prepare('SELECT id,entity_id,context_json,created_at FROM ticket_admin_audit_logs
                WHERE entity_type="ticket_order" AND action="payment_link_delivery" AND entity_id IN ('.
                implode(',',array_fill(0,count($ids),'?')).') ORDER BY id');
            $q->execute($ids);
            $latest = [];
            foreach ($q as $log) {
                $mark = json_decode($log['context_json'],true);
                $latest[$log['entity_id']][$mark['key']] = $mark['sent'] ? $log : null;
            }
            foreach ($latest as $id=>$marks) {
                foreach ($marks as $key=>$log) {
                    if (!$log || !isset($targets[$id][$key]) || isset($targets[$id][$key]['source'])) continue;
                    $targets[$id][$key] += ['source'=>'manual','sent_at'=>$log['created_at'],'mark_id'=>(int)$log['id']];
                }
            }
        }
        foreach ($orders as &$o) {
            if (!isset($targets[$o['id']])) continue;
            $o['payment_link_deliveries'] = [];
            foreach ($targets[$o['id']] as $key=>$item) $o['payment_link_deliveries'][] = ['key'=>$key]+$item;
        }
        unset($o);
        return $orders;
    }

    /** Record an operator's confirmation only. Never send or modify a payment request. */
    public function adminMarkPaymentLink(int $id,array $data,string $actor): array
    {
        $key = $data['key'] ?? null;
        $sent = $data['sent'] ?? null;
        if (!is_string($key) || !is_bool($sent)) throw new InvalidArgumentException('Indica el enlace y su estado.');
        return $this->reservationTransaction(function () use ($id,$data,$actor,$key,$sent) {
            $order = $this->lockedOrder($id);
            if ($order['sales_channel']==='reservation') {
                $this->reservationVersion($order,$data);
                $order += $this->reservationFinance($order,$this->reservationPayments($id));
            }
            $links = $this->withPaymentLinkDelivery([$order])[0]['payment_link_deliveries'] ?? [];
            $current = array_column($links,null,'key')[$key] ?? null;
            if (!$current || ($sent ? (isset($current['source']) || !empty($current['processing'])) :
                (($current['source']??null)!=='manual' || $current['mark_id']!==($data['mark_id']??null)))) {
                throw new RuntimeException('El enlace o su envío han cambiado. Actualiza la lista antes de continuar.',409);
            }
            $this->reservationAudit($actor,'payment_link_delivery',$id,['key'=>$key,'sent'=>$sent]);
            return $this->withPaymentLinkDelivery([$order])[0]['payment_link_deliveries'] ?? [];
        });
    }
}
