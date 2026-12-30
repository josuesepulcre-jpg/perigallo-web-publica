# Reservas manuales y cobros parciales

En Administración → Reservas y ventas, «Nueva reserva» crea una reserva sin pago. La ficha contiene cliente, evento, tarifa, plazas, total, cobrado, pendiente, pagos, enlaces y actividad. La pestaña Reservas y el filtro económico permiten localizarla. El estado de ocupación es independiente del estado del dinero.

Se reutilizan `ticket_orders`, `ticket_order_items`, el aforo y las entradas existentes. El nuevo canal `reservation` distingue estas fichas de la venta web, efectivo y enlaces manuales anteriores, que mantienen sus flujos. No se crea un inventario paralelo. Las reservas confirmadas asignan plazas aunque no se hayan cobrado; las temporales usan su fecha límite. El QR de las nuevas reservas se habilita al completar el total. Aumentar plazas deja el nuevo saldo pendiente y solo añade los QR que falten al completarlo; reducirlas cancela los sobrantes no utilizados. Se conservan pagos e historial.

## Hora de la reserva y pagos en efectivo

La migración 036 añade dos campos opcionales. Hay que aplicarla antes de activar la nueva versión. Las reservas y los pagos anteriores conservan sus datos.

La hora de la reserva se indica al crear o editar la ficha. Se guarda como hora local del evento, en formato de 24 horas. Dejarla en blanco la borra. Si una aplicación anterior omite el campo al editar, se conserva la hora existente. La fecha límite de pago se gestiona por separado.

En «Registrar pago manual», al elegir efectivo se puede mantener «Pago en efectivo» o indicar «Señal» o «Adelanto». El concepto identifica ese movimiento en el historial, el justificante y el mensaje de WhatsApp que prepara el operador. Los tres se descuentan del saldo del mismo modo. El envío del justificante sigue siendo manual.

## Cobros y enlaces

Registrar pago manual admite efectivo, tarjeta presencial, transferencia y otros métodos. Tarjeta presencial registra un cobro ya efectuado en un TPV externo; no ejecuta cargos. Fecha, referencia, notas y operador quedan registrados. Solo la cuenta propietaria puede modificar precios o registrar devoluciones. Una devolución exige confirmar que ya se ha realizado fuera de esta aplicación. Cancelar una reserva libera sus plazas y no devuelve dinero automáticamente.

Cada enlace permite solicitar parte o todo el saldo y se puede copiar para enviarlo manualmente. La página nueva `/entradas/pago-reserva/` prepara el mismo formulario firmado de Redsys existente. Abrirla o volver de la pasarela no registra dinero. El callback compartido verifica firma, versión, comercio, moneda, terminal, operación, entorno y el importe de ese intento antes de añadir el pago. Los datos de tarjetas no se guardan en el registro de la nueva notificación.

Las solicitudes nuevas sin fecha límite se pueden abrir hasta que se pague el importe solicitado. Si se fija un vencimiento o la propia reserva tiene fecha límite, se aplica la primera de las dos fechas. La caducidad impide iniciar un pago, pero las confirmaciones bancarias de intentos anteriores se siguen procesando.

En los enlaces individuales y de grupo, cada intento genera un único formulario firmado. Si el cliente vuelve de la pasarela o abre otra pestaña, la web consulta el estado. Un segundo inicio del mismo intento devuelve HTTP 409, sin reenviar el pedido a Redsys (SIS0051). La falta de respuesta, un error técnico o un reintento que todavía ofrece el banco mantienen el importe retenido. Si la espera se alarga, consultar el número de pedido de Redsys en el portal del TPV. El saldo pendiente en Perigallo por sí solo no descarta un cargo.

Tras una denegación definitiva o una cancelación del titular confirmadas por notificación firmada, el cliente puede volver a pagar desde el enlace. El siguiente intento usa un nuevo número de pedido y conserva el anterior para conciliación. En el enlace de grupo se crea una nueva aportación. Las solicitudes de sustitución de un enlace retirado esperan la resolución del intento anterior sin mostrar el botón de pago.

Los enlaces pendientes reservan parte de la deuda para evitar solicitudes solapadas; al cambiar el saldo manualmente o editar la reserva se cancelan los pendientes sin iniciar. Un intento ya iniciado retiene su importe y las plazas hasta conocer el resultado. Si se abandona la pasarela, la cuenta propietaria puede cerrar el intento únicamente tras comprobar en Redsys que no hubo cargo, con confirmación y motivo auditados. Una confirmación bancaria tardía inesperada siempre se conserva como dinero recibido y se señala para revisión; no se borra ni se convierte silenciosamente en otro cobro.

## Denegaciones en pagos de grupo

La notificación firmada de una denegación definitiva libera de inmediato solo esa aportación. El mismo enlace muestra el saldo actualizado y el siguiente pago utiliza un pedido nuevo. La actividad registra el motivo, el intento y la fuente de la comprobación.

Si falta la notificación, el proceso de entrega de entradas de producción consulta el pedido con Monitor (consulta SOAP de Redsys) a partir de los tres minutos. Consulta hasta cuatro por ejecución, cada tres minutos durante la primera hora, cada media hora hasta el primer día y cada seis horas hasta los siete días. El modo de diagnóstico no consulta Redsys. El registro del proceso muestra las consultas, liberaciones y errores en `group_declines`.

Para liberar saldo se exige una única operación finalizada (F), una denegación reconocida y la firma válida con el comercio, terminal, pedido, tipo de operación, moneda e importe correctos. La consulta no registra cobros, remite pagos ni guarda datos de tarjetas. Si llega una aprobación concurrente, prevalece el cobro. Una aprobación posterior al cierre se contabiliza una sola vez y se marca para revisión.

Un reintento abierto, una operación sin finalizar (incluido el estado S sin respuesta), una respuesta ambigua o un fallo de consulta mantienen el saldo reservado. Si persiste, revisar el pedido en el portal de Redsys antes de cerrarlo. La antigüedad no libera fondos. No cambia la configuración del TPV ni el comportamiento de enlaces individuales.

## Recordatorio de pago

Aplicar la migración 035 después de la 034. Las solicitudes anteriores quedan sin programar. Al generar un enlace se puede desmarcar el aviso. Si la reserva tiene correo y se envía la solicitud por ese medio, las 72 horas cuentan desde la aceptación del mensaje por el servidor de correo. Si se desactiva el envío inicial tampoco se envía el recordatorio. Cuando falta el correo, el panel prepara el aviso de WhatsApp a las 72 horas de crear el enlace. El personal confirma el envío en WhatsApp y después pulsa «Marcar como enviado» en la ficha. Abrir la previsualización no registra un envío.

El proceso habitual de entrega comprueba los avisos vencidos cada minuto en producción. La fecha interna se guarda en UTC y el panel muestra la hora de Madrid. Cada aviso utiliza la misma URL, el importe solicitado y, para el correo, la misma dirección de la solicitud original. Las operaciones sin resolver pausan el aviso. Se excluyen reservas pagadas, no vigentes, con cobros en revisión, enlaces inactivos y eventos ya iniciados. Si no consta el resultado del envío, revisar el historial antes de contactar al cliente. La clave única del envío impide que otra ejecución lo repita.

## Coherencia e integración

- Importes enteros en céntimos, transacciones InnoDB, bloqueo del evento para aforo y bloqueo de reserva para saldos.
- Referencias de operación únicas y huellas de contenido para crear reservas, registrar cobros/devoluciones y generar enlaces. Restricción única del intento bancario para no duplicar pagos.
- Revisión optimista para cambios concurrentes. Un fallo de auditoría revierte también el cobro, los cambios y los QR de esa operación.
- Los listados de caja incluyen el dinero parcial y los métodos mixtos; nunca sustituyen el cobrado por el total comprometido. Los listados de puerta muestran reservas pendientes y su deuda, sin generar un QR válido para ellas.
- Los indicadores de aforo separan reservas de entradas pagadas. Los indicadores económicos usan el neto de cobros menos devoluciones, incluido el dinero retenido tras una cancelación.
- Facturación utiliza el flujo existente al quedar pagada la reserva; se mantiene la exclusión establecida para ventas totalmente en efectivo. Si ya hay documento fiscal, un cambio de importe exige su rectificación. Las devoluciones de reservas facturadas se señalan para revisar la rectificación fiscal, sin ejecutar abonos remotos.
- Los endpoints antiguos de cancelación, devolución y corrección de contacto no pueden saltarse la ficha de los nuevos registros.

## Esquema y endpoints

Migración aditiva e idempotente: `database/migrations/032_reservation_payments.sql`. Añade revisión y referencia idempotente en pedidos, tablas `ticket_reservation_payments` y `ticket_reservation_links` y el vínculo nullable de intentos. Conserva todos los pedidos, estados y referencias existentes. Para actualizar desde 033, respaldar los datos y aplicar únicamente `034_reservation_link_retries.sql` antes de activar esta versión. Cambia la restricción de un intento por enlace a un solo intento abierto por enlace y admite vencimientos nulos. Conserva la unicidad de la referencia de Redsys y del cobro de cada intento. No modifica las fechas ya guardadas. No volver a aplicar 032 sobre instalaciones con reintentos históricos.

- `GET /api/admin/reservations/meta`: catálogo existente y permiso de precios.
- `POST /api/admin/reservations`: creación sin pago.
- `GET/PUT /api/admin/reservations/{id}`: ficha / cambios.
- `POST /api/admin/reservations/{id}/payments`, `/refunds`, `/links`, `/cancel`.
- `POST /api/admin/reservations/{id}/links/{linkId}/cancel`.
- `GET /api/reservation-payment-links/{token}`, `POST .../{token}/start`.

Las rutas privadas reutilizan sesión, rol y CSRF. Solo la ruta pública con token aleatorio permite consultar el importe y preparar su pago; no expone teléfono o correo del cliente.

## Validación

`php tests/reservation-payments-test.php` utiliza una base aislada llamada `perigallo_reservation_qa` en localhost. No se ejecuta contra producción. Comprueba el ejemplo 520 € → 120 € efectivo → 200 € Redsys → 200 € TPV; firma, comercio, moneda, terminal, duplicados, exceso de pago, revisión concurrente, ediciones, devoluciones, cancelación, historial, informes, QR, conciliación tardía y aforo/cobros con procesos simultáneos. Inyecta un fallo de auditoría para verificar la reversión de toda la transacción. La integración se ejecuta en CI con MariaDB 10.11.

También se verifican las proyecciones económicas con Node y el flujo real en navegador en 1440, 768, 390 y 360 px. El POST de la pasarela se intercepta en la prueba del navegador; los callbacks se firman con una clave sintética local. No se hacen cargos reales, llamadas a proveedores ni envíos de mensajes. Se mantienen los controles de marca, enlaces públicos, Redsys, correo, WhatsApp y facturación existentes.
