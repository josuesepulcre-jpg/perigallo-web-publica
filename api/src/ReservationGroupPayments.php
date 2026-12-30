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
        $q=$this->pdo->prepare('SELECT l.status,l.amount_cents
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
                    'can_resume'=>false]:null
            ];
        });
    }

    public function startReservationGroup(string $token, array $data): array
    {
        $key=is_string($data['request_id']??null)?$data['request_id']:'';
        if (!preg_match('/^[a-f0-9]{32}$/D',$key)) throw new InvalidArgumentException('Actualiza la página para continuar.');
        // Older clients may still request a second redirect.
        if (($data['resume']??false)===true) throw new RuntimeException('Actualiza el saldo antes de continuar. No repitas el pago.',409);
        $alias=is_string($data['alias']??null)?trim(preg_replace('/\s+/u',' ',$data['alias'])??''):'';
        if (preg_match('/[0-9]{6}/',preg_replace('/[^0-9]/','',$alias))||!preg_match("/^[\p{L}\p{M}][\p{L}\p{M}0-9 .&'’\-]{0,39}$/uD",$alias)) {
            throw new InvalidArgumentException('Escribe un nombre o alias de hasta 40 caracteres, sin teléfono ni correo.');
        }
        $raw=$data['amount_euros']??null;
        if (!is_string($raw)||!preg_match('/^\d{1,8}(?:[.,]\d{1,2})?$/D',$raw)||($amount=$this->cashDiscountCents($raw))<1) {
            throw new InvalidArgumentException('Indica un importe positivo con un máximo de dos decimales.');
        }
        $this->redsys->assertConfigured();
        $id=(int)$this->groupByToken($token)['order_id'];
        return $this->reservationTransaction(function () use ($id,$token,$key,$alias,$amount) {
            // Lock the canonical order before the first snapshot read, as for individual links.
            $o=$this->reservationLock($id);
            if (!empty($o['is_test']) && env_value('PAYMENT_ENVIRONMENT','sandbox')!=='sandbox') throw new RuntimeException('Este enlace es de prueba.',409);
            $g=$this->groupByToken($token);
            $group=(int)$g['id'];
            $balance=$this->groupBalance($g,$o);
            if ($balance['closed']||$balance['paused']) throw new RuntimeException('El grupo ya no admite pagos. Revisa el saldo.',409);
            $link=$this->groupAttempt($group,$key);
            $hash=$this->reservationHash([$group,$amount,$alias]);
            if ($link) throw new RuntimeException('Ya se ha iniciado esta aportación. Actualiza el saldo antes de continuar.',409);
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
            return $this->reservationCheckout($o,$link,'/entradas/pago-grupo/?volver=1#'.$token);
        });
    }

    private function auditGroupDecline(array $attempt, string $code, string $source): void
    {
        $this->reservationAudit('redsys','reservation_payment_attempt_reconciled',(int)$attempt['order_id'],[
            'link_id'=>(int)$attempt['reservation_link_id'], 'attempt_id'=>(int)$attempt['id'],
            'amount_cents'=>(int)$attempt['amount_cents'], 'response_code'=>$code, 'source'=>$source,
        ]);
    }

    /** Fallback when Redsys sends no final notification. Never run from a public request. */
    public function checkGroupDeclines(RedsysGroupQuery $monitor): array
    {
        $stats=['checked'=>0,'released'=>0,'errors'=>0];
        $env=env_value('REDSYS_ENV');
        if (PHP_SAPI!=='cli' || !$this->groupSchemaAvailable() ||
            !in_array([$env,env_value('PAYMENT_ENVIRONMENT')],[['production','production'],['test','sandbox']],true)) return $stats;

        // A short initial delay, then progressively fewer queries for abandoned sessions.
        // Timestamps schedule checks only. They never decide the payment outcome.
        $q=$this->pdo->prepare('SELECT a.* FROM payment_attempts a
            JOIN ticket_reservation_links l ON l.id=a.reservation_link_id AND l.attempt_id=a.id AND l.order_id=a.order_id
            JOIN ticket_reservation_contributions c ON c.link_id=l.id
            JOIN ticket_orders o ON o.id=l.order_id
            WHERE a.status="created" AND a.environment=? AND a.payment_method="card"
              AND a.raw_response IS NULL AND a.amount_cents=l.amount_cents AND a.currency=o.currency
              AND l.status="processing" AND l.public_token LIKE "group:%"
              AND o.sales_channel="reservation" AND o.status NOT IN ("cancelled","expired","refunded","paid")
              AND (a.environment="test" OR (o.is_test=0 AND o.environment="production"))
              AND a.created_at>=DATE_SUB(NOW(),INTERVAL 7 DAY)
              AND TIMESTAMPDIFF(MINUTE,a.updated_at,NOW())>=CASE
                WHEN a.created_at<DATE_SUB(NOW(),INTERVAL 1 DAY) THEN 360
                WHEN a.created_at<DATE_SUB(NOW(),INTERVAL 1 HOUR) THEN 30
                ELSE 3 END
            ORDER BY a.updated_at,a.id LIMIT 4');
        $q->execute([$env]);
        $claim=$this->pdo->prepare('UPDATE payment_attempts SET updated_at=NOW()
            WHERE id=? AND status="created" AND raw_response IS NULL AND updated_at=?');
        foreach($q->fetchAll() as $attempt){
            if($stats['errors']>=2) break;
            $claim->execute([$attempt['id'],$attempt['updated_at']]);
            if(!$claim->rowCount()) continue;
            $stats['checked']++;
            try {
                // No SQL locks held during the network call.
                $code=$monitor->finalResponse($attempt);
                if($code!==null && $this->reservationDeclined($code,true) && $this->releaseGroupDecline($attempt,$code)){
                    $stats['released']++;
                }
            } catch (\Throwable $error) {
                $stats['errors']++;
            }
        }
        return $stats;
    }

    private function releaseGroupDecline(array $attempt, string $code): bool
    {
        return $this->reservationTransaction(function() use ($attempt,$code){
            // Same lock order as the notification. A concurrent receipt or manual review wins.
            $q=$this->pdo->prepare('UPDATE payment_attempts SET status="denied",response_code=?,raw_response=?,updated_at=NOW()
                WHERE id=? AND order_id=? AND reservation_link_id=? AND redsys_order=? AND amount_cents=? AND currency=?
                AND environment=? AND status="created" AND raw_response IS NULL');
            $q->execute([$code,json_encode(['source'=>'redsys_monitor','DS_RESPONSE'=>$code]),$attempt['id'],
                $attempt['order_id'],$attempt['reservation_link_id'],$attempt['redsys_order'],$attempt['amount_cents'],
                $attempt['currency'],$attempt['environment']]);
            if(!$q->rowCount())return false;
            $id=(int)$attempt['order_id'];
            $order=$this->reservationLock($id);
            $q=$this->pdo->prepare('SELECT * FROM ticket_reservation_links
                WHERE id=? AND order_id=? AND attempt_id=? AND status="processing" AND amount_cents=? FOR UPDATE');
            $q->execute([$attempt['reservation_link_id'],$id,$attempt['id'],$attempt['amount_cents']]);
            $link=$q->fetch();
            if(!$link || !str_starts_with($link['public_token'],'group:') || $order['currency']!==$attempt['currency']
                || !$this->reservationActive($order) || $order['status']==='paid'){
                throw new RuntimeException('group_attempt_changed');
            }
            $this->pdo->prepare('UPDATE ticket_reservation_links SET status="failed",updated_at=NOW() WHERE id=?')
                ->execute([$link['id']]);
            $this->reservationRestoreExpiry($id,$link);
            $this->reservationSync($id);
            $this->auditGroupDecline($attempt,$code,'redsys_monitor');
            return true;
        });
    }
}
