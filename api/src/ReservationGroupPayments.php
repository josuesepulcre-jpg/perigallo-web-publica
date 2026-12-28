<?php
declare(strict_types=1);

namespace Perigallo\Ticketing;

use InvalidArgumentException;
use RuntimeException;

trait ReservationGroupPayments
{
    private ?bool $groupSchema = null;

    private function groupSchemaAvailable(): bool
    {
        return $this->groupSchema ??= (int)$this->pdo->query("SELECT COUNT(*) FROM information_schema.tables
            WHERE table_schema=DATABASE() AND table_name IN ('ticket_reservation_groups','ticket_reservation_contributions')")->fetchColumn()===2;
    }

    private function finishReservationGroup(int $id, bool $revoke): void
    {
        if (!$this->groupSchemaAvailable()) return;
        $column=$revoke?'revoked_at':'settled_at';
        $this->pdo->prepare("UPDATE ticket_reservation_groups SET $column=NOW()
            WHERE order_id=? AND revoked_at IS NULL AND $column IS NULL")->execute([$id]);
    }

    private function reservationGroupDetail(int $id, array &$links): array
    {
        if (!$this->groupSchemaAvailable()) return ['enabled'=>false];
        $q=$this->pdo->prepare('SELECT c.link_id,c.payer_alias FROM ticket_reservation_contributions c
            JOIN ticket_reservation_groups g ON g.id=c.group_id WHERE g.order_id=?');
        $q->execute([$id]);
        $aliases=array_column($q->fetchAll(),'payer_alias','link_id');
        foreach ($links as &$link) {
            if (isset($aliases[$link['id']])) $link['payer_alias']=$aliases[$link['id']];
        }
        unset($link);
        $q=$this->pdo->prepare('SELECT id,public_token,settled_at FROM ticket_reservation_groups
            WHERE active_order=? AND (expires_at IS NULL OR expires_at>NOW())
            AND (settled_at IS NULL OR settled_at>DATE_SUB(NOW(),INTERVAL 48 HOUR))');
        $q->execute([$id]);
        $g=$q->fetch();
        return ['enabled'=>true]+($g?[
            'id'=>(int)$g['id'],'url'=>app_base_url().'/entradas/pago-grupo/#'.$g['public_token'],
            'settled'=>$g['settled_at']!==null,
        ]:[]);
    }

    public function adminReservationGroup(int $id, array $data, string $actor, bool $revoke=false): array
    {
        if (!$this->groupSchemaAvailable()) throw new RuntimeException('Pago en grupo aún no disponible.',503);
        $this->reservationTransaction(function () use ($id,$data,$actor,$revoke) {
            $o=$this->reservationLock($id);
            $this->reservationVersion($o,$data);
            $q=$this->pdo->prepare('SELECT * FROM ticket_reservation_groups WHERE active_order=? FOR UPDATE');
            $q->execute([$id]);
            $old=$q->fetch();
            if ($revoke) {
                if (!$old || (int)$old['id']!==(int)($data['group_id']??0)) {
                    throw new RuntimeException('El enlace ha cambiado. Actualiza la ficha.',409);
                }
                $this->finishReservationGroup($id,true);
                $groupId=(int)$old['id'];
            } else {
                $this->redsys->assertConfigured();
                $f=$this->reservationFinance($o,$this->reservationPayments($id));
                if ((!empty($o['is_test']) && env_value('PAYMENT_ENVIRONMENT','sandbox')!=='sandbox') ||
                    !$this->reservationActive($o) || !$f['outstanding_cents'] || $f['review_cents'] || $this->reservationWithdrawnCents($id)) {
                    throw new RuntimeException('Revisa el estado y el saldo de la reserva antes de compartir el pago.',409);
                }
                if ($old && !$old['settled_at'] && !$this->reservationLinkExpired($old)) return;
                if ($old) $this->finishReservationGroup($id,true);
                if ($this->reservationHolds($id)>0) throw new RuntimeException('Espera a que Redsys confirme los pagos en curso.',409);
                if ($this->fixedPendingCents($id)>0) {
                    if (($data['replace_pending']??false)!==true) throw new RuntimeException('Revisa los enlaces de importe fijo pendientes antes de sustituirlos.',409);
                    $this->reservationCancelPendingLinks($id,'Sustituido por pago en grupo');
                }
                $this->pdo->prepare('INSERT INTO ticket_reservation_groups (order_id,public_token,created_by,created_at,expires_at)
                    VALUES (?,?,?,NOW(),?)')->execute([$id,bin2hex(random_bytes(32)),$actor,$o['reservation_expires_at']]);
                $groupId=(int)$this->pdo->lastInsertId();
            }
            $this->pdo->prepare('UPDATE ticket_orders SET reservation_revision=reservation_revision+1,updated_at=NOW() WHERE id=?')->execute([$id]);
            $this->reservationAudit($actor,$revoke?'reservation_group_revoked':'reservation_group_created',$id,
                ['group_id'=>$groupId,'replaced_pending'=>!$revoke&&($data['replace_pending']??false)===true]);
        });
        return $this->adminReservationDetail($id);
    }

    private function fixedPendingCents(int $id): int
    {
        $q=$this->pdo->prepare('SELECT COALESCE(SUM(amount_cents),0) FROM ticket_reservation_links
            WHERE order_id=? AND status="pending" AND (expires_at IS NULL OR expires_at>NOW())');
        $q->execute([$id]);
        return (int)$q->fetchColumn();
    }

    private function groupByToken(string $token): array
    {
        $missing=new RuntimeException('Este enlace de grupo no está disponible. Pide al titular que lo revise con Perigallo.',404);
        if (!preg_match('/^[a-f0-9]{64}$/D',$token) || !$this->groupSchemaAvailable()) throw $missing;
        $q=$this->pdo->prepare('SELECT * FROM ticket_reservation_groups WHERE public_token=? AND revoked_at IS NULL
            AND (expires_at IS NULL OR expires_at>NOW()) AND (settled_at IS NULL OR settled_at>DATE_SUB(NOW(),INTERVAL 48 HOUR))');
        $q->execute([$token]);
        $g=$q->fetch();
        if (!$g) throw $missing;
        return $g;
    }

    private function groupBalance(array $g, array $o): array
    {
        if (!$this->reservationActive($o) || $o['sales_channel']!=='reservation') throw new RuntimeException('La reserva ha caducado o está cancelada.',410);
        $id=(int)$o['id'];
        $f=$this->reservationFinance($o,$this->reservationPayments($id));
        $holds=$this->reservationHolds($id);
        $fixed=$this->fixedPendingCents($id);
        $paused=$f['review_cents']>0 || $this->reservationWithdrawnCents($id)>0 || $f['credit_cents']>0;
        $closed=$g['settled_at']!==null || !$f['outstanding_cents'];
        return [
            'total_cents'=>(int)$o['total_cents'],'paid_cents'=>$f['paid_cents'],'outstanding_cents'=>$f['outstanding_cents'],
            'processing_cents'=>$holds,'fixed_cents'=>$fixed,'paused'=>$paused,'closed'=>$closed,
            'available_cents'=>($paused||$closed)?0:max(0,$f['outstanding_cents']-$holds-$fixed),
        ];
    }

    private function groupAttempt(int $group, string $key): ?array
    {
        if ($key==='') return null;
        $q=$this->pdo->prepare('SELECT l.id,l.status,l.attempt_id,l.amount_cents,l.request_hash,l.cancellation_reason,c.payer_alias
            FROM ticket_reservation_contributions c JOIN ticket_reservation_links l ON l.id=c.link_id
            WHERE c.group_id=? AND c.request_digest=?');
        $q->execute([$group,hash('sha256',$key)]);
        return $q->fetch()?:null;
    }

    public function publicReservationGroup(string $token, string $key=''): array
    {
        // All totals and aliases must come from the same committed snapshot.
        return $this->reservationTransaction(function () use ($token,$key) {
            $g=$this->groupByToken($token);
            $q=$this->pdo->prepare('SELECT * FROM ticket_orders WHERE id=?');
            $q->execute([$g['order_id']]);
            $o=$q->fetch();
            $balance=$this->groupBalance($g,$o);
            $q=$this->pdo->prepare('SELECT e.title,e.starts_at,SUM(i.quantity) places FROM ticket_order_items i
                JOIN events e ON e.id=i.event_id WHERE i.order_id=? AND i.quantity>0 GROUP BY e.id,e.title,e.starts_at LIMIT 1');
            $q->execute([$o['id']]);
            $event=$q->fetch();
            if (!$event) throw new RuntimeException('Evento no disponible.',404);
            $q=$this->pdo->prepare('SELECT c.payer_alias,p.amount_cents FROM ticket_reservation_contributions c
                JOIN ticket_reservation_links l ON l.id=c.link_id
                JOIN ticket_reservation_payments p ON p.payment_attempt_id=l.attempt_id AND p.order_id=l.order_id
                WHERE c.group_id=? AND l.order_id=? AND p.kind="receipt" AND p.review_required=0 ORDER BY p.id DESC');
            $q->execute([$g['id'],$o['id']]);
            $payments=$q->fetchAll();
            $mine=$this->groupAttempt((int)$g['id'],$key);
            return $balance+[
                'event_title'=>$event['title'],'starts_at'=>$event['starts_at'],'places'=>(int)$event['places'],
                'payments'=>$payments,'other_cents'=>$balance['paid_cents']-array_sum(array_column($payments,'amount_cents')),
                'mine'=>$mine?['status'=>$mine['status'],'amount_cents'=>(int)$mine['amount_cents'],
                    'can_resume'=>$mine['status']==='processing'&&!$mine['cancellation_reason']&&!$balance['paused']&&!$balance['closed']]:null
            ];
        });
    }

    public function startReservationGroup(string $token, array $data): array
    {
        $key=is_string($data['request_id']??null)?$data['request_id']:'';
        if (!preg_match('/^[a-f0-9]{32}$/D',$key)) throw new InvalidArgumentException('Actualiza la página para continuar.');
        $resume=($data['resume']??false)===true;
        $amount=0;
        $alias='';
        if (!$resume) {
            $alias=is_string($data['alias']??null)?trim(preg_replace('/\s+/u',' ',$data['alias'])??''):'';
            if (preg_match('/[0-9]{6}/',preg_replace('/[^0-9]/','',$alias))||!preg_match("/^[\p{L}\p{M}][\p{L}\p{M}0-9 .&'’\-]{0,39}$/uD",$alias)) {
                throw new InvalidArgumentException('Escribe un nombre o alias de hasta 40 caracteres, sin teléfono ni correo.');
            }
            $raw=$data['amount_euros']??null;
            if (!is_string($raw)||!preg_match('/^\d{1,8}(?:[.,]\d{1,2})?$/D',$raw)||($amount=$this->cashDiscountCents($raw))<1) {
                throw new InvalidArgumentException('Indica un importe positivo con un máximo de dos decimales.');
            }
        }
        $this->redsys->assertConfigured();
        $id=(int)$this->groupByToken($token)['order_id'];
        return $this->reservationTransaction(function () use ($id,$token,$key,$alias,$amount,$resume) {
            // Lock the canonical order before the first snapshot read, as for individual links.
            $o=$this->reservationLock($id);
            if (!empty($o['is_test']) && env_value('PAYMENT_ENVIRONMENT','sandbox')!=='sandbox') throw new RuntimeException('Este enlace es de prueba.',409);
            $g=$this->groupByToken($token);
            $group=(int)$g['id'];
            $balance=$this->groupBalance($g,$o);
            if ($balance['closed']||$balance['paused']) throw new RuntimeException('El grupo ya no admite pagos. Revisa el saldo.',409);
            $link=$this->groupAttempt($group,$key);
            $hash=$this->reservationHash([$group,$amount,$alias]);
            if ($link) {
                if ((!$resume&&$link['request_hash']!==$hash)||$link['status']!=='processing'||$link['cancellation_reason']) {
                    throw new RuntimeException('Este intento ya tiene un resultado o corresponde a otro pago. Actualiza el saldo.',409);
                }
            } else {
                if ($resume) throw new RuntimeException('No se encontró el pago en curso.',409);
                if ($amount>$balance['available_cents']) throw new RuntimeException('Ha cambiado el saldo disponible. Revisa tu importe.',409);
                $q=$this->pdo->prepare('SELECT COUNT(*) FROM ticket_reservation_contributions
                    WHERE group_id=? AND created_at>=DATE_SUB(NOW(),INTERVAL 1 MINUTE)');
                $q->execute([$group]);
                if ((int)$q->fetchColumn()>=60) throw new RuntimeException('Hay muchos intentos seguidos. Espera un minuto.',429);
                // Internal child links cannot be opened through the fixed-price public endpoint.
                $this->pdo->prepare('INSERT INTO ticket_reservation_links
                    (order_id,public_token,amount_cents,currency,expires_at,reservation_expiry_snapshot,idempotency_key,request_hash,created_by,created_at,updated_at)
                    VALUES (?,?,?,?,?,?,?,?,?,NOW(),NOW())')->execute([$id,'group:'.public_token(32),$amount,$o['currency'],
                        $g['expires_at'],$g['expires_at'],'group:'.hash('sha256',$token.$key),$hash,'Pago en grupo']);
                $link=['id'=>(int)$this->pdo->lastInsertId(),'status'=>'pending','amount_cents'=>$amount];
                $this->pdo->prepare('INSERT INTO ticket_reservation_contributions (link_id,group_id,payer_alias,request_digest,created_at)
                    VALUES (?,?,?,?,NOW())')->execute([$link['id'],$group,$alias,hash('sha256',$key)]);
            }
            return $this->reservationCheckout($o,$link,'/entradas/pago-grupo/?volver=1#'.$token);
        });
    }
}
