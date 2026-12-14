<?php
declare(strict_types=1);
namespace Perigallo\Ticketing;

/** Snapshot of a reservation balance, distinct from the final ticket email. */
final class ReservationEmail
{
    public static function message(array $order, array $finance, array $event, array $link): array
    {
        $money=static fn($c)=>number_format((int)$c/100,2,',','.').' €';
        $date=static fn($value)=>(new \DateTimeImmutable($value,new \DateTimeZone('Europe/Madrid')))->format('d/m/Y H:i').' (hora de Madrid)';
        $url=app_base_url().'/entradas/pago-reserva/?token='.rawurlencode($link['public_token']);
        $subject='Tu reserva en Perigallo · '.$event['title'];
        $body='Hola '.$order['name'].",\n\nHemos registrado tu reserva.\n\n"
            .'Evento: '.$event['title']."\nFecha: ".$date($event['starts_at'])."\nLugar: ".$event['location']
            ."\nReferencia: ".$order['redsys_order']."\nPersonas: ".$event['quantity']
            ."\n\nTotal de la reserva: ".$money($order['total_cents'])
            ."\nPagado hasta ahora (neto de devoluciones): ".$money($finance['paid_cents'])
            ."\nPendiente de pagar: ".$money($finance['outstanding_cents'])
            ."\n\nImporte de este enlace: ".$money($link['amount_cents'])
            .(!empty($link['expires_at'])?"\nEnlace válido hasta: ".$date($link['expires_at']):"\nPuedes volver al mismo enlace hasta completar el pago.")
            .(!empty($order['reservation_expires_at'])?"\nReserva vigente hasta: ".$date($order['reservation_expires_at']):'')
            ."\n\nPuedes realizar este pago aquí:\n".$url
            ."\n\nEl saldo refleja los movimientos registrados al enviar este correo. Este mensaje no acredita el pago ni sustituye las entradas con QR.\n\nGracias por celebrar con Perigallo.";
        return ['subject'=>$subject,'body'=>$body,'url'=>$url];
    }
    public static function reminder(array $link): array
    {
        $amount=number_format((int)$link['amount_cents']/100,2,',','.').' €';
        $url=app_base_url().'/entradas/pago-reserva/?token='.rawurlencode($link['public_token']);
        $body='Hola, '.$link['first_name'].".\n\nTe recordamos que queda pendiente el pago de ".$amount
            .' para tu reserva de «'.$link['event_title'].'» en Perigallo (ref. '.$link['redsys_order'].")."
            .($link['expires_at']?"\nEl enlace estará disponible hasta el ".date('d/m/Y H:i',strtotime($link['expires_at'])).' (hora de Madrid).':'')
            ."\n\nPuedes completar el pago desde el mismo enlace."
            ."\n\nSi ya has pagado o ves la operación pendiente en tu banco, no repitas el pago. Si necesitas ayuda, contacta con nosotros."
            ."\n\nGracias,\nEquipo Perigallo\n\n".$url;
        return ['subject'=>'Recordatorio de pago · Perigallo','heading'=>'Pago pendiente de tu reserva','body'=>$body,'url'=>$url];
    }

    public static function payment(array $order, array $finance, array $event, int $amount): array
    {
        $money=static fn($c)=>number_format((int)$c/100,2,',','.').' €';
        $date=(new \DateTimeImmutable($event['starts_at'],new \DateTimeZone('Europe/Madrid')))->format('d/m/Y H:i');
        return ['subject'=>'Pago recibido · '.$event['title'],'heading'=>'Hemos recibido tu pago','url'=>'',
            'body'=>'Hola '.$order['name'].",\n\nHemos recibido tu pago de ".$money($amount)." para tu reserva.\n\n"
                .'Evento: '.$event['title']."\nFecha: ".$date." (hora de Madrid)\nLugar: ".$event['location']
                ."\nReferencia: ".$order['redsys_order']."\nPersonas: ".$event['quantity']
                ."\n\nTotal de la reserva: ".$money($order['total_cents'])
                ."\nPago confirmado ahora: ".$money($amount)
                ."\nPagado hasta ahora (neto de devoluciones): ".$money($finance['paid_cents'])
                ."\nPendiente de pagar: ".$money($finance['outstanding_cents'])
                .($finance['outstanding_cents']>0?"\n\nTu reserva sigue confirmada. Quedan ".$money($finance['outstanding_cents']).' pendientes.':"\n\nTu reserva está pagada por completo.")
                ."\n\nEl saldo refleja los movimientos registrados al confirmar este pago.\n\nGracias por celebrar con Perigallo."];
    }

}
