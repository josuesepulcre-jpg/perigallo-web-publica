<?php
declare(strict_types=1);

namespace Perigallo\Ticketing;

use InvalidArgumentException;

/** All amounts are per ticket in cents. Management fees stay outside the VAT base. */
final class TicketPrice
{
    /** @return array{base:int,tax:int,fee:int,total:int,rate:float} */
    public static function split(array $type): array
    {
        $fixed = $type['fixed_total_cents'] ?? null;
        $fee = $type['fee_cents'] ?? 0;
        $rate = $type['tax_rate'] ?? 0;
        if ($fixed !== null) {
            foreach ([$fixed, $fee] as $amount) {
                if ((!is_int($amount) && !is_string($amount)) || !preg_match('/^\d{1,10}$/D', (string) $amount)
                    || (int) $amount > 4294967295) {
                    throw new InvalidArgumentException('Indica el precio y los gastos en céntimos enteros no negativos.');
                }
            }
            if (!is_numeric($rate) || $rate < 0 || $rate > 100 || round((float) $rate, 2) !== (float) $rate) {
                throw new InvalidArgumentException('El IVA debe estar entre 0 y 100 % y tener como máximo dos decimales.');
            }
            if ((int) $fee > (int) $fixed) {
                throw new InvalidArgumentException('Los gastos de gestión no pueden superar el precio final.');
            }
        }
        $fee = max(0, (int) $fee);
        $rate = max(0.0, (float) $rate);
        if ($fixed === null) {
            $base = (int) ($type['price_cents'] ?? 0);
            $tax = (int) round($base * $rate / 100);
            $total = $base + $tax + $fee;
        } else {
            $total = (int) $fixed;
            $divisor = 10000 + (int) round($rate * 100);
            $base = intdiv(($total - $fee) * 10000 + intdiv($divisor, 2), $divisor);
            $tax = $total - $fee - $base;
        }
        return compact('base', 'tax', 'fee', 'total', 'rate');
    }
}
