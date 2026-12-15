<?php
declare(strict_types=1);

namespace Perigallo\Ticketing;

use DateTimeImmutable;
use InvalidArgumentException;
use RuntimeException;

/** One programmed restaurant day, one public event, one shared admission quota. */
trait SuiteExperienceSales
{
    private function isSuiteProgramme(array $event): bool
    {
        return ($event['category'] ?? '') === 'suite_programme' && $event['origin_app'] === 'suite'
            && $event['event_type'] === 'perigallo_experience';
    }

    private function assertStandaloneEvent(array $event): void
    {
        if ($this->isSuiteProgramme($event)) {
            throw new RuntimeException('Gestiona las entradas y el aforo desde Experiencias Perigallo en Suite.', 409);
        }
    }

    private function suiteProgramme(string $id, bool $lock): ?array
    {
        $query = $this->pdo->prepare('SELECT * FROM events WHERE canonical_id=?' . ($lock ? ' FOR UPDATE' : ''));
        $query->execute([$this->canonicalId($id)]);
        $event = $query->fetch();
        if (!$event) return null;
        if (!$this->isSuiteProgramme($event)) {
            throw new RuntimeException('El identificador ya pertenece a otro evento de la web.', 409);
        }
        return $event;
    }

    /** A signed response can arrive after checkout released the last seat. */
    private function releasedSuiteOrder(array $order): bool
    {
        if ($order['status'] === 'paid') return false;
        $query = $this->pdo->prepare('SELECT 1 FROM ticket_order_items i JOIN events e ON i.event_id=e.id
            JOIN ticket_orders o ON o.id=i.order_id WHERE o.id=? AND e.category="suite_programme"
            AND (o.status NOT IN ("pending","payment_processing") OR o.reservation_expires_at<=NOW()) LIMIT 1');
        $query->execute([$order['id']]);
        return (bool) $query->fetchColumn();
    }

    public function suiteSales(string $id): ?array
    {
        $event = $this->suiteProgramme($id, false);
        if (!$event) return null;
        $eventId = (int) $event['id'];
        $types = $this->adminTicketTypesForEvent($eventId);
        if (count($types) !== 1) throw new RuntimeException('Revisa las entradas de la experiencia en la web.', 409);
        $metrics = $this->eventMetrics($eventId);
        $capacity = (int) $event['capacity'];
        $ticket = $types[0];
        return [
            'published' => (bool) $event['visible'] && $event['status'] === 'published',
            'slug' => $event['slug'], 'capacity' => $capacity,
            'priceCents' => (int) $ticket['price_cents'],
            'sold' => $metrics['sold'], 'reserved' => $metrics['reserved'],
            'available' => max(0, $capacity - $metrics['sold'] - $metrics['reserved']),
            'version' => hash('sha256', implode('|', [$event['updated_at'], $event['status'], $capacity, $ticket['price_cents'], $event['starts_at']])),
        ];
    }

    public function changeSuiteSales(string $id, array $data, string $key): array
    {
        $action = $data['action'] ?? '';
        if (!in_array($action, ['publish', 'pause'], true)) throw new InvalidArgumentException('Acción no válida.');
        $this->pdo->beginTransaction();
        try {
            $event = $this->suiteProgramme($id, true);
            $previous = $event ? $this->suiteSales($id) : null;
            if (($data['version'] ?? null) !== ($previous['version'] ?? null)) {
                throw new RuntimeException('La venta ha cambiado. Actualiza la ficha.', 409);
            }
            if ($action === 'pause') {
                if (!$event) throw new RuntimeException('La venta aún no se ha abierto.', 409);
                $this->pdo->prepare('UPDATE events SET visible=0,status="draft",updated_at=NOW() WHERE id=?')->execute([$event['id']]);
            } else {
                if ($previous && $previous['published']) throw new RuntimeException('Pausa la venta antes de modificarla.', 409);
                $event = $this->publishSuiteProgramme($id, $data, $event, $previous);
            }
            $this->integrationLog($id, 'suite', 'programme_'.$action, $key, 'success', '', (int) $event['id']);
            $sales = $this->suiteSales($id);
            $this->pdo->commit();
        } catch (\Throwable $error) {
            $this->pdo->rollBack();
            throw $error;
        }
        PublicEventCache::forApplication()->invalidate();
        return $sales;
    }

    private function publishSuiteProgramme(string $id, array $data, ?array $event, ?array $previous): array
    {
        require_fields($data, ['title', 'description', 'starts_at', 'ends_at', 'price_cents', 'capacity']);
        $capacity = $data['capacity'];
        $price = $data['price_cents'];
        if (!is_int($capacity) || $capacity < 1 || $capacity > 9999 || !is_int($price) || $price < 1 || $price > 9999999) {
            throw new InvalidArgumentException('Revisa el aforo y el precio de la entrada.');
        }
        foreach (['starts_at', 'ends_at'] as $field) {
            $value = (string) $data[$field];
            $date = DateTimeImmutable::createFromFormat('!Y-m-d H:i:s', $value);
            if (!$date || $date->format('Y-m-d H:i:s') !== $value) throw new InvalidArgumentException('Horario no válido.');
        }
        if ($data['starts_at'] <= now_mysql() || $data['ends_at'] <= $data['starts_at']) {
            throw new InvalidArgumentException('La venta debe abrirse antes del inicio de la experiencia.');
        }
        $title = clean_string((string) $data['title'], 150);
        $description = trim((string) $data['description']);
        $subtitle = clean_string((string) ($data['subtitle'] ?? ''), 80);
        if ($title === '' || $description === '' || mb_strlen($description) > 10000) throw new InvalidArgumentException('Revisa el nombre y la descripción.');
        if (!$event) {
            $event = $this->adminCreateEvent([
                'canonical_id' => $id, 'origin_app' => 'suite', 'event_type' => 'perigallo_experience',
                'slug' => strtr(mb_strtolower($title), array_combine(mb_str_split('áàéèíïóòúüñç'), str_split('aaeeiioouunc'))),
                'title' => $title, 'starts_at' => $data['starts_at'], 'ends_at' => $data['ends_at'],
                'location' => 'Finca La Llaguna', 'capacity' => $capacity,
                'image_url' => '/experiencias/assets/finca-la-llaguna.webp',
            ]);
            $this->adminCreateTicketType((int) $event['id'], [
                'name' => 'Entrada general', 'capacity' => $capacity, 'price_cents' => $price,
                'sale_ends_at' => $data['starts_at'], 'visible' => true, 'active' => true,
                'max_per_order' => min(10, $capacity),
            ]);
        } else {
            $committed = $previous['sold'] + $previous['reserved'];
            if ($capacity < $committed || ($committed && ($data['starts_at'] !== $event['starts_at'] || $data['ends_at'] !== $event['ends_at']))) {
                throw new RuntimeException('El aforo o el horario no son compatibles con las entradas existentes.', 409);
            }
            $this->pdo->prepare('UPDATE ticket_types SET price_cents=?,capacity=?,max_per_order=?,sale_ends_at=?,updated_at=NOW() WHERE event_id=?')
                ->execute([$price, $capacity, min(10, $capacity), $data['starts_at'], $event['id']]);
        }
        $this->pdo->prepare('UPDATE events SET category="suite_programme",title=?,subtitle=?,description=?,starts_at=?,ends_at=?,
            sale_ends_at=?,capacity=?,status="published",visible=1,publication_at=NOW(),source_updated_at=NOW(),updated_at=NOW() WHERE id=?')
            ->execute([$title, $subtitle, $description, $data['starts_at'], $data['ends_at'], $data['starts_at'], $capacity, $event['id']]);
        $this->validateEventForPublication($this->requireAdminEvent((int) $event['id']));
        return $event;
    }
}
