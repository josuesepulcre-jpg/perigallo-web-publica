<?php
declare(strict_types=1);

namespace Perigallo\Ticketing;

use InvalidArgumentException;
use Throwable;

final class GiftDelivery
{
    /** Treat the dedication as plain text, never as markup. */
    public static function note(array $input): array
    {
        $note = [];
        foreach (['recipient'=>40, 'sender'=>40, 'message'=>180] as $key=>$limit) {
            $value = $input[$key] ?? '';
            if (!is_string($value) || mb_strlen($value) > $limit || preg_match('/[\x00-\x08\x0B\x0C\x0E-\x1F]/u', $value)) {
                throw new InvalidArgumentException('Revisa los nombres y la longitud de tu dedicatoria.');
            }
            $note[$key] = trim(preg_replace('/\s+/u', ' ', $value));
        }
        return $note;
    }

    public static function destination(array $body, string $buyer): array
    {
        $method = $body['delivery'] ?? 'personal';
        if ($method === 'personal') return [$method,null];
        $contact = is_string($body['contact'] ?? null) ? trim($body['contact']) : '';
        if ($method === 'email' && strlen($contact) <= 254 && filter_var($contact,FILTER_VALIDATE_EMAIL)) {
            if (!strcasecmp($buyer,$contact)) throw new InvalidArgumentException('Para recibir el regalo en tu propio correo, elige «En mano».');
            return [$method,$contact];
        }
        if ($method === 'whatsapp' && ($body['permission'] ?? false) === true) {
            $phone = preg_replace('/[ ()-]/','',$contact);
            if (preg_match('/^[67][0-9]{8}$/D',$phone)) $phone = '+34'.$phone;
            if (preg_match('/^\+[1-9][0-9]{7,14}$/D',$phone)) {
                if (($body['automatic'] ?? false) !== true) {
                    throw new InvalidArgumentException('Actualiza la página para usar el nuevo envío automático por WhatsApp.');
                }
                return [$method, substr($phone,1)];
            }
        }
        throw new InvalidArgumentException('Comprueba los datos de entrega del regalo.');
    }

    public static function printCode(string $code): string
    {
        return strtoupper(substr(hash_hmac('sha256','perigallo-print-v1',$code),0,20));
    }

    public static function invitation(array $row, string $code): array
    {
        $note = json_decode($row['dedication'] ?? '{}', true, 8, JSON_THROW_ON_ERROR);
        return self::note($note) + [
            'people'=>(int)$row['people'],
            'printCode'=>implode('-',str_split(self::printCode($code),4)),
            'expiresOn'=>$row['expires_on'],
            'url'=>app_base_url().'/entradas/regala/invitacion/#'.$code,
        ];
    }

    public static function email(array $card, string $reference, int $amount, bool $attached, string $delivery = ''): array
    {
        $base = htmlspecialchars(app_base_url(), ENT_QUOTES, 'UTF-8');
        $url = htmlspecialchars($card['url'], ENT_QUOTES, 'UTF-8');
        $name = htmlspecialchars($card['recipient'], ENT_QUOTES, 'UTF-8');
        $title = $name === '' ? 'Una mesa para ti' : 'Para '.$name;
        $guests = $card['people'] === 1 ? '1 persona' : $card['people'].' personas';
        $pdf = $attached ? 'También tienes la tarjeta en el PDF adjunto, lista para imprimir.' : 'Puedes descargar la tarjeta en PDF desde la invitación.';
        $date = implode('/',array_reverse(explode('-',$card['expiresOn'])));
        $delivery .= " La comida debe celebrarse el $date o antes.";
        $subject = 'Tu regalo de Perigallo está listo';
        $text = "Gracias por regalar Perigallo.\n\nMenú degustación para $guests en Finca La Llaguna. Bebidas aparte.\n\n"
            ."$delivery El bono se canjea completo en una reserva.\n"
            .$card['url']."\n\n$pdf\n\nCompra confirmada · ".($amount/100)." € · $reference";
        $price = number_format($amount/100, 2, ',', '.');
        $html = self::stationery($base,$subject,<<<HTML
<tr><td style="padding:34px 7% 26px">
<p style="margin:0 0 15px;font:11px Arial,sans-serif;letter-spacing:2px;color:#79592e">COMPRA CONFIRMADA</p>
<h1 style="font:normal 37px/1.12 Georgia,serif;margin:0 0 16px;letter-spacing:-1px">Tu regalo <i>está listo.</i></h1>
<p style="font:16px/1.55 Arial,sans-serif;margin:0;color:#555449">$delivery</p>
</td></tr>
<tr><td style="padding:0 7%">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="text-align:center;background:#f4efe3;color:#30351f;border:1px solid #cab696">
<tr><td style="padding:24px 12px">
<p style="font:italic 27px/1.2 Georgia,serif;color:#69512d;margin:0 0 14px;overflow-wrap:anywhere;word-break:break-word">$title</p>
<p style="font:normal 21px/1.2 Georgia,serif;margin:0 0 8px">Menú degustación</p>
<p style="font:14px/1.6 Arial,sans-serif;margin:0">$guests · Bebidas aparte<br>Finca La Llaguna · Crevillent</p>
</td></tr></table></td></tr>
<tr><td style="padding:25px 7% 28px">
<a style="display:inline-block;background:#373e24;color:#fff;text-decoration:none;padding:17px 25px;font:16px Arial,sans-serif" href="$url">Abrir la invitación &#8599;</a>
<p style="font:14px/1.6 Arial,sans-serif;margin:20px 0 0;color:#5a594f">$pdf El precio solo figura en tu justificante.</p></td></tr>
<tr><td style="padding:22px 7%;border-top:1px solid #dcd7ca">
<table role="presentation" width="100%"><tr><td align="left" style="font:13px Arial,sans-serif;color:#545749">Pedido $reference</td><td align="right" style="font:500 15px Arial,sans-serif">Pagado · $price €</td></tr></table>
<p style="margin:16px 0 0;font:13px/1.55 Arial,sans-serif;color:#555449">Un solo canje para todos los comensales, sujeto a disponibilidad.<br><a style="color:#373e24" href="$base/contacto/">Contactar con Perigallo</a></p>
</td></tr>
HTML);
        return compact('subject','text','html');
    }

    public static function recipientEmail(array $card): array
    {
        $subject = 'Te han regalado una mesa en Perigallo';
        $title = $card['recipient'] ? 'Para '.$card['recipient'] : 'Una mesa para ti';
        $message = $card['message'] ?: 'Te esperamos en Finca La Llaguna.';
        $sender = $card['sender'] ? 'De parte de '.$card['sender'] : '';
        $date = implode('/',array_reverse(explode('-',$card['expiresOn'])));
        $menu = 'Menú degustación para '.($card['people']===1 ? '1 persona' : $card['people'].' personas');
        $info = "El menú ya está pagado. Bebidas aparte. Elige una fecha hasta el $date incluido, según disponibilidad. Un solo canje para todo el grupo.";
        $code = $card['printCode'];
        $url = $card['url'];
        $text = "$title\n$message\n$sender\n\n$menu · Finca La Llaguna, Crevillent\n$info\n\nAbrir invitación y reservar: $url\n\nTambién puedes introducir $code en reservas.perigallo.com/reservar.";
        [$title,$message,$sender,$url,$base] = array_map(fn($v)=>htmlspecialchars($v,ENT_QUOTES,'UTF-8'),[$title,$message,$sender,$url,app_base_url()]);
        $html = self::stationery($base,$subject,<<<HTML
<tr><td><a href="$url"><img src="$base/entradas/regala/portada.jpg" width="560" style="display:block;width:100%;height:auto;color:#373e24" alt="Invitación al menú degustación en Finca La Llaguna"></a></td></tr>
<tr><td style="padding:30px 7% 26px;overflow-wrap:anywhere;word-break:break-word">
<h1 style="font:normal 36px/1.12 Georgia,serif;margin:0 0 18px;letter-spacing:-1px">$title</h1>
<p style="font:italic 22px/1.45 Georgia,serif;margin:0">$message</p>
<p style="font:15px/1.55 Arial,sans-serif;margin:14px 0 0;color:#77582d">$sender</p>
</td></tr>
<tr><td style="padding:0 7% 25px">
<p style="margin:0 0 7px;border-top:1px solid #d6cbb6;padding-top:24px;font:normal 22px/1.25 Georgia,serif">$menu</p>
<p style="margin:0;font:15px/1.5 Arial,sans-serif">Finca La Llaguna · Crevillent</p>
<p style="font:15px/1.6 Arial,sans-serif;color:#555449;margin:14px auto 22px;max-width:400px">$info</p>
<a style="display:inline-block;background:#373e24;color:#fff;text-decoration:none;padding:16px 22px;font:16px Arial,sans-serif" href="$url">Abrir invitación y reservar &#8599;</a></td></tr>
<tr><td style="padding:21px 5%;border-top:1px solid #ded5c4;background:#f6f1e7">
<p style="margin:0 0 10px;font:14px/1.5 Arial,sans-serif">También puedes usar este código en <a style="color:#373e24" href="https://reservas.perigallo.com/reservar">Reservas</a></p>
<span style="font:16px monospace">$code</span></td></tr>
HTML);
        return compact('subject','text','html');
    }

    private static function stationery(string $base, string $subject, string $rows): string
    {
        return <<<HTML
<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>$subject</title></head>
<body style="margin:0;background:#ede9df;font:16px Arial,sans-serif;color:#2c3020">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:24px 10px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fcfaf5;text-align:center;color:#2c3020">
<tr><td style="background:#373e24;padding:24px 12px"><img width="154" src="$base/brand/perigallo-lockup-white.png" alt="Perigallo" style="color:#fff"></td></tr>
$rows
<tr><td style="padding:20px;background:#373e24;color:#f2dfb6;font:10px Arial,sans-serif;letter-spacing:3px">EL GUSTO DE CELEBRAR</td></tr>
</table></td></tr></table></body></html>
HTML;
    }

    public static function deliver(array $gift, string $code): array
    {
        $reference = $gift['reference'];
        $card = self::invitation($gift,$code);
        $pdf = null;
        try {
            $pdf = (new TicketDocumentService())->giftDocument($card);
        } catch (Throwable) {
            error_log("Gift PDF unavailable: $reference");
        }
        $recipient = null;
        $delivery = 'Entrega la tarjeta en mano o comparte el enlace de la invitación.';
        if ($gift['delivery_method'] === 'whatsapp' && !$gift['delivery_contact']) {
            $recipient = 'manual';
            $delivery = 'Para enviar el regalo, confirma el mensaje de WhatsApp desde la pantalla de compra o comparte el enlace de la invitación.';
        } elseif ($gift['delivery_method'] !== 'personal') {
            $whatsapp = $gift['delivery_method'] === 'whatsapp';
            try {
                $sent = $whatsapp
                    ? (new WhatsAppDeliveryService())->sendGift($gift['delivery_contact'],$card,$code)
                    : self::sendMessage($gift['delivery_contact'],self::recipientEmail($card),$pdf);
            } catch (Throwable) { $sent = false; }
            // A WhatsApp message ID confirms acceptance, not delivery to the handset.
            $recipient = $sent ? ($whatsapp ? 'accepted' : 'sent') : 'failed';
            $delivery = $sent
                ? ($whatsapp ? 'WhatsApp ha aceptado la invitación para su envío. Ya no tienes que hacer nada.' : 'Hemos enviado la invitación por correo electrónico.')
                : 'No hemos podido confirmar el envío. Si la invitación no llega, puedes compartir el enlace.';
        }
        try {
            $content = self::email($card,$reference,(int)$gift['amount_cents'],$pdf !== null,$delivery);
            $buyer = self::sendMessage($gift['buyer_email'],$content,$pdf);
        } catch (Throwable) { $buyer = false; }
        return compact('buyer','recipient');
    }

    private static function sendMessage(string $email, array $content, ?string $pdf): bool
    {
        $mixed = 'gift-'.bin2hex(random_bytes(12));
        $alt = 'message-'.bin2hex(random_bytes(12));
        $body = "--$mixed\r\nContent-Type: multipart/alternative; boundary=\"$alt\"\r\n\r\n";
        foreach (['plain'=>'text','html'=>'html'] as $type=>$key) {
            $body .= "--$alt\r\nContent-Type: text/$type; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n"
                .chunk_split(base64_encode($content[$key]));
        }
        $body .= "--$alt--\r\n";
        if ($pdf !== null) {
            $body .= "--$mixed\r\nContent-Type: application/pdf\r\nContent-Disposition: attachment; filename=\"Regala-Perigallo.pdf\"\r\n"
                ."Content-Transfer-Encoding: base64\r\n\r\n".chunk_split(base64_encode($pdf));
        }
        $headers = ['From: Perigallo <'.env_value('MAIL_FROM','entradas@perigallo.com').'>','MIME-Version: 1.0',
            'Content-Type: multipart/mixed; boundary="'.$mixed.'"'];
        return mail($email, '=?UTF-8?B?'.base64_encode($content['subject']).'?=', $body."--$mixed--\r\n", implode("\r\n",$headers));
    }
}
