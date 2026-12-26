<?php
declare(strict_types=1);

namespace Perigallo\Ticketing;

use InvalidArgumentException;
use RuntimeException;

trait GiftVouchers
{
    private const GIFT_PRICE = 3800;

    private function giftEnvironment(): string
    {
        $environment = env_value('REDSYS_ENV','test');
        if (env_value('APP_ENV','production') === 'production' ? $environment !== 'production' : $environment !== 'test') {
            throw new RuntimeException('La compra de bonos no está disponible en este momento.', 503);
        }
        return $environment;
    }

    private function giftCode(string $reference, string $receiptHash): string
    {
        $key = env_value('APP_SECRET') ?: env_value('TICKET_QR_ENCRYPTION_KEY');
        if (!$key) throw new RuntimeException('Falta la configuración de los bonos.');
        return hash_hmac('sha256', "gift-v1/$reference/$receiptHash", $key);
    }

    public function startGift(array $body): array
    {
        $people = $body['people'] ?? null;
        $email = trim((string)($body['email'] ?? ''));
        if (!is_int($people) || $people < 1 || $people > 6 || ($body['accepted'] ?? false) !== true
            || strlen($email) > 254 || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
            throw new InvalidArgumentException('Revisa el correo, los comensales y las condiciones.');
        }
        $environment = $this->giftEnvironment();
        $this->redsys->assertConfigured();
        if (env_value('REDSYS_CURRENCY','978') !== '978' || env_value('REDSYS_TRANSACTION_TYPE','0') !== '0') {
            throw new RuntimeException('Se requiere cobro en euros.');
        }
        $origin = hash('sha256', client_ip());
        $q = $this->pdo->prepare('SELECT COUNT(*) FROM gift_vouchers WHERE origin_hash=? AND created_at > NOW() - INTERVAL 15 MINUTE');
        $q->execute([$origin]);
        if ((int)$q->fetchColumn() >= 20) throw new RuntimeException('Espera unos minutos antes de volver a intentarlo.',429);
        $reference = random_int(1000,9999).'BG'.strtoupper(bin2hex(random_bytes(3)));
        $receipt = bin2hex(random_bytes(32));
        $receiptHash = hash('sha256', $receipt);
        $this->giftCode($reference, $receiptHash); // Check issuance configuration before opening the bank.
        $amount = $people * self::GIFT_PRICE;
        $form = $this->redsysForm($reference, $amount, ['title'=>'Menu degustacion'], '', 'card',
            '/entradas/regala/?pedido='.$reference, 'Bono regalo Perigallo - menu degustacion sin bebidas');
        $this->pdo->prepare('INSERT INTO gift_vouchers
            (reference,environment,receipt_hash,buyer_email,people,amount_cents,origin_hash) VALUES (?,?,?,?,?,?,?)')
            ->execute([$reference,$environment,$receiptHash,$email,$people,$amount,$origin]);
        return $form + ['receipt'=>$receipt, 'reference'=>$reference];
    }

    // Only called by processRedsysNotification after signature and version verification.
    private function giftNotification(string $reference, array $params): array
    {
        $q = $this->pdo->prepare('SELECT * FROM gift_vouchers WHERE reference=? AND environment=?');
        $q->execute([$reference, $this->giftEnvironment()]);
        $gift = $q->fetch();
        $response = (string)($params['DS_RESPONSE'] ?? '');
        if (!$gift || !preg_match('/^[0-9]{1,4}$/D', $response)
            || !ctype_digit((string)($params['DS_AMOUNT'] ?? '')) || (int)$params['DS_AMOUNT'] !== (int)$gift['amount_cents']
            || (string)($params['DS_CURRENCY'] ?? '') !== '978' || (string)($params['DS_TRANSACTIONTYPE'] ?? '') !== '0'
            || (string)($params['DS_TERMINAL'] ?? '') !== $this->redsys->terminal()
            || (string)($params['DS_MERCHANTCODE'] ?? '') !== env_value('REDSYS_MERCHANT_CODE')) {
            throw new RuntimeException('Notificación de bono inválida.');
        }
        $accepted = (int)$response < 100;
        $code = $this->giftCode($reference, $gift['receipt_hash']);
        // Only the winner of the conditional transition sends the purchase email.
        $update = $this->pdo->prepare("UPDATE gift_vouchers SET status=?, response_code=?, voucher_hash=?, paid_at=IF(?=1,NOW(),NULL)
            WHERE reference=? AND status='pending'");
        $update->execute([$accepted?'paid':'denied', $response, $accepted?hash('sha256',$code):null, (int)$accepted, $reference]);
        if ($accepted && $update->rowCount() === 1) {
            $url = $this->giftUrl($code);
            $body = "Gracias por regalar Perigallo.\n\nPedido $reference · ".($gift['amount_cents']/100)." €\n"
                ."Menú degustación para ".$gift['people']." ".((int)$gift['people']===1?'persona':'personas').". Bebidas aparte.\n\n"
                ."Comparte este enlace privado con quien recibe el regalo para elegir fecha y hora en Finca La Llaguna. "
                ."Se utiliza en una sola reserva, según disponibilidad.\n\n".$url;
            $result = $this->mailer->sendLeadNotification($gift['buyer_email'], 'Tu bono regalo Perigallo', $body);
            if ($result['sent']) {
                $this->pdo->prepare('UPDATE gift_vouchers SET emailed_at=NOW() WHERE reference=?')->execute([$reference]);
            } else {
                error_log("Gift delivery failed: $reference");
            }
        }
        return ['ok'=>true,'order'=>$reference,'accepted'=>$accepted];
    }

    private function giftUrl(string $code): string
    {
        $base = $this->giftEnvironment() === 'test' ? 'http://127.0.0.1:3210' : 'https://reservas.perigallo.com';
        return $base.'/reservar?bono=1#'.$code;
    }

    public function giftStatus(string $token, bool $isReceipt): array
    {
        $column = $isReceipt ? 'receipt_hash' : 'voucher_hash';
        $q = $this->pdo->prepare("SELECT * FROM gift_vouchers WHERE $column=? AND environment=?");
        $q->execute([hash('sha256',$token), $this->giftEnvironment()]);
        $row = $q->fetch();
        if (!$row || (!$isReceipt && $row['status'] !== 'paid')) throw new RuntimeException('Bono no disponible.',404);
        $data = ['reference'=>$row['reference'], 'people'=>(int)$row['people'], 'amountCents'=>(int)$row['amount_cents'],
            'status'=>$row['status'], 'menuId'=>'perigallo-degustacion', 'environment'=>$row['environment']];
        if ($isReceipt && $row['status'] === 'paid') {
            $code = $this->giftCode($row['reference'],$row['receipt_hash']);
            if (!hash_equals($row['voucher_hash'], hash('sha256',$code))) throw new RuntimeException('Consulta tu correo o contacta con Perigallo.',409);
            $data += ['url'=>$this->giftUrl($code), 'emailed'=>!empty($row['emailed_at'])];
        }
        return $data;
    }
}
