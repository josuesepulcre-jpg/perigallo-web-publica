<?php
declare(strict_types=1);

require __DIR__ . '/src/bootstrap.php';

use Perigallo\Ticketing\AdminAuth;
use Perigallo\Ticketing\Analytics;
use Perigallo\Ticketing\Contacts;
use Perigallo\Ticketing\Database;
use Perigallo\Ticketing\Mailer;
use Perigallo\Ticketing\PublicEventCache;
use Perigallo\Ticketing\LeadForms;
use Perigallo\Ticketing\HoldedClient;
use Perigallo\Ticketing\HoldedSyncService;
use Perigallo\Ticketing\Redsys;
use Perigallo\Ticketing\Ticketing;
use Perigallo\Ticketing\WhatsAppDeliveryService;

header('X-Frame-Options: SAMEORIGIN');
header('Referrer-Policy: strict-origin-when-cross-origin');
header('Permissions-Policy: camera=(self), geolocation=(), microphone=()');

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$path = parse_url($_SERVER['REQUEST_URI'] ?? '/api/', PHP_URL_PATH) ?: '/api/';
$path = preg_replace('#^/api#', '', $path) ?: '/';
$path = rtrim($path, '/') ?: '/';

try {
    $mailer = new Mailer();
    // Do not connect for bots, rejected requests, authentication or unknown routes.
    // Each service is created only after its route and access checks need it.
    $ticketing = static function () use ($mailer): Ticketing {
        static $instance;
        return $instance ??= new Ticketing(Database::pdo(), new Redsys(), $mailer);
    };
    $analytics = static function () use ($mailer): Analytics {
        static $instance;
        return $instance ??= new Analytics(Database::pdo(), $mailer);
    };
    $holded = static function (): HoldedSyncService {
        static $instance;
        return $instance ??= new HoldedSyncService(Database::pdo(), new HoldedClient());
    };

    if ($method === 'POST' && $path === '/gifts') {
        header('Cache-Control: private, no-store');
        if (!str_starts_with(strtolower($_SERVER['CONTENT_TYPE'] ?? ''), 'application/json') || (int)($_SERVER['CONTENT_LENGTH'] ?? 0) > 2048) {
            throw new InvalidArgumentException('Solicitud de bono inválida.');
        }
        json_response(['ok'=>true, 'payment'=>$ticketing()->startGift(read_json_body())]);
        return;
    }
    if ($method === 'GET' && in_array($path, ['/gifts/receipt','/gifts/verify','/gifts/invitation'], true)) {
        header('Cache-Control: private, no-store');
        $token = (string)($_SERVER['HTTP_X_GIFT_TOKEN'] ?? '');
        if (!preg_match('/^[0-9a-f]{64}$/D', $token)
            && !($path === '/gifts/verify' && preg_match('/^[A-F0-9]{20}$/D', $token))) {
            throw new RuntimeException('Bono no disponible.',404);
        }
        json_response(['ok'=>true, 'gift'=>$ticketing()->giftStatus($token, $path === '/gifts/receipt', $path === '/gifts/invitation')]);
        return;
    }

    if ($method === 'GET' && $path === '/reservation-receipt') {
        header('Cache-Control: private, no-store');
        header('X-Robots-Tag: noindex, nofollow');
        // The link fragment is sent in a header to keep it out of request URLs and referrers.
        $token = (string)($_SERVER['HTTP_X_RECEIPT_TOKEN'] ?? '');
        if ($token === '') throw new RuntimeException('Este justificante no está disponible.', 404);
        json_response(['ok'=>true, 'receipt'=>$ticketing()->reservationPublicReceipt($token)]);
        return;
    }

    if ($path==='/reservation-group' || $path==='/reservation-group/start') {
        header('Cache-Control: private, no-store');
        header('X-Robots-Tag: noindex, nofollow');
        $token=(string)($_SERVER['HTTP_X_GROUP_TOKEN']??'');
        if (!preg_match('/^[a-f0-9]{64}$/D',$token)) throw new RuntimeException('Este enlace de grupo no está disponible.',404);
        if ($method==='GET' && $path==='/reservation-group') {
            $key=(string)($_SERVER['HTTP_X_GROUP_REQUEST']??'');
            json_response(['ok'=>true,'group'=>$ticketing()->publicReservationGroup($token,$key)]);
        } elseif ($method==='POST' && $path==='/reservation-group/start') {
            if (!str_starts_with(strtolower($_SERVER['CONTENT_TYPE']??''),'application/json') || (int)($_SERVER['CONTENT_LENGTH']??0)>2048) {
                throw new InvalidArgumentException('Solicitud de pago inválida.');
            }
            json_response(['ok'=>true,'payment'=>$ticketing()->startReservationGroup($token,read_json_body())]);
        } else json_response(['ok'=>false,'error'=>'Método no permitido.'],405);
        return;
    }
    if ($method==='POST' && preg_match('#^/admin/orders/([0-9]+)/payment-link-delivery$#',$path,$m)) {
        header('Cache-Control: private, no-store');
        AdminAuth::requireCsrf();
        json_response(['ok'=>true,'deliveries'=>$ticketing()->adminMarkPaymentLink((int)$m[1],read_json_body(),AdminAuth::operatorName())]);
        return;
    }
    if ($method==='POST' && preg_match('#^/admin/reservations/([0-9]+)/group(/revoke)?$#',$path,$m)) {
        header('Cache-Control: private, no-store');
        AdminAuth::requireCsrf();
        json_response(['ok'=>true]+$ticketing()->adminReservationGroup((int)$m[1],read_json_body(),AdminAuth::operatorName(),!empty($m[2])));
        return;
    }
    if (preg_match('#^/reservation-payment-links/([A-Za-z0-9_-]{30,96})(/start)?$#',$path,$m)) {
        header('Cache-Control: private, no-store');
        if($method==='GET'&&empty($m[2]))json_response(['ok'=>true,'link'=>$ticketing()->reservationPublicLink($m[1])]);
        elseif($method==='POST'&&!empty($m[2]))json_response(['ok'=>true,'payment'=>$ticketing()->startReservationLink($m[1])]);
        else json_response(['ok'=>false,'error'=>'Método no permitido.'],405);
        return;
    }
    if ($method==='POST' && preg_match('#^/admin/reservations/([0-9]+)/links/([0-9]+)/reminder-sent$#',$path,$m)) {
        AdminAuth::requireCsrf();
        json_response(['ok'=>true]+$ticketing()->adminConfirmReservationReminder((int)$m[1],(int)$m[2],read_json_body(),AdminAuth::operatorName()));return;
    }
    if ($method==='POST' && preg_match('#^/admin/reservations/([0-9]+)/links/([0-9]+)/email$#',$path,$m)) {
        AdminAuth::requireCsrf();
        json_response(['ok'=>true]+$ticketing()->adminEmailReservationLink((int)$m[1],(int)$m[2],AdminAuth::operatorName()));return;
    }
    if (preg_match('#^/admin/reservations(?:/(meta|[0-9]+)(?:/(payments|refunds|links|cancel)(?:/([0-9]+)/cancel)?)?)?$#',$path,$m)) {
        AdminAuth::require();header('Cache-Control: private, no-store');
        if($method==='GET'&&($m[1]??'')==='meta') { json_response(['ok'=>true]+$ticketing()->adminReservationMeta()+['can_edit_price'=>!empty(AdminAuth::sessionPayload()['is_owner'])]);return; }
        if($method==='GET'&&!empty($m[1])&&empty($m[2])) { json_response(['ok'=>true]+$ticketing()->adminReservationDetail((int)$m[1]));return; }
        AdminAuth::requireCsrf();$data=read_json_body();$id=(int)($m[1]??0);$action=$m[2]??'';$actor=AdminAuth::operatorName();
        if($method==='POST'&&!$id)$result=$ticketing()->adminCreateReservation($data,$actor,!empty(AdminAuth::sessionPayload()['is_owner']));
        elseif($method==='PUT'&&$id&&!$action)$result=$ticketing()->adminUpdateReservation($id,$data,$actor,!empty(AdminAuth::sessionPayload()['is_owner']));
        elseif($method==='POST'&&$action==='payments')$result=$ticketing()->adminReservationPayment($id,$data,$actor);
        elseif($method==='POST'&&$action==='refunds'){AdminAuth::requireOwner();$result=$ticketing()->adminReservationPayment($id,$data,$actor,true);}
        elseif($method==='POST'&&$action==='links'&&!empty($m[3]))$result=$ticketing()->adminCancelReservationLink($id,(int)$m[3],$data,$actor,!empty(AdminAuth::sessionPayload()['is_owner']));
        elseif($method==='POST'&&$action==='links')$result=$ticketing()->adminReservationLink($id,$data,$actor);
        elseif($method==='POST'&&$action==='cancel')$result=$ticketing()->adminCancelReservation($id,$data,$actor);
        else {json_response(['ok'=>false,'error'=>'Método no permitido.'],405);return;}
        json_response(['ok'=>true]+$result,$id?200:201);return;
    }

    if (preg_match('#^/season-reservations(?:/([A-Za-z0-9_-]+)(/start-payment)?)?$#', $path, $season)) {
        header('Cache-Control: no-store');
        if((int)($_SERVER['CONTENT_LENGTH']??0)>12000){json_response(['error'=>'La solicitud es demasiado grande.'],413);return;}
        $service=new \Perigallo\Ticketing\SeasonReservations(Database::pdo(),$ticketing());
        if ($method === 'GET' && empty($season[1])) {
            $plan = $_GET['plan'] ?? null;
            if ($plan !== null && !is_string($plan)) throw new InvalidArgumentException('Elige una experiencia disponible.');
            json_response($service->catalog($plan));
        }
        elseif($method==='POST'&&empty($season[1])){ $body=read_json_body();$result=$service->create($body);$result['booking']['mode']=$body['mode'];json_response($result,201); }
        elseif($method==='GET'&&empty($season[2]))json_response(['booking'=>$service->booking($season[1])]);
        elseif($method==='POST'&&!empty($season[2]))json_response($service->payment($season[1]));
        else json_response(['error'=>'Método no permitido.'],405);
        return;
    }

    if ($method === 'GET' && $path === '/whatsapp/webhook') {
        $whatsApp = new WhatsAppDeliveryService();
        $mode = (string) ($_GET['hub_mode'] ?? '');
        $token = (string) ($_GET['hub_verify_token'] ?? '');
        $challenge = (string) ($_GET['hub_challenge'] ?? '');
        if ($mode === 'subscribe' && $challenge !== '' && $whatsApp->webhookVerifyToken() !== '' && hash_equals($whatsApp->webhookVerifyToken(), $token)) {
            header('Content-Type: text/plain; charset=utf-8');
            echo $challenge;
            return;
        }
        json_response(['ok' => false, 'error' => 'Webhook no autorizado.'], 403);
        return;
    }

    if ($method === 'POST' && $path === '/whatsapp/webhook') {
        $raw = file_get_contents('php://input') ?: '';
        $whatsApp = new WhatsAppDeliveryService();
        if (!$whatsApp->verifyWebhookSignature($raw, (string) ($_SERVER['HTTP_X_HUB_SIGNATURE_256'] ?? ''))) {
            json_response(['ok' => false, 'error' => 'Firma de webhook inválida.'], 403);
            return;
        }
        $payload = json_decode($raw, true);
        if (!is_array($payload)) {
            json_response(['ok' => false, 'error' => 'Webhook inválido.'], 400);
            return;
        }
        json_response(['ok' => true, 'updated' => $whatsApp->recordWebhookStatuses(Database::pdo(), $payload)]);
        return;
    }

    if ($method === 'POST' && $path === '/analytics/events') {
        $length = (int) ($_SERVER['CONTENT_LENGTH'] ?? 0);
        if ($length > 12000) {
            json_response(['ok' => false, 'error' => 'El lote de analítica es demasiado grande.'], 413);
            return;
        }
        if (Analytics::isBot((string) ($_SERVER['HTTP_USER_AGENT'] ?? ''))) {
            json_response(['ok' => true, 'accepted' => 0]);
            return;
        }
        json_response(['ok' => true] + $analytics()->track(read_json_body()), 202);
        return;
    }

    // Editorial archive: publication snapshots never affect ticketing state.
    if ($method === 'GET' && $path === '/experience-archive') {
        header('Cache-Control: no-store');
        json_response(['ok'=>true,'experiences'=>(new \Perigallo\Ticketing\ExperienceArchive(Database::pdo()))->list()]); return;
    }
    if (str_starts_with($path, '/admin/experience-archive')) {
        AdminAuth::require();
        header('Cache-Control: private, no-store');
        $archive = new \Perigallo\Ticketing\ExperienceArchive(Database::pdo());
        if ($method === 'GET' && $path === '/admin/experience-archive') { json_response(['ok'=>true,'experiences'=>$archive->list(true)]); return; }
        if ($method !== 'GET') AdminAuth::requireCsrf();
        if ($path !== '/admin/experience-archive/media' && (int)($_SERVER['CONTENT_LENGTH'] ?? 0)>400000) { json_response(['ok'=>false,'error'=>'La historia es demasiado extensa.'],413); return; }
        if ($method === 'POST' && $path === '/admin/experience-archive/media') { json_response(['ok'=>true,'media'=>\Perigallo\Ticketing\ArchiveMedia::upload($ticketing(),$_FILES['file'] ?? [],(string)($_POST['kind'] ?? 'image'))],201); return; }
        if ($method === 'POST' && $path === '/admin/experience-archive/sync') { json_response(['ok'=>true,'created'=>$archive->syncCompleted()]); return; }
        if ($method === 'POST' && $path === '/admin/experience-archive') { json_response(['ok'=>true,'experience'=>$archive->save(read_json_body())],201); return; }
        if (preg_match('#^/admin/experience-archive/([0-9]+)$#',$path,$a)) {
            if ($method === 'GET') { $entry=$archive->get((int)$a[1],true); json_response($entry?['ok'=>true,'experience'=>$entry]:['ok'=>false,'error'=>'Historia no encontrada.'],$entry?200:404); return; }
            if ($method === 'PUT') { json_response(['ok'=>true,'experience'=>$archive->save(read_json_body(),(int)$a[1])]); return; }
        }
        if ($method === 'POST' && preg_match('#^/admin/experience-archive/([0-9]+)/(publish|unpublish|archive|restore)$#',$path,$a)) { $body=read_json_body(); json_response(['ok'=>true,'experience'=>$archive->transition((int)$a[1],$a[2],(int)($body['revision'] ?? 0))]); return; }
    }

    if ($method === 'GET' && $path === '/events') {
        $cache = PublicEventCache::forApplication();
        $events = $cache->remember(static fn () => $ticketing()->listEvents());
        header('X-Perigallo-Events-Cache: ' . (method_exists($cache, 'status') ? $cache->status() : 'UNKNOWN'));
        json_response(['ok' => true, 'events' => $events]);
        return;
    }

    if ($method === 'GET' && preg_match('#^/events/([a-z0-9-]+)$#', $path, $m)) {
        $event = $ticketing()->getEventBySlug($m[1]);
        if (!$event) {
            json_response(['ok' => false, 'error' => 'Evento no encontrado.'], 404);
            return;
        }
        json_response(['ok' => true, 'event' => $event]);
        return;
    }

    if ($method === 'GET' && $path === '/payment-methods') {
        json_response(['ok' => true, 'methods' => (new Redsys())->availablePaymentMethods()]);
        return;
    }

    if ($method === 'POST' && $path === '/discounts/validate') {
        json_response(['ok' => true, 'discount' => $ticketing()->validateDiscount(read_json_body())]);
        return;
    }

    if ($method === 'POST' && $path === '/orders') {
        $result = $ticketing()->createOrder(read_json_body());
        json_response(['ok' => true] + $result, 201);
        return;
    }

    if ($method === 'GET' && $path === '/formulario/settings') {
        $leadForms = new LeadForms(Database::pdo(), $mailer);
        json_response(['ok' => true, 'settings' => $leadForms->publicSettings()]);
        return;
    }

    if ($method === 'POST' && $path === '/formulario') {
        if ((int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > 150000) {
            json_response(['ok' => false, 'error' => 'La solicitud es demasiado extensa. Reduce el contenido e inténtalo de nuevo.'], 413);
            return;
        }
        $leadForms = new LeadForms(Database::pdo(), $mailer);
        json_response(['ok' => true, 'request' => $leadForms->submit(read_json_body(), client_ip())], 201);
        return;
    }

    if ($method === 'POST' && $path === '/orders/recover') {
        json_response(['ok' => true] + $ticketing()->requestOrderAccessRecovery(read_json_body()));
        return;
    }

    if ($method === 'GET' && preg_match('#^/orders/access/([A-Za-z0-9_-]+)$#', $path, $m)) {
        $order = $ticketing()->getOrderByAccessLink($m[1]);
        if (!$order) {
            json_response(['ok' => false, 'error' => 'Este enlace ya no está disponible. Solicita uno nuevo para acceder a tus entradas.'], 404);
            return;
        }
        json_response(['ok' => true, 'order' => $order]);
        return;
    }

    if ($method === 'GET' && preg_match('#^/orders/([A-Za-z0-9_-]+)$#', $path, $m)) {
        $order = $ticketing()->getOrderByToken($m[1]);
        if (!$order) {
            json_response(['ok' => false, 'error' => 'Pedido no encontrado.'], 404);
            return;
        }
        json_response(['ok' => true, 'order' => $order]);
        return;
    }

    if ($method === 'POST' && preg_match('#^/orders/([A-Za-z0-9_-]+)/start-card-payment$#', $path, $m)) {
        json_response(['ok' => true, 'payment' => $ticketing()->startManualCardPayment($m[1])]);
        return;
    }

    if ($method === 'GET' && preg_match('#^/orders/([A-Za-z0-9_-]+)/invoice$#', $path, $m)) {
        $invoice = $ticketing()->invoicePdfByToken($m[1]);
        if (!$invoice) {
            json_response(['ok' => false, 'error' => 'La factura todavía no está disponible.'], 404);
            return;
        }
        header('Content-Type: application/pdf');
        header('Content-Disposition: attachment; filename="' . $invoice['filename'] . '"');
        header('Content-Length: ' . strlen($invoice['content']));
        header('Cache-Control: private, no-store');
        echo $invoice['content'];
        return;
    }

    if ($method === 'GET' && preg_match('#^/orders/tickets/([A-Za-z0-9_-]+)$#', $path, $m)) {
        $document = $ticketing()->ticketPdfByToken($m[1]);
        if (!$document) {
            json_response(['ok' => false, 'error' => 'Las entradas todavía no están disponibles.'], 404);
            return;
        }
        header('Content-Type: ' . ($document['content_type'] ?: 'application/pdf'));
        header('Content-Disposition: inline; filename="' . $document['filename'] . '"');
        header('Content-Length: ' . strlen($document['content']));
        header('Cache-Control: private, no-store');
        echo $document['content'];
        return;
    }

    if ($method === 'POST' && preg_match('#^/orders/([A-Za-z0-9_-]+)/resend-email$#', $path, $m)) {
        json_response(['ok' => true] + $ticketing()->resendOrderEmail($m[1]));
        return;
    }

    if ($method === 'POST' && preg_match('#^/orders/([A-Za-z0-9_-]+)/resend-whatsapp$#', $path, $m)) {
        json_response(['ok' => true] + $ticketing()->resendOrderWhatsApp($m[1]));
        return;
    }

    if ($method === 'POST' && $path === '/redsys/notification') {
        $notification = $_POST;
        if (!$notification) {
            parse_str((string) file_get_contents('php://input'), $notification);
        }
        error_log('Perigallo Redsys notification received: remote=' . client_ip() . ' keys=' . implode(',', array_keys($notification)));
        $result = $ticketing()->processRedsysNotification($notification);
        json_response($result);
        return;
    }

    // API privada de Suite. Nunca se expone al navegador ni comparte la base de datos.
    if (str_starts_with($path, '/internal/')) {
        require_suite_service();
        $sourceApp = 'suite';
        $idempotencyKey = (string) ($_SERVER['HTTP_X_IDEMPOTENCY_KEY'] ?? '');

        if (in_array($method, ['GET', 'POST'], true) && preg_match('#^/internal/experiences/([a-f0-9-]{36})/suite-sales$#i', $path, $m)) {
            header('Cache-Control: private, no-store');
            $sales = $method === 'GET' ? $ticketing()->suiteSales($m[1]) : $ticketing()->changeSuiteSales($m[1], read_json_body(), $idempotencyKey);
            json_response(['ok' => true, 'sales' => $sales]);
            return;
        }

        if ($method === 'GET' && $path === '/internal/experiences') {
            $type = isset($_GET['type']) ? (string) $_GET['type'] : null;
            json_response(['ok' => true, 'experiences' => $ticketing()->integrationListExperiences($type)]);
            return;
        }

        if ($method === 'POST' && $path === '/internal/experiences') {
            json_response(['ok' => true, 'experience' => $ticketing()->integrationCreateExperience(read_json_body(), $sourceApp, $idempotencyKey)], 201);
            return;
        }

        if (preg_match('#^/internal/experiences/([a-f0-9-]{36})$#i', $path, $m)) {
            if ($method === 'GET') {
                $experience = $ticketing()->integrationGetExperience($m[1]);
                if (!$experience) {
                    json_response(['ok' => false, 'error' => 'Experiencia no encontrada.'], 404);
                    return;
                }
                json_response(['ok' => true, 'experience' => $experience]);
                return;
            }
            if ($method === 'PATCH') {
                json_response(['ok' => true, 'experience' => $ticketing()->integrationUpdateExperience($m[1], read_json_body(), $sourceApp, $idempotencyKey)]);
                return;
            }
        }

        if ($method === 'POST' && preg_match('#^/internal/experiences/([a-f0-9-]{36})/(publish|unpublish)$#i', $path, $m)) {
            json_response(['ok' => true, 'experience' => $ticketing()->integrationSetPublication($m[1], $m[2] === 'publish', $sourceApp, $idempotencyKey)]);
            return;
        }

        if ($method === 'GET' && preg_match('#^/internal/experiences/([a-f0-9-]{36})/sales-summary$#i', $path, $m)) {
            json_response(['ok' => true, 'summary' => $ticketing()->integrationSalesSummary($m[1])]);
            return;
        }

        if ($method === 'GET' && preg_match('#^/internal/experiences/([a-f0-9-]{36})/orders$#i', $path, $m)) {
            json_response(['ok' => true, 'orders' => $ticketing()->integrationOrders($m[1])]);
            return;
        }

        if ($method === 'POST' && preg_match('#^/internal/experiences/([a-f0-9-]{36})/ticket-types$#i', $path, $m)) {
            json_response(['ok' => true, 'ticket_type' => $ticketing()->integrationCreateTicketType($m[1], read_json_body(), $sourceApp, $idempotencyKey)], 201);
            return;
        }

        if ($method === 'PATCH' && preg_match('#^/internal/experiences/([a-f0-9-]{36})/ticket-types/([0-9]+)$#i', $path, $m)) {
            json_response(['ok' => true, 'ticket_type' => $ticketing()->integrationUpdateTicketType($m[1], (int) $m[2], read_json_body(), $sourceApp, $idempotencyKey)]);
            return;
        }

        if ($method === 'DELETE' && preg_match('#^/internal/experiences/([a-f0-9-]{36})/ticket-types/([0-9]+)$#i', $path, $m)) {
            json_response(['ok' => true] + $ticketing()->integrationArchiveTicketType($m[1], (int) $m[2], $sourceApp, $idempotencyKey));
            return;
        }

        json_response(['ok' => false, 'error' => 'Endpoint interno no encontrado.'], 404);
        return;
    }

    if ($method === 'GET' && $path === '/admin/session') {
        json_response(['ok' => true] + AdminAuth::sessionPayload());
        return;
    }

    if ($method === 'POST' && $path === '/admin/login') {
        $data = read_json_body();
        require_fields($data, ['username', 'password']);
        if (!AdminAuth::login((string) $data['username'], (string) $data['password'])) {
            json_response(['ok' => false, 'error' => 'Credenciales invalidas.'], 401);
            return;
        }
        json_response(['ok' => true] + AdminAuth::sessionPayload());
        return;
    }

    if ($method === 'POST' && $path === '/admin/logout') {
        AdminAuth::logout();
        json_response(['ok' => true]);
        return;
    }

    if ($method === 'GET' && $path === '/admin/summary') {
        AdminAuth::require();
        json_response(['ok' => true, 'summary' => $ticketing()->adminSummary()]);
        return;
    }

    if ($method === 'GET' && $path === '/admin/analytics') {
        AdminAuth::require();
        json_response(['ok' => true, 'analytics' => $analytics()->dashboard($_GET)]);
        return;
    }

    if ($method === 'GET' && $path === '/admin/analytics/settings') {
        AdminAuth::require();
        json_response(['ok' => true, 'settings' => $analytics()->settings()]);
        return;
    }

    if ($method === 'PUT' && $path === '/admin/analytics/settings') {
        AdminAuth::requireOwner();
        json_response(['ok' => true, 'settings' => $analytics()->saveSettings(read_json_body())]);
        return;
    }

    if ($method === 'POST' && $path === '/admin/analytics/send-test-report') {
        AdminAuth::requireOwner();
        json_response(['ok' => true, 'report' => $analytics()->sendTestReport()]);
        return;
    }

    if ($method === 'GET' && $path === '/admin/orders') {
        AdminAuth::require();
        $eventId = isset($_GET['event']) ? filter_var($_GET['event'], FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]) : null;
        if ($eventId === false) throw new InvalidArgumentException('Selecciona un evento válido.');
        json_response(['ok' => true, 'orders' => $ticketing()->adminOrders(200, $eventId)]);
        return;
    }

    if ($method === 'GET' && $path === '/admin/contactos') {
        AdminAuth::require();
        json_response(['ok' => true, 'contacts' => (new Contacts(Database::pdo()))->list($_GET)]);
        return;
    }

    if ($method === 'GET' && $path === '/admin/contactos/export') {
        AdminAuth::require();
        $rows = (new Contacts(Database::pdo()))->list($_GET);
        header('Content-Type: text/csv; charset=UTF-8');
        header('Content-Disposition: attachment; filename="perigallo-contactos.csv"');
        echo "\xEF\xBB\xBF";
        $output = fopen('php://output', 'wb');
        fputcsv($output, ['Nombre', 'Email', 'Teléfono', 'Origen inicial', 'Fecha alta', 'Última actualización', 'Email marketing', 'WhatsApp marketing', 'Última actividad']);
        foreach ($rows as $row) {
            fputcsv($output, [$row['full_name'], $row['email'], $row['phone'], $row['initial_source'], $row['created_at'], $row['updated_at'], $row['email_marketing'] ?: 'sin_informacion', $row['whatsapp_marketing'] ?: 'sin_informacion', $row['last_purchase_at']]);
        }
        fclose($output);
        exit;
    }

    if ($method === 'GET' && preg_match('#^/admin/contactos/([0-9]+)$#', $path, $m)) {
        AdminAuth::require();
        json_response(['ok' => true] + (new Contacts(Database::pdo()))->detail((int) $m[1]));
        return;
    }

    if ($method === 'POST' && preg_match('#^/admin/contactos/([0-9]+)/(email|whatsapp)/revocar$#', $path, $m)) {
        AdminAuth::requireCsrf();
        (new Contacts(Database::pdo()))->revoke((int) $m[1], $m[2], AdminAuth::operatorName());
        json_response(['ok' => true]);
        return;
    }

    if ($method === 'POST' && $path === '/admin/contactos/backfill') {
        AdminAuth::requireOwner();
        json_response(['ok' => true, 'backfill' => (new Contacts(Database::pdo()))->backfill()]);
        return;
    }

    if ($method === 'GET' && $path === '/admin/whatsapp/template-status') {
        AdminAuth::require();
        json_response(['ok' => true, 'template' => (new WhatsAppDeliveryService())->templateStatus()]);
        return;
    }

    if ($method === 'GET' && $path === '/admin/cash-orders/meta') {
        AdminAuth::require();
        json_response(['ok' => true] + $ticketing()->adminCashOrderMeta());
        return;
    }

    if ($method === 'POST' && $path === '/admin/cash-orders') {
        AdminAuth::requireCsrf();
        json_response(['ok' => true] + $ticketing()->adminCreateCashOrder(read_json_body(), AdminAuth::operatorName()), 201);
        return;
    }

    if ($method === 'GET' && $path === '/admin/holded/health') {
        AdminAuth::requireOwnerSession();
        json_response(['ok' => true, 'holded' => $holded()->health()]);
        return;
    }

    if ($method === 'GET' && $path === '/admin/formulario/settings') {
        AdminAuth::require();
        $leadForms = new LeadForms(Database::pdo(), $mailer);
        json_response(['ok' => true, 'settings' => $leadForms->adminSettings()]);
        return;
    }

    if ($method === 'PUT' && $path === '/admin/formulario/settings') {
        AdminAuth::requireCsrf();
        $leadForms = new LeadForms(Database::pdo(), $mailer);
        json_response(['ok' => true, 'settings' => $leadForms->saveSettings(read_json_body())]);
        return;
    }

    if ($method === 'GET' && $path === '/admin/formulario/solicitudes') {
        AdminAuth::require();
        $leadForms = new LeadForms(Database::pdo(), $mailer);
        json_response(['ok' => true, 'requests' => $leadForms->adminRequests($_GET)]);
        return;
    }

    if ($method === 'GET' && preg_match('#^/admin/formulario/solicitudes/([0-9]+)$#', $path, $m)) {
        AdminAuth::require();
        $leadForms = new LeadForms(Database::pdo(), $mailer);
        json_response(['ok' => true, 'request' => $leadForms->adminRequest((int) $m[1])]);
        return;
    }

    if ($method === 'PUT' && preg_match('#^/admin/formulario/solicitudes/([0-9]+)/estado$#', $path, $m)) {
        AdminAuth::requireCsrf();
        $data = read_json_body();
        $leadForms = new LeadForms(Database::pdo(), $mailer);
        json_response(['ok' => true, 'request' => $leadForms->updateStatus((int) $m[1], (string) ($data['status'] ?? ''))]);
        return;
    }

    if ($method === 'GET' && preg_match('#^/admin/orders/([0-9]+)/attendees$#', $path, $m)) {
        AdminAuth::require();
        json_response(['ok' => true] + $ticketing()->adminOrderAttendees((int) $m[1]));
        return;
    }

    if ($method === 'PUT' && preg_match('#^/admin/orders/([0-9]+)/contact$#', $path, $m)) {
        AdminAuth::requireCsrf();
        json_response(['ok' => true, 'order' => $ticketing()->adminUpdateOrderContact((int) $m[1], read_json_body(), AdminAuth::operatorName())]);
        return;
    }

    if ($method === 'GET' && $path === '/admin/discount-codes/meta') {
        AdminAuth::require();
        json_response(['ok' => true] + $ticketing()->adminDiscountCodeMeta());
        return;
    }

    if ($method === 'GET' && $path === '/admin/discount-codes') {
        AdminAuth::require();
        json_response(['ok' => true, 'discount_codes' => $ticketing()->adminDiscountCodes($_GET)]);
        return;
    }

    if ($method === 'POST' && $path === '/admin/discount-codes') {
        AdminAuth::requireCsrf();
        json_response(['ok' => true, 'discount_code' => $ticketing()->adminSaveDiscountCode(read_json_body(), AdminAuth::operatorName())], 201);
        return;
    }

    if ($method === 'GET' && preg_match('#^/admin/discount-codes/([0-9]+)$#', $path, $m)) {
        AdminAuth::require();
        json_response(['ok' => true, 'discount_code' => $ticketing()->adminDiscountCode((int) $m[1])]);
        return;
    }

    if ($method === 'PUT' && preg_match('#^/admin/discount-codes/([0-9]+)$#', $path, $m)) {
        AdminAuth::requireCsrf();
        json_response(['ok' => true, 'discount_code' => $ticketing()->adminSaveDiscountCode(read_json_body(), AdminAuth::operatorName(), (int) $m[1])]);
        return;
    }

    if ($method === 'POST' && preg_match('#^/admin/discount-codes/([0-9]+)/duplicate$#', $path, $m)) {
        AdminAuth::requireCsrf();
        json_response(['ok' => true, 'discount_code' => $ticketing()->adminDuplicateDiscountCode((int) $m[1], AdminAuth::operatorName())], 201);
        return;
    }

    if ($method === 'POST' && preg_match('#^/admin/discount-codes/([0-9]+)/archive$#', $path, $m)) {
        AdminAuth::requireCsrf();
        json_response(['ok' => true, 'discount_code' => $ticketing()->adminArchiveDiscountCode((int) $m[1], AdminAuth::operatorName())]);
        return;
    }

    if ($method === 'DELETE' && preg_match('#^/admin/discount-codes/([0-9]+)$#', $path, $m)) {
        AdminAuth::requireCsrf();
        json_response(['ok' => true] + $ticketing()->adminDeleteUnusedDiscountCode((int) $m[1], AdminAuth::operatorName()));
        return;
    }

    if ($method === 'GET' && preg_match('#^/admin/discount-codes/([0-9]+)/history$#', $path, $m)) {
        AdminAuth::require();
        json_response(['ok' => true, 'usages' => $ticketing()->adminDiscountCodeHistory((int) $m[1])]);
        return;
    }

    if ($method === 'POST' && preg_match('#^/admin/orders/([0-9]+)/cancel$#', $path, $m)) {
        AdminAuth::requireCsrf();
        $data = read_json_body();
        json_response(['ok' => true, 'order' => $ticketing()->adminCancelOrder((int) $m[1], AdminAuth::operatorName(), (string) ($data['reason'] ?? ''))]);
        return;
    }

    if ($method === 'POST' && preg_match('#^/admin/orders/([0-9]+)/record-refund$#', $path, $m)) {
        AdminAuth::requireCsrf();
        $data = read_json_body();
        if (empty($data['confirmed'])) {
            throw new InvalidArgumentException('Confirma que el abono se ha realizado fuera de esta aplicación.');
        }
        json_response(['ok' => true, 'order' => $ticketing()->adminRecordRefund((int) $m[1], AdminAuth::operatorName(), (string) ($data['reason'] ?? ''))]);
        return;
    }

    if ($method === 'POST' && preg_match('#^/admin/orders/([0-9]+)/confirm-door$#', $path, $m)) {
        AdminAuth::requireCsrf();
        json_response(['ok' => true, 'order' => $ticketing()->adminConfirmDoorPayment((int) $m[1], AdminAuth::operatorName())]);
        return;
    }

    if ($method === 'POST' && preg_match('#^/admin/orders/([0-9]+)/cash-payment$#', $path, $m)) {
        AdminAuth::requireCsrf();
        json_response(['ok' => true, 'order' => $ticketing()->adminRecordCashPayment((int) $m[1], read_json_body(), AdminAuth::operatorName())]);
        return;
    }

    if ($method === 'POST' && preg_match('#^/admin/orders/([0-9]+)/send-cash$#', $path, $m)) {
        AdminAuth::requireCsrf();
        json_response(['ok' => true, 'order' => $ticketing()->adminSendCashOrder((int) $m[1], AdminAuth::operatorName())]);
        return;
    }

    if ($method === 'POST' && preg_match('#^/admin/orders/([0-9]+)/delivery/(email|whatsapp)/retry$#', $path, $m)) {
        AdminAuth::requireCsrf();
        json_response(['ok' => true, 'delivery' => $ticketing()->adminRetryDelivery((int) $m[1], $m[2], AdminAuth::operatorName())]);
        return;
    }

    if ($method === 'POST' && preg_match('#^/admin/orders/([0-9]+)/delivery/email/confirm$#', $path, $m)) {
        AdminAuth::requireCsrf();
        json_response(['ok' => true, 'order' => $ticketing()->adminConfirmEmailDelivered((int) $m[1], AdminAuth::operatorName())]);
        return;
    }

    if ($method === 'POST' && preg_match('#^/admin/orders/([0-9]+)/holded/retry$#', $path, $m)) {
        AdminAuth::requireOwner();
        $body = read_json_body();
        json_response(['ok' => true, 'holded' => $holded()->retry((int) $m[1], !empty($body['confirm_no_external_document']))]);
        return;
    }

    if ($method === 'POST' && $path === '/admin/holded/requeue-recoverable') {
        AdminAuth::requireOwner();
        $body = read_json_body();
        $limit = isset($body['limit']) ? (int) $body['limit'] : 100;
        json_response(['ok' => true, 'holded' => $holded()->requeueRecoverableOrders($limit, !empty($body['apply']))]);
        return;
    }

    if ($method === 'DELETE' && preg_match('#^/admin/orders/([0-9]+)/test$#', $path, $m)) {
        AdminAuth::requireOwner();
        $ticketing()->adminPurgeTestOrder((int) $m[1], AdminAuth::operatorName());
        json_response(['ok' => true]);
        return;
    }

    if ($method === 'GET' && $path === '/admin/users') {
        AdminAuth::requireOwnerSession();
        json_response(['ok' => true, 'users' => AdminAuth::listManagedUsers()]);
        return;
    }

    if ($method === 'POST' && $path === '/admin/users') {
        AdminAuth::requireOwner();
        json_response(['ok' => true, 'user' => AdminAuth::createManagedUser(read_json_body())], 201);
        return;
    }

    if ($method === 'PUT' && preg_match('#^/admin/users/([0-9]+)$#', $path, $m)) {
        AdminAuth::requireOwner();
        json_response(['ok' => true, 'user' => AdminAuth::updateManagedUser((int) $m[1], read_json_body())]);
        return;
    }

    if ($method === 'POST' && preg_match('#^/admin/users/([0-9]+)/password$#', $path, $m)) {
        AdminAuth::requireOwner();
        $data = read_json_body();
        AdminAuth::updateManagedUserPassword((int) $m[1], (string) ($data['password'] ?? ''));
        json_response(['ok' => true]);
        return;
    }

    if ($method === 'POST' && preg_match('#^/admin/events/([0-9]+)/test-orders$#', $path, $m)) {
        AdminAuth::requireCsrf();
        json_response(['ok' => true] + $ticketing()->createTestOrder((int) $m[1], read_json_body()), 201);
        return;
    }

    if ($method === 'POST' && preg_match('#^/admin/events/([0-9]+)/discounts/validate$#', $path, $m)) {
        AdminAuth::requireCsrf();
        json_response(['ok' => true, 'discount' => $ticketing()->validateTestDiscount((int) $m[1], read_json_body())]);
        return;
    }

    if ($method === 'GET' && $path === '/admin/calendar/suite-events') {
        AdminAuth::require();
        header('Cache-Control: private, no-store');
        json_response(['ok' => true] + \Perigallo\Ticketing\SuiteCalendar::forApplication()->read());
        return;
    }

    if ($method === 'GET' && $path === '/admin/events') {
        AdminAuth::requireAccess();
        json_response(['ok' => true, 'events' => $ticketing()->adminListEvents()]);
        return;
    }

    if ($method === 'GET' && preg_match('#^/admin/events/([0-9]+)$#', $path, $m)) {
        AdminAuth::require();
        $event = $ticketing()->adminGetEvent((int) $m[1]);
        if (!$event) {
            json_response(['ok' => false, 'error' => 'Evento no encontrado.'], 404);
            return;
        }
        json_response(['ok' => true, 'event' => $event]);
        return;
    }

    if ($method === 'GET' && preg_match('#^/admin/events/([0-9]+)/preview$#', $path, $m)) {
        AdminAuth::require();
        $event = $ticketing()->adminGetEvent((int) $m[1]);
        if (!$event) {
            json_response(['ok' => false, 'error' => 'Evento no encontrado.'], 404);
            return;
        }
        json_response(['ok' => true, 'event' => $event]);
        return;
    }

    if ($method === 'POST' && $path === '/admin/events') {
        AdminAuth::requireCsrf();
        json_response(['ok' => true, 'event' => $ticketing()->adminCreateEvent(read_json_body())], 201);
        return;
    }

    if ($method === 'POST' && $path === '/admin/media') {
        AdminAuth::requireCsrf();
        // Cuando post_max_size se supera, PHP descarta $_FILES antes de llegar
        // a adminUploadImage. Devolvemos 413 en vez de un 500 genérico.
        if (!isset($_FILES['file']) && (int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > 0) {
            json_response(['ok' => false, 'error' => 'El archivo supera el límite del servidor. Configura upload_max_filesize y post_max_size en al menos 64M en Plesk.'], 413);
            return;
        }
        json_response(['ok' => true, 'media' => $ticketing()->adminUploadImage($_FILES['file'] ?? [], (string) ($_POST['kind'] ?? 'image'))], 201);
        return;
    }

    if ($method === 'PUT' && preg_match('#^/admin/events/([0-9]+)$#', $path, $m)) {
        AdminAuth::requireCsrf();
        json_response(['ok' => true, 'event' => $ticketing()->adminUpdateEvent((int) $m[1], read_json_body())]);
        return;
    }

    if ($method === 'PATCH' && preg_match('#^/admin/events/([0-9]+)/public-information$#', $path, $m)) {
        AdminAuth::requireCsrf();
        $event = $ticketing()->adminUpdatePublicInformation((int) $m[1], read_json_body());
        json_response(['ok' => true, 'event' => $event, 'public_information' => [
            'included_text' => $event['included_text'] ?? '',
            'access_conditions' => $event['access_conditions'] ?? '',
            'minor_policy' => $event['minor_policy'] ?? '',
            'refund_policy' => $event['refund_policy'] ?? '',
            'faq' => $event['faq'] ?? [],
            'contact_info' => $event['contact_info'] ?? '',
            'recommendations' => $event['recommendations'] ?? '',
            'dress_code' => $event['dress_code'] ?? '',
            'accessibility_info' => $event['accessibility_info'] ?? '',
        ]]);
        return;
    }

    if ($method === 'POST' && preg_match('#^/admin/events/([0-9]+)/(publish|unpublish)$#', $path, $m)) {
        AdminAuth::requireCsrf();
        json_response(['ok' => true, 'event' => $ticketing()->adminSetEventPublication((int) $m[1], $m[2] === 'publish')]);
        return;
    }

    if ($method === 'POST' && preg_match('#^/admin/events/([0-9]+)/duplicate$#', $path, $m)) {
        AdminAuth::requireCsrf();
        json_response(['ok' => true, 'event' => $ticketing()->adminDuplicateEvent((int) $m[1])], 201);
        return;
    }

    if ($method === 'POST' && preg_match('#^/admin/events/([0-9]+)/(archive|restore)$#', $path, $m)) {
        AdminAuth::requireCsrf();
        json_response(['ok' => true, 'event' => $ticketing()->adminSetEventArchived((int) $m[1], $m[2] === 'archive')]);
        return;
    }

    if ($method === 'DELETE' && preg_match('#^/admin/events/([0-9]+)$#', $path, $m)) {
        AdminAuth::requireOwner();
        json_response(['ok' => true] + $ticketing()->adminDeleteEvent((int) $m[1], AdminAuth::operatorName()));
        return;
    }

    if ($method === 'POST' && preg_match('#^/admin/events/([0-9]+)/ticket-types$#', $path, $m)) {
        AdminAuth::requireCsrf();
        json_response(['ok' => true, 'ticket_type' => $ticketing()->adminCreateTicketType((int) $m[1], read_json_body())], 201);
        return;
    }

    if ($method === 'PUT' && preg_match('#^/admin/events/([0-9]+)/ticket-types/([0-9]+)$#', $path, $m)) {
        AdminAuth::requireCsrf();
        json_response(['ok' => true, 'ticket_type' => $ticketing()->adminUpdateTicketType((int) $m[1], (int) $m[2], read_json_body())]);
        return;
    }

    if ($method === 'POST' && preg_match('#^/admin/events/([0-9]+)/ticket-types/([0-9]+)/duplicate$#', $path, $m)) {
        AdminAuth::requireCsrf();
        json_response(['ok' => true, 'ticket_type' => $ticketing()->adminDuplicateTicketType((int) $m[1], (int) $m[2])], 201);
        return;
    }

    if ($method === 'POST' && preg_match('#^/admin/events/([0-9]+)/ticket-types/reorder$#', $path, $m)) {
        AdminAuth::requireCsrf();
        $data = read_json_body();
        json_response(['ok' => true, 'ticket_types' => $ticketing()->adminReorderTicketTypes((int) $m[1], is_array($data['ids'] ?? null) ? $data['ids'] : [])]);
        return;
    }

    if ($method === 'DELETE' && preg_match('#^/admin/events/([0-9]+)/ticket-types/([0-9]+)$#', $path, $m)) {
        AdminAuth::requireCsrf();
        json_response(['ok' => true] + $ticketing()->adminArchiveOrDeleteTicketType((int) $m[1], (int) $m[2]));
        return;
    }

    if ($method === 'POST' && $path === '/admin/tickets/scan') {
        AdminAuth::requireAccessCsrf();
        json_response(['ok' => true] + $ticketing()->scanTicket(read_json_body()));
        return;
    }

    if ($method === 'POST' && $path === '/admin/tickets/access-preview') {
        AdminAuth::requireAccessCsrf();
        json_response(['ok' => true] + $ticketing()->previewTicketAccess(read_json_body()));
        return;
    }

    if ($method === 'POST' && $path === '/admin/tickets/access-movement') {
        AdminAuth::requireAccessCsrf();
        json_response(['ok' => true] + $ticketing()->registerAccessMovement(read_json_body()));
        return;
    }

    if ($method === 'GET' && preg_match('#^/admin/events/([0-9]+)/attendees/print-list$#', $path, $m)) {
        AdminAuth::require();
        json_response(['ok' => true] + $ticketing()->adminEventAttendees((int) $m[1], true));
        return;
    }

    if ($method === 'GET' && preg_match('#^/admin/events/([0-9]+)/payments/print-list$#', $path, $m)) {
        AdminAuth::require();
        json_response(['ok' => true] + $ticketing()->adminEventPaymentReport((int) $m[1]));
        return;
    }

    if ($method === 'GET' && preg_match('#^/admin/events/([0-9]+)/attendees$#', $path, $m)) {
        AdminAuth::requireAccess();
        json_response(['ok' => true] + $ticketing()->adminEventAttendees((int) $m[1]));
        return;
    }

    if ($method === 'POST' && preg_match('#^/admin/events/([0-9]+)/tickets/([^/]+)/revert$#', $path, $m)) {
        AdminAuth::requireCsrf();
        $data = read_json_body();
        json_response(['ok' => true] + $ticketing()->reverseTicketCheckIn((int) $m[1], rawurldecode($m[2]), (string) ($data['reason'] ?? '')));
        return;
    }

    json_response(['ok' => false, 'error' => 'Endpoint no encontrado.'], 404);
} catch (InvalidArgumentException $e) {
    json_response(['ok' => false, 'error' => $e->getMessage()], 422);
} catch (PDOException $e) {
    if (Database::isConnectionLimit($e)) {
        // A transient infrastructure error must never be presented as a declined
        // payment. Do not retry writes here: Redsys/clients control redelivery.
        error_log('Perigallo database connection limit reached.');
        header('Retry-After: 15');
        json_response(['ok' => false, 'error' => 'El servicio está temporalmente ocupado. Espera unos segundos antes de comprobar el estado. Si ya has pagado, no repitas el pago.'], 503);
        return;
    }
    error_log('Perigallo database operation failed. SQLSTATE: ' . (string) $e->getCode());
    json_response(['ok' => false, 'error' => 'No se pudo procesar la solicitud.'], 500);
} catch (RuntimeException $e) {
    if (in_array($e->getCode(), [403, 404, 409, 410, 422, 429, 503], true)) {
        if ($e->getCode() === 503) header('Retry-After: 15');
        json_response(['ok' => false, 'error' => $e->getMessage()], $e->getCode());
        return;
    }
    $isRedsysNotification = $method === 'POST' && $path === '/redsys/notification';
    error_log(($isRedsysNotification ? 'Perigallo Redsys notification rejected: ' : 'Perigallo ticketing API error: ') . $e->getMessage());
    if ($isRedsysNotification) {
        json_response(['ok' => false, 'error' => 'Notificacion de pago rechazada.'], 400);
        return;
    }
    $isProd = env_value('APP_ENV', 'production') === 'production';
    json_response(['ok' => false, 'error' => $isProd ? 'No se pudo procesar la solicitud.' : $e->getMessage()], 500);
} catch (Throwable $e) {
    error_log('Perigallo ticketing API error: ' . $e->getMessage());
    $isProd = env_value('APP_ENV', 'production') === 'production';
    json_response([
        'ok' => false,
        'error' => $isProd ? 'No se pudo procesar la solicitud.' : $e->getMessage(),
    ], 500);
}
