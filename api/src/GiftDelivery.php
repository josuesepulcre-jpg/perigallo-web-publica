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

    public static function invitation(array $row, string $code): array
    {
        $note = json_decode($row['dedication'] ?? '{}', true, 8, JSON_THROW_ON_ERROR);
        return self::note($note) + [
            'people'=>(int)$row['people'],
            'url'=>app_base_url().'/entradas/regala/invitacion/#'.$code,
        ];
    }

    public static function email(array $card, string $reference, int $amount, bool $attached): array
    {
        $base = htmlspecialchars(app_base_url(), ENT_QUOTES, 'UTF-8');
        $url = htmlspecialchars($card['url'], ENT_QUOTES, 'UTF-8');
        $name = htmlspecialchars($card['recipient'], ENT_QUOTES, 'UTF-8');
        $title = $name === '' ? 'Una mesa para ti' : 'Para '.$name;
        $guests = $card['people'] === 1 ? '1 persona' : $card['people'].' personas';
        $pdf = $attached ? 'También tienes la tarjeta en el PDF adjunto, lista para imprimir.' : 'Puedes descargar la tarjeta en PDF desde la invitación.';
        $subject = 'Tu regalo de Perigallo está listo';
        $text = "Gracias por regalar Perigallo.\n\nMenú degustación para $guests en Finca La Llaguna. Bebidas aparte.\n\n"
            ."Comparte solo la invitación para que elijan día y hora según disponibilidad. El bono se canjea completo en una reserva.\n"
            .$card['url']."\n\n$pdf\n\nCompra confirmada · ".($amount/100)." € · $reference";
        $price = number_format($amount/100, 2, ',', '.');
        $html = <<<HTML
<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>$subject</title></head>
<body style="margin:0;background:#ebe9e1;font:16px Arial,sans-serif;color:#233c31">
<div style="display:none;max-height:0;overflow:hidden">Abre tu invitación y compártela sin mostrar el importe de la compra.</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:20px 10px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fcfaf4;text-align:center">
<tr><td style="background:#21392f;padding:27px 12px"><img width="155" src="$base/brand/perigallo-lockup-white.png" alt="Perigallo" style="color:#fff"></td></tr>
<tr><td style="padding:34px 7% 25px">
<p style="margin:0 0 15px;font:11px Arial,sans-serif;letter-spacing:2px;color:#78613c">COMPRA CONFIRMADA</p>
<h1 style="font:normal 37px/1.1 Georgia,serif;margin:0 0 14px">Tu regalo está listo.</h1>
<p style="font:16px/1.5 Arial,sans-serif;color:#4c534c;margin:0">Gracias por regalar una mesa en Perigallo.</p></td></tr>
<tr><td style="padding:0 7%"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="text-align:center;background:#21392f;color:#faf6e9">
<tr><td style="padding:7px"><div style="border:1px solid #b9a376;padding:26px 12px">
<p style="font:italic 26px/1.2 Georgia,serif;color:#e3cda3;margin:0 0 14px;overflow-wrap:anywhere">$title</p>
<p style="font:normal 22px/1.2 Georgia,serif;margin:0 0 10px">Menú degustación</p>
<p style="font:14px/1.6 Arial,sans-serif;margin:0">$guests · Bebidas aparte<br>Finca La Llaguna · Crevillent</p>
</div></td></tr></table></td></tr>
<tr><td style="padding:26px 8% 30px">
<p style="margin:0 0 21px;font:16px/1.55 Arial,sans-serif;color:#434f47">Comparte la invitación para que puedan elegir fecha y hora. El precio solo aparece en este correo.</p>
<a style="display:inline-block;background:#21392f;color:#fff;text-decoration:none;padding:17px 30px;font:16px Arial,sans-serif" href="$url">Abrir la invitación &#8599;</a>
<p style="font:14px/1.55 Arial,sans-serif;margin:22px 0 0;color:#575c53">$pdf</p></td></tr>
<tr><td style="padding:22px 7%;border-top:1px solid #dcd7ca">
<table role="presentation" width="100%"><tr><td align="left" style="font:13px Arial,sans-serif;color:#545749">Pedido $reference</td><td align="right" style="font:bold 15px Arial,sans-serif">Pagado · $price €</td></tr></table>
<p style="margin:18px 0 0;font:13px/1.55 Arial,sans-serif;color:#535d54">Un solo canje para todos los comensales, sujeto a disponibilidad.<br><a style="color:#324839" href="$base/contacto/">Contactar con Perigallo</a></p>
</td></tr><tr><td style="padding:20px;background:#21392f;color:#e3cda3;font:10px Arial,sans-serif;letter-spacing:3px">EL GUSTO DE CELEBRAR</td></tr>
</table></td></tr></table></body></html>
HTML;
        return compact('subject','text','html');
    }

    public static function send(string $email, array $card, string $reference, int $amount): bool
    {
        $pdf = null;
        try {
            $pdf = (new TicketDocumentService())->giftDocument($card);
        } catch (Throwable) {
            error_log("Gift PDF unavailable: $reference");
        }
        $content = self::email($card, $reference, $amount, $pdf !== null);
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
