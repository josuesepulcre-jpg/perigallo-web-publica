(function () {
  "use strict";

  var api = "/api";
  var state = { csrf: "", session: null, events: [], orders: [], users: [], discountCodes: [], discountMeta: null };
  var money = new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" });

  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (char) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[char];
    });
  }

  function request(url, options) {
    options = options || {};
    options.credentials = "same-origin";
    return fetch(url, options).then(function (response) {
      return response.text().then(function (raw) {
        var data = {};
        try { data = raw ? JSON.parse(raw) : {}; } catch (error) { /* API errors remain readable below. */ }
        if (!response.ok || !data.ok) {
          var error = new Error(data.error || "No se pudo completar la solicitud.");
          error.status = response.status;
          throw error;
        }
        return data;
      });
    });
  }

  function jsonRequest(url, method, body) {
    return request(url, {
      method: method,
      headers: { "Content-Type": "application/json", "X-CSRF-Token": state.csrf },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  }

  function formatMoney(cents) { return money.format(Number(cents || 0) / 100); }
  function formatDate(value, withTime) {
    if (!value) return "Por definir";
    var date = new Date(String(value).replace(" ", "T"));
    if (Number.isNaN(date.getTime())) return "Por definir";
    return new Intl.DateTimeFormat("es-ES", withTime ? { dateStyle: "medium", timeStyle: "short" } : { dateStyle: "medium" }).format(date);
  }
  function nextUrl() {
    var value = new URLSearchParams(window.location.search).get("next") || "/admin/";
    return value.charAt(0) === "/" && value.charAt(1) !== "/" ? value : "/admin/";
  }
  function loginUrl() { return "/admin/login/?next=" + encodeURIComponent(window.location.pathname + window.location.search); }
  function statusLabel(status) {
    return ({ draft: "Borrador", scheduled: "Programado", published: "Publicado", sold_out: "Agotado", finished: "Finalizado", cancelled: "Cancelado", archived: "Archivado", paid: "Pagado", door_pending: "Vendida · pago en puerta pendiente", pending: "Pendiente", expired: "Caducada", payment_processing: "Pago en proceso", failed: "Fallido", rejected: "Rechazado", refunded: "Reembolsado", blocked: "Pendiente de cobro" })[status] || status || "Sin estado";
  }

  function currentNav() {
    var path = window.location.pathname;
    if (path.indexOf("/admin/calendario") === 0) return "calendar";
    if (path.indexOf("/admin/experiencias") === 0) return "archive";
    if (path.indexOf("/admin/eventos") === 0) return "events";
    if (path.indexOf("/admin/ventas") === 0) return "sales";
    if (path.indexOf("/admin/contactos") === 0) return "contacts";
    if (path.indexOf("/admin/facturacion") === 0) return "billing";
    if (path.indexOf("/admin/descuentos") === 0) return "discounts";
    if (path.indexOf("/admin/formulario") === 0) return "lead_form";
    if (path.indexOf("/admin/analitica") === 0) return "analytics";
    if (path.indexOf("/admin/acceso") === 0 || path.indexOf("/admin/entradas/acceso") === 0) return "access";
    if (path.indexOf("/admin/usuarios") === 0) return "users";
    return "dashboard";
  }

  function roleLabel(role) { return role === "control_acceso" ? "Control de acceso" : "Administrador"; }

  function setAdminDrawer(open) {
    var sidebar = document.querySelector("[data-admin-nav]");
    if (!sidebar) return;
    var mobile = window.matchMedia("(max-width:760px)").matches;
    var toggle = document.querySelector("[data-admin-drawer-toggle]");
    if (!toggle) return;
    var wasOpen = document.body.classList.contains("admin-drawer-open");
    open = mobile && open;
    document.body.classList.toggle("admin-drawer-open", open);
    toggle.setAttribute("aria-expanded", String(open));
    document.querySelector(".admin-workspace").inert = open;
    toggle.closest("header").inert = open;
    sidebar.inert = mobile && !open;
    if (open) sidebar.querySelector("[data-admin-drawer-close]").focus();
    else if (wasOpen && mobile) toggle.focus();
  }

  function enableSectionSearch(sidebar) {
    var input = sidebar.querySelector("[data-find-section]");
    var links = Array.from(sidebar.querySelectorAll("[data-admin-nav-item]"));
    var normalize = text => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
    function filter() {
      var term = normalize(input.value);
      links.forEach(link => link.hidden = !normalize(link.textContent).includes(term));
      sidebar.querySelectorAll(".admin-nav-label").forEach(label => {
        var next = label.nextElementSibling;
        while (next && next.hidden && next.matches("a")) next = next.nextElementSibling;
        label.hidden = !next || !next.matches("a");
      });
      sidebar.querySelector("[data-nav-empty]").hidden = links.some(link => !link.hidden);
    }
    input.addEventListener("input", filter);
    input.addEventListener("keydown", event => {
      if (event.key === "Escape" && input.value) {
        event.preventDefault();
        event.stopPropagation();
        input.value = "";
        filter();
      }
      var first = links.find(link => !link.hidden);
      if (first && event.key === "ArrowDown") { event.preventDefault(); first.focus(); }
      if (first && event.key === "Enter" && input.value.trim() && !event.isComposing) {
        event.preventDefault();
        first.click();
      }
    });
    document.addEventListener("keydown", event => {
      if (event.key?.toLowerCase() !== "k" || !(event.metaKey || event.ctrlKey) || event.altKey ||
          document.querySelector("dialog[open],[aria-modal=true]:not([hidden])")) return;
      event.preventDefault();
      if (sidebar.inert) setAdminDrawer(true);
      input.focus();
      input.select();
    });
  }

  function installMobileAdminHeader(sidebar, sectionTitle) {
    var shell = sidebar.closest(".admin-app-shell");
    if (!shell || shell.querySelector("[data-admin-mobile-header]")) return;
    var header = document.createElement("header");
    header.className = "admin-mobile-header";
    header.setAttribute("data-admin-mobile-header", "");
    header.innerHTML = '<button class="admin-mobile-menu" type="button" data-admin-drawer-toggle aria-expanded="false" aria-controls="adminSidebar">Menú <span aria-hidden="true">☰</span></button><div><span>Perigallo</span><strong>' + escapeHtml(sectionTitle || "Administración") + '</strong></div>';
    var backdrop = document.createElement("button");
    backdrop.className = "admin-drawer-backdrop";
    backdrop.type = "button";
    backdrop.tabIndex = -1;
    backdrop.setAttribute("aria-label", "Cerrar menú");
    backdrop.setAttribute("data-admin-drawer-backdrop", "");
    sidebar.id = "adminSidebar";
    shell.insertBefore(header, sidebar);
    shell.insertBefore(backdrop, sidebar);
    window.matchMedia("(max-width:760px)").addEventListener("change", () => setAdminDrawer(false));
    setAdminDrawer(false);
    header.querySelector("[data-admin-drawer-toggle]").addEventListener("click", function () { setAdminDrawer(!document.body.classList.contains("admin-drawer-open")); });
    backdrop.addEventListener("click", function () { setAdminDrawer(false); });
    sidebar.addEventListener("click", function (event) { if (event.target.closest("a, [data-admin-drawer-close]")) setAdminDrawer(false); });
  }

  if (!window.__perigalloAdminDrawerEscape) {
    window.__perigalloAdminDrawerEscape = true;
    document.addEventListener("keydown", function (event) { if (event.key === "Escape") setAdminDrawer(false); });
  }

  function injectShell(sessionData) {
    document.querySelectorAll("[data-admin-nav]").forEach(function (node) {
      var active = currentNav();
      var navigation = sessionData.role === "control_acceso"
        ? '<nav class="admin-side-nav" aria-label="Navegación de control de acceso">' +
            '<span class="admin-nav-label">Operativa</span>' +
            '<a href="/admin/" data-admin-nav-item="dashboard">Mi acceso</a>' +
            '<a href="/admin/acceso/" data-admin-nav-item="access">Abrir escáner</a>' +
          '</nav>'
        : '<nav class="admin-side-nav" aria-label="Navegación de administración">' +
            '<span class="admin-nav-label">Inicio</span>' +
            '<a href="/admin/" data-admin-nav-item="dashboard">Panel principal</a>' +
            '<a href="/admin/calendario/" data-admin-nav-item="calendar">Calendario</a>' +
            '<span class="admin-nav-label">Gestión</span>' +
            '<a href="/admin/eventos/" data-admin-nav-item="events">Eventos</a>' +
            '<a href="/admin/experiencias/" data-admin-nav-item="archive">Experiencias vividas</a>' +
            '<a href="/admin/ventas/" data-admin-nav-item="sales">Reservas y ventas</a>' +
            (sessionData.is_owner ? '<a href="/admin/facturacion/" data-admin-nav-item="billing">Facturación</a>' : '') +
            '<a href="/admin/contactos/" data-admin-nav-item="contacts">Base de datos</a>' +
            '<a href="/admin/formulario/" data-admin-nav-item="lead_form">Formulario</a>' +
            '<a href="/admin/descuentos/" data-admin-nav-item="discounts">Códigos de descuento</a>' +
            '<a href="/admin/analitica/" data-admin-nav-item="analytics">Analítica</a>' +
            '<span class="admin-nav-label">Instagram</span>' +
            '<a href="https://perigallo.com/admin/instagram/" data-admin-nav-item="instagram">Estudio de Instagram</a>' +
            '<span class="admin-nav-label">Operativa</span>' +
            '<a href="/admin/acceso/" data-admin-nav-item="access">Control de acceso</a>' +
            (sessionData.is_owner ? '<span class="admin-nav-label">Configuración</span><a href="/admin/usuarios/" data-admin-nav-item="users">Equipo y permisos</a>' : '') +
          '</nav>';
      node.innerHTML =
        '<div class="admin-drawer-header"><a class="admin-brand" href="/admin/" aria-label="Administración Perigallo"><img src="/brand/perigallo-lockup-white.svg" alt="Perigallo"><span>Administración</span></a><button class="admin-drawer-close" type="button" data-admin-drawer-close aria-label="Cerrar menú">×</button></div>' +
        (sessionData.role === "admin" ? '<label class="admin-section-search">'+salesIcon("search")+
          '<input type="search" data-find-section aria-label="Buscar sección" placeholder="Buscar sección" autocomplete="off"><kbd>'+
          (/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K')+'</kbd></label>' : '') +
        navigation + '<span data-nav-empty hidden role="status">Sin coincidencias</span>' +
        '<div class="admin-account"><span data-admin-user-name></span><small data-admin-user-role></small><button type="button" data-admin-logout>Cerrar sesión</button></div>';
      var activeNode = node.querySelector('[data-admin-nav-item="' + active + '"]');
      if (activeNode) {
        activeNode.classList.add("is-active");
        activeNode.setAttribute("aria-current", "page");
      }
      var icons = {dashboard:"home",calendar:"calendar",events:"ticket",archive:"gallery",sales:"wallet",billing:"file",
        contacts:"users",lead_form:"chat",discounts:"tag",analytics:"chart",instagram:"camera",access:"scan",users:"sliders"};
      node.querySelectorAll("[data-admin-nav-item]").forEach(link => {
        link.insertAdjacentHTML("afterbegin", salesIcon(icons[link.dataset.adminNavItem]));
      });
      if (node.querySelector("[data-find-section]")) enableSectionSearch(node);
      installMobileAdminHeader(node, activeNode ? activeNode.textContent : "Administración");
    });
    document.querySelectorAll("[data-admin-user-name]").forEach(function (node) { node.textContent = sessionData.operator || "Perigallo"; });
    document.querySelectorAll("[data-admin-user-role]").forEach(function (node) { node.textContent = roleLabel(sessionData.role); });
    document.querySelectorAll("[data-admin-logout]").forEach(function (button) {
      button.addEventListener("click", function () {
        jsonRequest(api + "/admin/logout", "POST").finally(function () { window.location.replace("/admin/login/"); });
      });
    });
  }

  function requireSession(onReady) {
    return request(api + "/admin/session").then(function (data) {
      if (!data.authenticated) { window.location.replace(loginUrl()); return; }
      state.csrf = data.csrf || "";
      state.session = data;
      injectShell(data);
      onReady(data);
    }).catch(function (error) { renderPageError(error.message || "No se pudo comprobar la sesión."); });
  }

  function renderPageError(message) {
    document.querySelectorAll("[data-admin-page-status]").forEach(function (node) {
      node.textContent = message;
      node.hidden = false;
    });
  }

  function initLogin() {
    var form = document.querySelector("[data-admin-login-page]");
    if (!form) return;
    request(api + "/admin/session").then(function (data) {
      if (data.authenticated) window.location.replace(nextUrl());
    }).catch(function () { /* The credentials form remains available. */ });
    var password = form.querySelector('[name="password"]');
    var reveal = form.querySelector("[data-toggle-password]");
    if (reveal) reveal.addEventListener("click", function () {
      var visible = password.type === "text";
      password.type = visible ? "password" : "text";
      reveal.setAttribute("aria-pressed", String(!visible));
      reveal.textContent = visible ? "Mostrar" : "Ocultar";
    });
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      var submit = form.querySelector('[type="submit"]');
      var status = form.querySelector("[data-admin-login-status]");
      submit.disabled = true;
      status.textContent = "Comprobando acceso…";
      request(api + "/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: form.username.value.trim(), password: password.value })
      }).then(function () { window.location.replace(nextUrl()); })
        .catch(function (error) { status.textContent = error.message || "No se ha podido acceder."; })
        .finally(function () { submit.disabled = false; });
    });
  }

  function metrics(events) {
    events = events.filter(event => !Number(event.is_test));
    var upcoming = window.PerigalloAgenda.upcoming(events.filter(event =>
      !["cancelled","archived","finished","draft"].includes(event.effective_status)));
    return {
      upcoming: upcoming,
      drafts: events.filter(function (event) { return event.effective_status === "draft" || event.status === "draft"; }).length,
      sold: events.reduce(function (total, event) { return total + Number(event.sold || 0); }, 0),
      pending: upcoming.reduce(function (total, event) { return total + Number(event.available || 0); }, 0),
      revenue: events.reduce(function(total,event){return total+Number(event.revenue_cents||0);},0)
    };
  }

  function eventCard(event, featured) {
    var image = event.card_image_url || event.image_url || "/assets/images/perigallo-hero-original-01.jpg";
    var ticketCapacity = Number(event.ticket_capacity == null ? event.capacity : event.ticket_capacity) || 0;
    var occupancy = ticketCapacity ? Math.min(100, Math.round((Number(event.sold || 0) + Number(event.reserved || 0)) * 100 / ticketCapacity)) : 0;
    var archived = (event.effective_status || event.status) === "archived";
    var testMode = Number(event.is_test) === 1;
    var deleteControl = state.session && state.session.is_owner
      ? (testMode ? '<button class="text-action danger" type="button" data-event-action="delete" data-event-id="' + Number(event.id) + '">Eliminar definitivamente</button>' : '<span class="admin-event-protected">Protegido · solo se puede archivar</span>')
      : '';
    var lifecycleActions = !featured
      ? '<div class="admin-event-lifecycle-actions" aria-label="Acciones de ciclo de vida para ' + escapeHtml(event.title) + '"><button class="text-action" type="button" data-event-action="' + (archived ? 'restore' : 'archive') + '" data-event-id="' + Number(event.id) + '">' + (archived ? 'Restaurar evento' : 'Archivar evento') + '</button>' + deleteControl + '</div>'
      : '';
    return '<article class="admin-featured-event' + (featured ? " is-featured" : "") + '">' +
      '<div class="admin-featured-image" style="background-image:url(' + escapeHtml(image) + ')"></div>' +
      '<div class="admin-featured-copy"><span class="status-pill status-' + escapeHtml(event.effective_status || event.status) + '">' + escapeHtml(statusLabel(event.effective_status || event.status)) + '</span>' + (testMode ? '<span class="status-pill status-scheduled">Modo prueba</span>' : '') +
      '<h2>' + escapeHtml(event.title) + '</h2><p>' + escapeHtml(formatDate(event.starts_at, true)) + ' · ' + escapeHtml(event.location || "Ubicación por definir") + '</p>' +
      '<div class="admin-progress"><span><strong>' + Number(event.sold || 0) + '</strong> entradas vendidas · <strong>' + Number(event.reserved || 0) + '</strong> plazas reservadas · ' + Number(event.available || 0) + ' disponibles</span><span>' + Number(event.capacity || 0) + ' aforo' + (ticketCapacity !== Number(event.capacity || 0) ? ' · ' + ticketCapacity + ' cupo habilitado' : '') + ' · ' + occupancy + '% ocupado</span><i><b style="width:' + occupancy + '%"></b></i></div>' +
      '<div class="admin-inline-actions"><a class="ticket-btn primary" href="/admin/eventos/' + Number(event.id) + '/editar/">Editar evento</a><a class="ticket-btn" href="/admin/ventas/?event=' + Number(event.id) + '">Reservas y ventas</a><a class="ticket-btn" href="/admin/acceso/?event=' + Number(event.id) + '">Control de acceso</a><a class="text-action" href="/eventos/' + encodeURIComponent(event.slug) + '/" target="_blank" rel="noopener noreferrer">Página pública</a></div>' + lifecycleActions + '</div></article>';
  }

  function renderDashboard(summary, orders) {
    var root = document.querySelector("[data-admin-dashboard]");
    if (!root) return;
    var data = metrics(summary.events || []);
    var featured = data.upcoming[0];
    var holdedReview = (summary.holded || []).reduce(function (total, row) { return total + (row.holded_status === "requires_review" ? Number(row.total || 0) : 0); }, 0);
    root.innerHTML =
      '<section class="admin-page-heading"><div><h1>Panel principal</h1><p class="office-date">'+
      escapeHtml(new Intl.DateTimeFormat("es-ES",{dateStyle:"full",timeZone:"Europe/Madrid"}).format(new Date()))+
      '</p></div><div class="admin-inline-actions"><a class="ticket-btn" href="/admin/ventas/">'+salesIcon("wallet")+
      'Reservas y ventas</a><a class="ticket-btn primary" href="/admin/eventos/?new=1">'+salesIcon("plus")+'Crear evento</a></div></section>'+
      '<section class="admin-stat-grid" aria-label="Resumen de actividad">' +
        '<article>'+salesIcon("calendar")+'<span>Próximos eventos</span><strong>' + data.upcoming.length + '</strong><small>' + data.drafts + (data.drafts === 1 ? ' borrador' : ' borradores') + '</small></article>' +
        '<article>'+salesIcon("ticket")+'<span>Plazas disponibles</span><strong>' + data.pending + '</strong><small>En próximos eventos</small></article>' +
        '<article>'+salesIcon("users")+'<span>Entradas vendidas</span><strong>' + data.sold + '</strong><small>Sin eventos de prueba</small></article>' +
        '<article>'+salesIcon("wallet")+'<span>Ingresos cobrados</span><strong>' + formatMoney(data.revenue) + '</strong><small>Pedidos confirmados</small></article>' +
      '</section>' +
      (holdedReview && state.session.is_owner ? '<a class="office-alert" href="/admin/facturacion/">Holded · Revisar pedidos ('+holdedReview+') '+salesIcon("next")+'</a>' : '')+
      (featured ? '<section class="admin-dashboard-section"><div class="admin-section-label"><span class="ticket-eyebrow">Próximo evento</span><a class="text-action" href="/admin/eventos/">Ver todos los eventos</a></div>' + eventCard(featured, true) + '</section>' : '<section class="admin-empty"><strong>No hay próximos eventos.</strong><span>Consulta los borradores y las experiencias anteriores.</span><a class="ticket-btn" href="/admin/eventos/">Ver eventos</a></section>') +
      '<section class="admin-dashboard-section"><div class="admin-section-label"><h2>Últimos pedidos</h2><a class="text-action" href="/admin/ventas/">Reservas y ventas</a></div><div class="admin-recent-orders">' + renderOrdersRows(orders.slice(0, 6), true) + '</div></section>';
  }

  function isClosedOrder(order) { if(order.is_reservation)return order.occupancy_status==='cancelled'; return [order.display_status, order.status, order.order_status, order.payment_status].some(function (status) { return status === "cancelled" || status === "refunded"; }); }

  function isDoorPaymentPending(order) {
    return !isClosedOrder(order) && order.sales_channel === "cash" && order.order_status === "confirmed" && !order.reservation_expires_at && order.status === "pending" && order.payment_status !== "paid" && order.cash_payment_status !== "paid";
  }

  function isSoldOrder(order) {
    return !isClosedOrder(order) && (order.payment_status === "paid" || order.status === "paid" || isDoorPaymentPending(order));
  }

  // MySQL datetimes are in APP_TIMEZONE (Europe/Madrid), independent of the operator's browser.
  function isExpiredReservation(order, now) {
    if (isClosedOrder(order) || isSoldOrder(order)) return false;
    if ([order.status, order.payment_status, order.display_status, order.occupancy_status].indexOf("expired") !== -1) return true;
    if (!order.reservation_expires_at) return false;
    var parts = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(now || new Date());
    var values = {};
    parts.forEach(function (part) { values[part.type] = part.value; });
    var madridNow = values.year + "-" + values.month + "-" + values.day + " " + values.hour + ":" + values.minute + ":" + values.second;
    return String(order.reservation_expires_at).replace("T", " ").slice(0, 19) <= madridNow;
  }

  function reservationDateText(value) {
    if (!value) return "Por definir";
    var date = new Date(String(value).replace(" ", "T") + "Z");
    return Number.isNaN(date.getTime()) ? "Por definir" : new Intl.DateTimeFormat("es-ES", { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" }).format(date);
  }

  function isPendingReservation(order) {
    return !isClosedOrder(order) && !isSoldOrder(order) && !isExpiredReservation(order) && ["pending", "payment_processing"].indexOf(order.status) !== -1;
  }

  function canOpenPayment(order) {
    return !!order.public_token && order.sales_channel === "manual_card" && isPendingReservation(order);
  }

  function salesOrderMatches(order, activeFilter) {
    var displayStatus = isExpiredReservation(order) ? "expired" : isDoorPaymentPending(order) ? "door_pending" : (order.display_status || order.payment_status || order.status);
    if (activeFilter !== "tests" && Number(order.is_test) === 1) return false;
    if (activeFilter === "reservations") return !!order.is_reservation && !isClosedOrder(order) && !isExpiredReservation(order);
    if (order.is_reservation && activeFilter === "cancelled") return isClosedOrder(order);
    if(order.is_reservation && activeFilter==="refunded")return Number(order.refunded_cents)>0;
    if (activeFilter === "open") return isSoldOrder(order) || isPendingReservation(order);
    if (activeFilter === "expired") return isExpiredReservation(order);
    if (activeFilter === "active") return Number(order.is_test) !== 1 && isSoldOrder(order);
    if (activeFilter === "door-pending") return Number(order.is_test) !== 1 && isDoorPaymentPending(order);
    if (activeFilter === "pending") return isPendingReservation(order);
    if (activeFilter === "cancelled") return displayStatus === "cancelled";
    if (activeFilter === "refunded") return displayStatus === "refunded";
    if (activeFilter === "tests") return Number(order.is_test) === 1;
    if (activeFilter === "with-notes") return orderNotes(order) !== "";
    if (["email-failed","whatsapp-failed","partial-delivery","no-delivery"].includes(activeFilter)) {
      if (!isSoldOrder(order)) return false;
      var channels = deliveryChannels(order);
      if (activeFilter === "email-failed") return channels.email === "failed";
      if (activeFilter === "whatsapp-failed") return channels.whatsapp === "failed";
      var emailSent = deliveryStatusClass(channels.email) === "is-success";
      var whatsappSent = deliveryStatusClass(channels.whatsapp) === "is-success";
      if (activeFilter === "no-delivery") return !emailSent && !whatsappSent;
      return channels.email !== "no_address" && channels.whatsapp !== "not_authorized" && emailSent !== whatsappSent;
    }
    return true;
  }

  function deliveryChannels(order) {
    return {
      email: !String(order.email || "").trim() && (!order.email_delivery_status || order.email_delivery_status === "pending")
        ? "no_address" : order.email_delivery_status || "pending",
      whatsapp: Number(order.whatsapp_consent) ? order.whatsapp_delivery_status || "pending" : "not_authorized"
    };
  }

  function salesBalance(order) {
    if (order.is_reservation) return isClosedOrder(order) || isExpiredReservation(order) ? 0 : Number(order.outstanding_cents || 0);
    return isPendingReservation(order) || isDoorPaymentPending(order) ? Number(order.total_cents) : 0;
  }

  function salesEconomicState(order) {
    if (order.is_reservation && window.PerigalloReservations?.invitation(order)) return "invited";
    return order.economic_status || order.payment_status || order.status;
  }

  function paymentLinkState(order) {
    var links = order.payment_link_deliveries;
    if (!Array.isArray(links) || !salesBalance(order) || Number(order.is_test)) return null;
    if (!links.length) return {label:"Sin enlace", pending:true};
    var sent = links.filter(link => link.source).length;
    if (sent === links.length) return {label:sent === 1 ? "Enlace enviado" : "Enlaces enviados", sent:true};
    var waiting = links.filter(link => !link.source && !link.processing);
    if (!waiting.length) return {label:"Pago en curso"};
    if (sent) return {label:sent + " de " + links.length + " enviados", pending:true};
    if (waiting.some(link => link.email_status === "failed")) return {label:"Envío fallido", pending:true, failed:true};
    if (waiting.some(link => ["pending","other_recipient"].includes(link.email_status))) return {label:"Revisar envío", pending:true};
    return {label:"Sin confirmar", pending:true};
  }

  function matchesSalesEconomic(order, key) {
    if (key === "link-due") return !!paymentLinkState(order)?.pending;
    if (key === "due") return salesBalance(order) > 0;
    return !key || salesEconomicState(order) === key;
  }

  function salesText(value) {
    return String(value || "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  }

  function matchesSalesSearch(order, term) {
    if (!term) return true;
    if (/^[+\d\s().-]+$/.test(term) && /\d/.test(term) &&
        String(order.phone || "").replace(/\D/g, "").includes(term.replace(/\D/g, ""))) return true;
    var stateLabel = {invited:"invitación",paid:"pagada",partial:"parcialmente pagada",pending:"pendiente de pago",
      refunded:"reembolsada",partially_refunded:"devolución parcial"}[salesEconomicState(order)];
    return salesText([order.name, order.email, order.phone, order.redsys_order, order.test_reference, order.event_title,
      orderNotes(order), orderOrigin(order), order.payment_status, order.display_status,
      isClosedOrder(order) ? "cancelada" : isExpiredReservation(order) ? "caducada" : stateLabel,
      isDoorPaymentPending(order) ? "vendida pago en puerta pendiente" : ""].join(" ")).includes(term);
  }

  function salesRows(orders, view, economic, search, sort) {
    var term = salesText(search);
    var rows = orders.filter(function (order) {
      return salesOrderMatches(order, view) &&
        matchesSalesEconomic(order, economic) &&
        matchesSalesSearch(order, term);
    });
    if (sort === "name") rows.sort((a,b) => String(a.name || "").localeCompare(b.name || "", "es", {sensitivity:"base"}));
    if (sort === "seats") rows.sort((a,b) => Number(b.ticket_quantity) - Number(a.ticket_quantity));
    if (sort === "balance") rows.sort((a,b) => salesBalance(b) - salesBalance(a));
    return rows;
  }

  function orderNotes(order) {
    return String(order.cash_payment_notes || "").replace(/^\[season-op:[^\]]+\]\[request:[^\]]+\]\s*/, "").trim();
  }

  function orderOrigin(order) {
    if(order.is_reservation)return 'Reserva manual';
    if (/^\[season-op:/.test(order.cash_payment_notes || "")) return "Reserva web";
    return order.sales_channel === "cash" ? "Gestión manual · efectivo" : order.sales_channel === "manual_card" ? "Gestión manual · tarjeta" : "Compra web";
  }

  function nativeChatUrl(phone, text) {
    var recipient = phone ? "phone=" + encodeURIComponent(phone) : "";
    var message = text ? (recipient ? "&" : "") + "text=" + encodeURIComponent(text) : "";
    return "whatsapp://send?" + recipient + message;
  }

  function orderContactUrl(order) {
    var phone = String(order.phone || "").replace(/\D/g, "").replace(/^00/, "");
    if (phone.length === 9 && /^[6-9]/.test(phone)) phone = "34" + phone;
    return /^[1-9][0-9]{7,14}$/.test(phone) ? nativeChatUrl(phone) : "";
  }

  function cashWhatsAppUrl(order) {
    var phone = String(order.phone || "").replace(/\D/g, "").replace(/^00/, "");
    if (phone.length === 9 && /^[6-9]/.test(phone)) phone = "34" + phone;
    var manualCard = order.sales_channel === "manual_card";
    var link = window.location.origin + "/entradas/pedido/?token=" + encodeURIComponent(order.public_token) + (manualCard ? "&pay=1" : "");
    var message = manualCard
      ? "Hola " + (order.name || "") + ",\n\nHemos reservado tus entradas para " + (order.event_title || "Perigallo") + ". Completa el pago seguro con tarjeta aquí:\n" + link + "\n\nLas entradas se emitirán automáticamente al confirmarse el pago."
      : "Hola " + (order.name || "") + ",\n\nAquí tienes tus entradas para " + (order.event_title || "Perigallo") + ".\n" + link;
    return nativeChatUrl(phone, message);
  }

  function manualWhatsAppMode() { return document.body.getAttribute("data-whatsapp-delivery") === "manual"; }

  function ticketShareData(order) {
    var phone = String(order.phone || "").replace(/\D/g, "").replace(/^00/, "");
    if (phone.length === 9 && /^[67]/.test(phone)) phone = "34" + phone;
    var link = window.location.origin + "/entradas/pedido/?token=" + encodeURIComponent(order.public_token);
    var local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname);
    if (local) return { phone:phone,link:link,local:true,message:"Hola " + (order.name || "") + ",\n\nTe envío el PDF de prueba con tus entradas para " + (order.event_title || "Perigallo") + ".\n\nPRUEBA LOCAL · Sin validez de acceso." };
    return { phone: phone, link: link, local:false, message: "Hola " + (order.name || "") + ",\n\nAquí tienes tus entradas para " + (order.event_title || "Perigallo") + ". Puedes verlas y descargarlas en PDF desde este enlace:\n" + link + "\n\nGuárdalas para mostrarlas en el acceso. ¡Nos vemos en Perigallo!" };
  }

  function manualTicketWhatsAppLink(order) {
    if (!state.session || state.session.role !== "admin" || !order.public_token || isClosedOrder(order)) return "";
    if (order.payment_status !== "paid" && order.status !== "paid" && !(order.sales_channel === "cash" && order.order_status === "confirmed")) return "";
    return '<button type="button" class="text-action" data-ticket-share="' + Number(order.id) + '">Compartir por WhatsApp Business</button>';
  }

  function openTicketShare(order, trigger) {
    var data = ticketShareData(order);
    var modal = document.createElement("div");
    modal.className = "ticket-access-modal";
    modal.innerHTML = '<div class="ticket-access-modal-card" role="dialog" aria-modal="true" aria-labelledby="ticket-share-title"><button type="button" class="ticket-access-modal-close" aria-label="Cerrar">×</button><section class="ticket-access-decision"><span class="ticket-eyebrow">Reenvío manual</span><h2 id="ticket-share-title">Compartir entradas</h2><p>Abre el mensaje en WhatsApp o cópialo para pegarlo en el chat que elijas. El envío lo confirmas tú en WhatsApp.</p><div class="ticket-form"><div class="ticket-field"><label for="ticket-share-phone">Teléfono de destino (con prefijo)</label><input id="ticket-share-phone" type="tel" value="' + escapeHtml(data.phone) + '" autocomplete="off"><small>Puedes cambiarlo para esta entrega. No modifica el teléfono del pedido.</small></div><div class="ticket-field"><label for="ticket-share-message">Mensaje y enlace de descarga</label><textarea id="ticket-share-message" rows="8">' + escapeHtml(data.message) + '</textarea></div></div><div class="ticket-actions"><a class="ticket-btn primary" data-share-app>Abrir la app de WhatsApp</a><button class="ticket-btn" type="button" data-share-copy>Copiar mensaje</button><button class="ticket-btn" type="button" data-share-link>Copiar enlace</button><a class="ticket-btn" href="' + escapeHtml(data.link) + '" target="_blank" rel="noopener noreferrer">Ver entradas</a></div><p role="status" aria-live="polite" data-share-status></p></section></div>';
    var pdfLink = document.createElement('a');
    pdfLink.className = 'ticket-btn';pdfLink.textContent = 'Descargar PDF para adjuntar';
    pdfLink.href = '/api/orders/tickets/' + encodeURIComponent(order.public_token);
    pdfLink.setAttribute('download', 'Entradas-Perigallo.pdf');
    modal.querySelector('.ticket-actions').prepend(pdfLink);
    modal.querySelector('.ticket-eyebrow').textContent = 'WhatsApp Business · Envío manual';
    if (data.local) {
      modal.querySelector('.ticket-access-decision > p').textContent = '1. Descarga el PDF. 2. Abre WhatsApp Business. 3. Adjunta el PDF en el chat y confirma el envío. En estas pruebas el enlace local solo se abre en este ordenador.';
      modal.querySelector('[data-share-link]').remove();
      modal.querySelector('label[for="ticket-share-message"]').textContent = 'Mensaje para acompañar el PDF';
    }
    var phone = modal.querySelector('#ticket-share-phone'), message = modal.querySelector('#ticket-share-message'), status = modal.querySelector('[data-share-status]');
    function update() {
      var recipient = phone.value.replace(/\D/g, '').replace(/^00/, '');
      if (recipient.length === 9 && /^[67]/.test(recipient)) recipient = '34' + recipient;
      modal.querySelector('[data-share-app]').href = nativeChatUrl(recipient, message.value);
    }
    function close() { modal.remove(); if (trigger) trigger.focus(); }
    function copy(text) {
      if (!navigator.clipboard || !navigator.clipboard.writeText) { message.focus(); message.select(); status.textContent = 'Selecciona y copia el mensaje para pegarlo en WhatsApp.'; return; }
      navigator.clipboard.writeText(text).then(function () { status.textContent = 'Copiado. Pégalo en el chat de WhatsApp que quieras.'; }).catch(function () { message.focus(); message.select(); status.textContent = 'No se pudo copiar automáticamente. El mensaje está seleccionado para copiarlo.'; });
    }
    modal.addEventListener('input', update);
    modal.addEventListener('click', function (event) {
      if (event.target === modal || event.target.closest('.ticket-access-modal-close')) close();
      if (event.target.closest('[data-share-copy]')) copy(message.value);
      if (event.target.closest('[data-share-link]')) copy(data.link);
    });
    modal.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') { event.preventDefault(); close(); }
      if (event.key === 'Tab') {
        var nodes = modal.querySelectorAll('button, input, textarea, a[href]');
        var first = nodes[0], last = nodes[nodes.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    });
    update(); document.body.appendChild(modal); phone.focus();
  }

  function initTicketShare() {
    document.addEventListener('click', function (event) {
      var trigger = event.target.closest('[data-ticket-share]');
      if (!trigger || !state.session || state.session.role !== 'admin') return;
      var order = state.orders.find(function (item) { return Number(item.id) === Number(trigger.dataset.ticketShare); });
      if (order && manualTicketWhatsAppLink(order)) openTicketShare(order, trigger);
    });
  }

  function openLocalPaymentShare(order, trigger) {
    var data = new URL(cashWhatsAppUrl(order));
    var message = data.searchParams.get("text") || "";
    var modal = document.createElement("div");
    modal.className = "ticket-access-modal";
    modal.innerHTML = '<div class="ticket-access-modal-card" role="dialog" aria-modal="true" aria-labelledby="local-payment-share-title"><button type="button" class="ticket-access-modal-close" aria-label="Cerrar">×</button><section class="ticket-access-decision"><span class="ticket-eyebrow">Prueba local · Sin envío</span><h2 id="local-payment-share-title">Enlace de pago por WhatsApp</h2><p>Este es el mensaje que prepara el panel para el cliente. En esta prueba puedes copiarlo y abrir el enlace en este ordenador.</p><div class="ticket-form"><div class="ticket-field"><label for="local-payment-phone">Teléfono de destino</label><input id="local-payment-phone" readonly value="' + escapeHtml(data.searchParams.get('phone') || '') + '"></div><div class="ticket-field"><label for="local-payment-message">Mensaje preparado</label><textarea id="local-payment-message" readonly rows="9">' + escapeHtml(message) + '</textarea></div></div><div class="ticket-actions"><button type="button" class="ticket-btn" data-local-copy>Copiar mensaje</button><a class="ticket-btn primary" href="' + escapeHtml(manualCardPaymentUrl(order)) + '" target="_blank" rel="noopener">Probar enlace de pago</a></div><p data-local-copy-status role="status" aria-live="polite">El enlace localhost funciona en este ordenador. No se envía ningún WhatsApp ni se marca como entregado.</p></section></div>';
    function close() { modal.remove(); if(trigger) trigger.focus(); }
    modal.querySelector('[aria-label="Cerrar"]').onclick = close;
    modal.addEventListener('keydown',function(e){ if(e.key === 'Escape') close(); });
    modal.querySelector('[data-local-copy]').onclick = function() {
      navigator.clipboard.writeText(message).then(function(){modal.querySelector('[data-local-copy-status]').textContent = 'Mensaje copiado. No se ha enviado ningún WhatsApp.';}).catch(function(){modal.querySelector('[data-local-copy-status]').textContent = 'Selecciona el mensaje y cópialo manualmente.';});
    };
    document.body.appendChild(modal);modal.querySelector('[aria-label="Cerrar"]').focus();
  }

  function manualCardPaymentUrl(order) {
    return window.location.origin + "/entradas/pedido/?token=" + encodeURIComponent(order.public_token) + "&pay=1";
  }

  function deliveryStatusLabel(status) {
    return ({no_address:"Sin correo",captured:"Capturado en local",sent:"Enviado",delivered:"Entregado",read:"Leído",manual_sent:"Enviado manualmente",queued:"En cola",pending:"Pendiente",blocked:"Bloqueado",failed:"Fallido",not_authorized:"No autorizado"})[status] || "Pendiente";
  }

  function deliveryStatusClass(status) {
    if (["sent", "delivered", "read", "manual_sent"].indexOf(status) !== -1) return "is-success";
    if (status === "failed") return "is-error";
    return "is-neutral";
  }

  function deliveryStatusMarkup(channel, status) {
    return '<span class="admin-delivery-status ' + deliveryStatusClass(status) + '">' + escapeHtml(channel + ' ' + deliveryStatusLabel(status)) + '</span>';
  }

  function orderPrimaryAction(order) {
    if (order.is_reservation && window.PerigalloReservations) return window.PerigalloReservations.openAction(order);
    if (state.session?.role !== "admin" || !order.public_token) return "";
    return '<a class="text-action" href="/entradas/pedido/?token=' + encodeURIComponent(order.public_token) + '" target="_blank" rel="noopener noreferrer">Ver pedido</a>';
  }

  function orderActions(order, secondaryOnly) {
    if(order.is_reservation && window.PerigalloReservations) return window.PerigalloReservations.actions(order, secondaryOnly);
    if (!state.session || state.session.role !== "admin") return "";
    var actions = '<div class="admin-order-actions">' + (secondaryOnly ? '' : orderPrimaryAction(order)) + '<button type="button" class="text-action" data-order-action="edit" data-order-id="' + Number(order.id) + '">Editar</button>';
    actions += manualTicketWhatsAppLink(order);
    if (Number(order.allergy_attendee_count || 0)) actions += '<button type="button" class="text-action" data-order-allergies data-order-id="' + Number(order.id) + '">Alergias (' + Number(order.allergy_attendee_count) + ')</button>';
    if (order.sales_channel === "cash" && order.status === "pending" && order.order_status !== "confirmed" && order.cash_payment_status !== "paid" && !isClosedOrder(order) && !isExpiredReservation(order)) actions += '<button type="button" class="text-action" data-order-action="confirm-door" data-order-id="' + Number(order.id) + '">Confirmar venta · pago en puerta</button>';
    if (order.sales_channel === "cash" && order.cash_payment_status !== "paid" && !isClosedOrder(order) && !isExpiredReservation(order)) actions += '<button type="button" class="text-action" data-order-action="cash-payment" data-order-id="' + Number(order.id) + '">Registrar cobro</button>';
    if (order.sales_channel === "cash" && !isClosedOrder(order) && !isExpiredReservation(order)) actions += '<button type="button" class="text-action" data-order-action="send-cash" data-order-id="' + Number(order.id) + '">' + ((order.cash_payment_status === "paid" || order.order_status === "confirmed") ? "Abrir WhatsApp" : "Enviar reserva") + '</button>';
    var contactUrl = orderContactUrl(order);
    if (contactUrl) actions += '<a class="text-action" href="' + escapeHtml(contactUrl) + '">Abrir chat de WhatsApp</a>';
    if (canOpenPayment(order)) actions += '<a class="text-action" href="' + escapeHtml(manualCardPaymentUrl(order)) + '" target="_blank" rel="noopener noreferrer">Abrir enlace de pago</a><button type="button" class="text-action" data-order-action="copy-payment-link" data-order-id="' + Number(order.id) + '">Copiar enlace de pago</button><button type="button" class="text-action" data-order-action="send-manual-card" data-order-id="' + Number(order.id) + '">Preparar pago en WhatsApp</button>';
    if (!isClosedOrder(order)) actions += '<button type="button" class="text-action" data-order-action="cancel" data-order-id="' + Number(order.id) + '">Cancelar</button>';
    if (!isClosedOrder(order) && (order.payment_status === "paid" || order.status === "paid")) actions += '<button type="button" class="text-action" data-order-action="refund" data-order-id="' + Number(order.id) + '">Registrar devolución</button>';
    if ((order.payment_status === "paid" || order.status === "paid") && order.sales_channel !== "cash") {
      if (order.email && order.email_delivery_status !== "sent") actions += '<button type="button" class="text-action" data-order-action="delivery-email-confirm" data-order-id="' + Number(order.id) + '">Marcar correo enviado</button>';
      if (order.email) actions += '<button type="button" class="text-action" data-order-action="delivery-email" data-order-id="' + Number(order.id) + '">Reenviar correo</button>';
      if (!manualWhatsAppMode() && Number(order.whatsapp_consent)) actions += '<button type="button" class="text-action" data-order-action="delivery-whatsapp" data-order-id="' + Number(order.id) + '">Reenviar WhatsApp</button>';
    }
    if (state.session.is_owner && order.sales_channel !== "cash" && !Number(order.is_test) && (order.payment_status === "paid" || order.status === "paid") && order.holded_status && order.holded_status !== "synced") actions += '<button type="button" class="text-action" data-order-action="holded-retry" data-order-id="' + Number(order.id) + '">Reintentar Holded</button>';
    if (state.session.is_owner && Number(order.is_test)) actions += '<button type="button" class="text-action danger" data-order-action="purge-test" data-order-id="' + Number(order.id) + '">Eliminar prueba</button>';
    return actions + '</div>';
  }

  function reservationTimeMarkup(order) {
    return order.is_reservation && order.reservation_time
      ? '<small>Hora de la reserva <time>' + escapeHtml(order.reservation_time) + '</time></small>'
      : '';
  }

  function salesIcon(key) {
    var paths = {
      home: "M3 10l9-7 9 7v11h-7v-7h-4v7H3z",
      ticket: "M3 5h18v5a2 2 0 0 0 0 4v5H3v-5a2 2 0 0 0 0-4zM15 5v3m0 3v2m0 3v3",
      gallery: "M3 4h18v16H3zM3 17l6-6 4 4 3-3 5 5M16 8h.1",
      tag: "M3 3h9l9 9-9 9-9-9zM8 8h.1",
      chart: "M4 3v17h17M8 15v-4m5 4V5m5 10V8",
      camera: "M8 3h8q5 0 5 5v8q0 5-5 5H8q-5 0-5-5V8q0-5 5-5M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0M17 7h.1",
      scan: "M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5M3 12h18",
      calendar: "M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2M7 3v4m10-4v4M3 10h18",
      file: "M5 3h9l5 5v13H5zM14 3v6h5M9 13h6m-6 4h6",
      plus: "M12 5v14M5 12h14", more: "M5 12h.2M12 12h.2M19 12h.2",
      refresh: "M20 10a8 8 0 1 0-1 7M20 4v6h-6",
      search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6",
      sliders: "M3 7h3m5 0h10M3 17h10m5 0h3M11 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M18 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0",
      users: "M13 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M2 20v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1M17 5a4 4 0 0 1 0 7m1 3q4 1 4 5",
      wallet: "M20 8H5a2 2 0 0 1 0-4h13v4M3 6v12q0 2 2 2h15V8m0 4h-5v4h5",
      paid: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M7 12l3 3 7-7",
      clock: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2",
      next: "M9 5l7 7-7 7",
      phone: "M7 3H4a2 2 0 0 0-2 2q2 15 17 17a2 2 0 0 0 2-2v-4l-5-2-2 2a15 15 0 0 1-6-6l2-2z",
      copy: "M9 9h12v12H9zM15 5V3H3v12h2",
      close: "M6 6l12 12M6 18L18 6",
      edit: "M4 16L17 3l4 4L8 20l-5 1zM14 6l4 4",
      link: "M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2m3 4a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2",
      chat: "M21 12a9 9 0 0 1-13 8l-5 1 1-5a9 9 0 1 1 17-4M8 11h8m-8 4h5",
      card: "M3 5h18v14H3zM3 10h18M7 15h3"
    };
    return '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="' +
      (key === "more" ? 3.5 : 1.8) + '" stroke-linecap="round" stroke-linejoin="round"><path d="' + paths[key] + '"/></svg>';
  }

  function saleAvatar(name) {
    var parts = String(name || "").trim().split(/\s+/);
    var letters = parts[0].slice(0,1) + (parts.length > 1 ? parts[parts.length-1].slice(0,1) : "");
    return '<span class="sale-avatar" aria-hidden="true">' + escapeHtml(letters.toUpperCase() || "?") + '</span>';
  }

  function saleLinkLabel(state) {
    if (!state) return "";
    var tone = state.failed ? "failed" : state.sent ? "sent" : state.pending ? "pending" : "processing";
    return '<small class="sale-link-label" data-tone="' + tone + '" title="Enlace de pago · ' + state.label + '">' + salesIcon("link") + state.label + '</small>';
  }

  function saleLinkPanel(order, state) {
    if (!state) return "";
    var links = order.payment_link_deliveries;
    var lines = links.map(function (link) {
      var label = link.key.startsWith("group:") ? "Grupo" : formatMoney(link.amount_cents);
      if (links.length > 1 && link.key.startsWith("link:")) label = "#" + Number(link.key.slice(5)) + " · " + label;
      var text = {email:"Enviado por correo", whatsapp:"Recordatorio enviado por WhatsApp", manual:"Envío confirmado manualmente"}[link.source];
      if (!text) text = link.processing ? "Pago en curso" : link.email_status === "failed" ? "Falló el correo" :
        link.email_status === "other_recipient" ? "Enviado a un correo anterior" :
        link.email_status === "pending" ? "Correo pendiente de comprobación" : "Envío sin confirmar";
      if (link.sent_at) text += " · " + reservationDateText(link.sent_at);
      var action = !link.source && !link.processing ? "Marcar como enviado" : link.source === "manual" ? "Deshacer marca" : "";
      return '<div><small>' + label + ' · ' + escapeHtml(text) + '</small>' +
        (action ? '<button type="button" data-sale-mark="' + escapeHtml(link.key) + '" data-sale-order="' + Number(order.id) + '">' + action + '</button>' : '') + '</div>';
    }).join("");
    return '<div class="sale-links"><strong>' + salesIcon("link") + 'Enlace de pago</strong>' +
      (lines || '<small>No hay un enlace activo para el saldo pendiente.</small>') +
      '<small role="status" data-link-feedback></small></div>';
  }

  function salePayment(order, balance, method, amount) {
    if (!order.is_reservation || isClosedOrder(order) || isExpiredReservation(order)) {
      if (order.is_reservation && isExpiredReservation(order)) {
        amount = '<strong>' + formatMoney(order.total_cents) + '</strong><small>Cobrado neto ' + formatMoney(order.paid_cents) + '</small>';
      }
      return '<div class="sale-ledger">' + amount + '<small>' + method + '</small></div>';
    }
    var paid = Number(order.paid_cents || 0), total = Number(order.total_cents || 0);
    if (!total && !paid) return '<div class="sale-ledger">Invitación · Sin importe a cobrar</div>';
    var canPay = balance > 0 && !Number(order.review_cents) && !Number(order.credit_cents);
    return '<div class="sale-ledger"><div><span>Total de la reserva</span><strong>' + formatMoney(total) + '</strong></div>' +
      '<progress aria-label="Parte cobrada" max="' + Math.max(1,total) + '" value="' + Math.max(0,paid) + '"></progress>' +
      '<div><span>Pagado ' + formatMoney(paid) + '</span>' +
      (balance ? '<b>Faltan ' + formatMoney(balance) + '</b>' : '<b>Sin saldo pendiente</b>') + '</div>' +
      (paid ? '<small>' + method + '</small>' : '') +
      (canPay ? '<button type="button" class="sales-btn sales-primary" data-reservation-pay="' + Number(order.id) + '">' +
        salesIcon("card") + 'Registrar pago</button>' : '') + '</div>';
  }

  function renderOrdersRows(orders, compact) {
    if (!orders.length) return '<div class="admin-empty"><strong>No se han registrado pedidos.</strong><span>Los pedidos aparecerán aquí cuando se complete una compra.</span></div>';
    return orders.map(function (order) {
      var reference = order.redsys_order || order.test_reference || ("Pedido " + order.id);
      var displayStatus = isExpiredReservation(order) ? "expired" : isDoorPaymentPending(order) ? "door_pending" : (order.display_status || order.payment_status || order.status);
      var paymentMethod = order.payment_method === "cash" ? "Efectivo" : (order.payment_method === "bizum" ? "Bizum" : "Tarjeta");
      if(order.is_reservation){var methods=Object.keys(order.payments_by_method||{}).filter(function(m){return Number(order.payments_by_method[m])!==0;});paymentMethod=methods.length>1?'Cobros mixtos':({cash:'Efectivo',card_online:'Tarjeta online',card_present:'Tarjeta presencial',bank_transfer:'Transferencia',other:'Otros'})[methods[0]]||'Sin cobros registrados';}
      var cashStatus = order.sales_channel === "cash" ? ' · ' + (order.cash_payment_status === "paid" ? "Cobrado" : "Pendiente de cobro") : (order.sales_channel === "manual_card" ? ' · ' + (order.payment_status === "paid" ? "Cobrado con tarjeta" : "Pago con tarjeta pendiente") : "");
      var discount = Number(order.discount_amount_cents || 0);
      var amount = discount
        ? '<strong><s>' + formatMoney(order.subtotal_cents) + '</s> ' + formatMoney(order.total_cents) + '</strong><small class="admin-order-discount">' + (order.discount_code ? 'Cupón ' + escapeHtml(order.discount_code) : 'Descuento manual') + ' · −' + formatMoney(discount) + '</small>'
        : '<strong>' + formatMoney(order.total_cents) + '</strong>';
      var allergySummary = Number(order.allergy_attendee_count || 0) ? ' · ' + Number(order.allergy_attendee_count) + ' alergia' + (Number(order.allergy_attendee_count) === 1 ? '' : 's') + ' comunicada' + (Number(order.allergy_attendee_count) === 1 ? '' : 's') : '';
      var holded = order.sales_channel === "cash" ? '<small class="admin-order-holded admin-order-cash">Registro web · sin Holded</small>' : !Number(order.is_test) && order.holded_status ? '<small class="admin-order-holded">Holded: ' + escapeHtml({not_required:"No requerido",pending:"Pendiente",processing:"Procesando",synced:"Sincronizado",error:"Reintento programado",requires_review:"Revisión necesaria"}[order.holded_status] || order.holded_status) + (order.holded_document_number ? ' · ' + escapeHtml(order.holded_document_number) : '') + '</small>' : '';
      var paymentNote = orderNotes(order) ? '<small class="admin-order-cash-note">Notas: ' + escapeHtml(orderNotes(order)) + '</small>' : '';
      var channels = deliveryChannels(order);
      var emailDeliveryStatus = channels.email, whatsAppDeliveryStatus = channels.whatsapp;
      var isPaidCashOrder = order.sales_channel === "cash" && order.cash_payment_status === "paid";
      var delivery = isPaidCashOrder
        ? '<small class="admin-order-delivery"><span><strong>Entrega:</strong> ' + '<span class="admin-delivery-meta">WhatsApp Business · envío manual sin verificar</span></span></small>'
        : '<small class="admin-order-delivery"><span><strong>Entrega:</strong> ' + (emailDeliveryStatus === "no_address" ? "Sin correo" : deliveryStatusMarkup("Email", emailDeliveryStatus)) + (order.email_delivery_error ? '<span class="admin-delivery-error"> · ' + escapeHtml(order.email_delivery_error) + '</span>' : '') + '</span><span>' + deliveryStatusMarkup("WhatsApp", whatsAppDeliveryStatus) + (order.whatsapp_recipient ? '<span class="admin-delivery-meta"> · ' + escapeHtml(order.whatsapp_recipient) + '</span>' : '') + (order.whatsapp_template_name ? '<span class="admin-delivery-meta"> · ' + escapeHtml(order.whatsapp_template_name) + '</span>' : '') + (order.whatsapp_delivery_error ? '<span class="admin-delivery-error"> · ' + escapeHtml(order.whatsapp_delivery_error) + '</span>' : '') + '</span></small>';
      var places = (window.PerigalloReservations?.childMenus(order) || '') + reservationTimeMarkup(order);
      var metadata = '<small>' + escapeHtml(orderOrigin(order)) + ' · Creada: ' + escapeHtml(reservationDateText(order.created_at)) + ' · Madrid' + '</small>' +
        '<small>Contacto: ' + escapeHtml(order.phone || "Sin teléfono") + ' · ' + escapeHtml(order.email || "Sin correo") + '</small>' +
        (order.reservation_expires_at && !isSoldOrder(order) && !isClosedOrder(order) ? '<small>' + (isExpiredReservation(order) ? 'Caducó: ' : 'Caduca: ') + escapeHtml(reservationDateText(order.reservation_expires_at)) + ' · hora de Madrid</small>' : '') +
        (order.cash_payment_recorded_by ? '<small>Cobro registrado por: ' + escapeHtml(order.cash_payment_recorded_by) + '</small>' : '');
      if (isPendingReservation(order)) delivery = '<small>Reserva pendiente de pago · entradas todavía sin emitir</small>';
      if (isExpiredReservation(order)) delivery = '<small>Reserva caducada · enlace de pago no disponible</small>';
      if (order.is_reservation && isClosedOrder(order)) {
        delivery = '<small>Reserva cancelada · plazas liberadas</small>';
        amount = '<strong>' + formatMoney(order.total_cents) + '</strong><small>Cobrado neto ' + formatMoney(order.paid_cents) + '</small>';
      } else if (order.is_reservation) {
        amount = '<strong>' + formatMoney(order.total_cents) + '</strong><small>Pagado ' + formatMoney(order.paid_cents) + ' · Pendiente ' + formatMoney(order.outstanding_cents) + '</small>';
      }
      if (!compact) {
        var quantity = Number(order.ticket_quantity || 0);
        var balance = salesBalance(order);
        var linkState = paymentLinkState(order);
        var badge = order.is_reservation && window.PerigalloReservations && displayStatus !== "expired"
          ? window.PerigalloReservations.pill(order)
          : '<span class="status-pill status-' + escapeHtml(displayStatus) + '">' + escapeHtml(statusLabel(displayStatus)) + '</span>';
        var alerts = [];
        if (allergySummary) alerts.push(allergySummary.slice(3));
        if (order.occupancy_status === "pending" && !isExpiredReservation(order)) alerts.push("Plazas por confirmar");
        if (Number(order.review_cents) || Number(order.credit_cents)) alerts.push("Revisar cobro");
        if (["error","requires_review"].includes(order.holded_status)) alerts.push("Revisar Holded");
        if (isSoldOrder(order) && [channels.email,channels.whatsapp].includes("failed")) alerts.push("Envío fallido");
        if (!isClosedOrder(order) && order.reminder_link_ids?.length) alerts.push("Recordatorio de WhatsApp listo");
        var detailId = "sale-info-" + Number(order.id);
        var name = escapeHtml(order.name || "Comprador sin nombre");
        var avatar = saleAvatar(order.name);
        var status = salesEconomicState(order);
        var closed = isClosedOrder(order) || displayStatus === "expired";
        var shortState = !closed && order.is_reservation && {pending:"Pendiente",partial:"Parcial"}[status];
        var rowBadge = shortState ? '<span class="reservation-badge" data-state="' + status + '">' + shortState + '</span>' : badge;
        var tel = String(order.phone || "").replace(/[^+0-9]/g, "");
        var party = quantity + (quantity === 1 ? " plaza" : " plazas");
        return '<article class="sale-row">' +
          '<button type="button" class="sale-select" data-sale-id="' + Number(order.id) + '" aria-expanded="false" aria-controls="' + detailId + '">' +
          '<span class="sale-buyer">' + avatar + '<span><strong>' + name + (Number(order.is_test) ? ' · Prueba' : '') + '</strong>' +
          '<small>' + escapeHtml(order.phone || order.email || "Sin contacto") + '</small></span></span>' +
          '<span class="sale-places"><strong>' + party + '</strong>' + places + '</span>' +
          '<span class="sale-state" data-kind="' + escapeHtml(closed ? "closed" : status) + '">' + rowBadge + saleLinkLabel(linkState) + '</span>' +
          '<span class="sale-money"><strong>' + formatMoney(order.total_cents) + '</strong>' +
          (balance && balance !== Number(order.total_cents) ? '<small>Faltan ' + formatMoney(balance) + '</small>' : '') + '</span>' +
          '<span class="sale-chevron">' + salesIcon("next") + '</span>' +
          (alerts.length || paymentNote ? '<span class="sale-notices">' + (alerts.length ? '<small>' + alerts.join(' · ') + '</small>' : '') + paymentNote + '</span>' : '') +
          '</button>' +
          '<div class="sale-info" id="' + detailId + '" hidden>' +
          '<div class="sale-profile">' + avatar + '<div><h2>' + name + '</h2><small>' + escapeHtml(orderOrigin(order)) + ' · #' + escapeHtml(reference) + '</small></div></div>' +
          '<div class="sale-contact">' + (tel ? salesIcon("phone") + '<a href="tel:' + tel + '">' + escapeHtml(order.phone) + '</a>' +
          '<button class="sales-copy" type="button" data-sales-copy="' + escapeHtml(order.phone) + '" aria-label="Copiar teléfono" title="Copiar teléfono">' + salesIcon("copy") + '</button>' : 'Sin teléfono') +
          (order.email ? '<small>' + escapeHtml(order.email) + '</small>' : '') + '</div>' +
          '<div class="sale-party"><div>' + salesIcon("users") + party + '</div><div>' + places + '</div></div>' +
          (alerts.length ? '<p class="sale-alert">' + alerts.join(' · ') + '</p>' : '') + paymentNote +
          salePayment(order, balance, paymentMethod + cashStatus, amount) +
          saleLinkPanel(order, linkState) +
          '<div class="sale-main-action">' + orderPrimaryAction(order) + '</div>' +
          '<details class="sale-extra"><summary>Entrega y datos del pedido</summary><small>' + escapeHtml(order.event_title || "Evento por asignar") + '</small>' +
          metadata + delivery + holded + '</details>' + orderActions(order, true) + '</div></article>';
      }
      return '<article class="admin-order-row"><div><strong>' + escapeHtml(order.name || "Comprador sin nombre") + '</strong><small>' + escapeHtml(order.event_title || "Evento por asignar") + ' · ' + escapeHtml(reference) + ' · ' + paymentMethod + cashStatus + allergySummary + (Number(order.is_test) ? ' · Prueba' : '') + '</small>' + places + paymentNote + '<details class="order-more"><summary>Contacto y entrega</summary>' + metadata + holded + delivery + '</details></div><span>' + Number(order.ticket_quantity || 0) + (order.is_reservation?' plaza':' entrada') + (Number(order.ticket_quantity || 0) === 1 ? "" : "s") + '</span>' + (order.is_reservation && window.PerigalloReservations ? window.PerigalloReservations.pill(order) : '<span class="status-pill status-' + escapeHtml(displayStatus) + '">' + escapeHtml(statusLabel(displayStatus)) + '</span>') + '<span class="admin-order-amount">' + amount + '</span>' + (manualTicketWhatsAppLink(order) ? '<div class="admin-order-actions">' + manualTicketWhatsAppLink(order) + '</div>' : "") + '</article>';
    }).join("");
  }

  function showOrderAllergies(data) {
    var rows = (data.attendees || []).map(function (attendee) {
      var hasAllergies = Number(attendee.has_allergies) === 1;
      return '<div class="ticket-access-ticket-data"><strong>' + escapeHtml(attendee.attendee_name) + '</strong><span>' + escapeHtml(attendee.ticket_type_name || 'Entrada') + (attendee.public_code ? ' · ' + escapeHtml(attendee.public_code) : '') + '</span>' +
        (hasAllergies
          ? '<span><strong>Alergias:</strong> ' + escapeHtml(attendee.allergens || 'Sin detalle') + '</span><span><strong>Gravedad:</strong> ' + (Number(attendee.severe_allergy) ? 'Grave' : 'No grave') + '</span>' + (attendee.allergy_notes ? '<span><strong>Notas:</strong> ' + escapeHtml(attendee.allergy_notes) + '</span>' : '')
          : '<span>Sin alergias comunicadas.</span>') + '</div>';
    }).join("");
    var modal = document.createElement("div");
    modal.className = "ticket-access-modal";
    modal.innerHTML = '<div class="ticket-access-modal-card" role="dialog" aria-modal="true" aria-label="Alergias del pedido"><button type="button" class="ticket-access-modal-close" aria-label="Cerrar">×</button><section class="ticket-access-decision"><span class="ticket-eyebrow">Información sensible · pedido ' + escapeHtml(data.order && data.order.reference || '') + '</span><h2 class="ticket-holder-name">Alergias de los asistentes</h2><p>Consulta esta información únicamente para coordinar la atención del evento.</p>' + (rows || '<p>No hay asistentes registrados para este pedido.</p>') + '</section></div>';
    function close() { modal.remove(); }
    modal.addEventListener("click", function (event) { if (event.target === modal || event.target.closest(".ticket-access-modal-close")) close(); });
    document.body.appendChild(modal);
    modal.querySelector(".ticket-access-modal-close").focus();
  }

  function initDashboard() {
    if (!document.querySelector("[data-admin-dashboard]")) return;
    requireSession(function (sessionData) {
      if (sessionData.role === "control_acceso") {
        document.querySelector("[data-admin-dashboard]").innerHTML =
          '<section class="admin-page-heading"><div><span class="ticket-eyebrow">Operativa de puerta</span><h1>Control de <em>acceso.</em></h1><p>Esta cuenta está preparada para validar entradas y consultar el estado de acceso durante la experiencia.</p></div></section>' +
          '<section class="admin-empty"><strong>¿Vas a gestionar la puerta?</strong><span>Selecciona el evento y abre el escáner desde tu teléfono. La configuración, publicación y ventas están disponibles únicamente para la cuenta de administración.</span><a class="ticket-btn primary" href="/admin/acceso/">Abrir escáner</a></section>';
        return;
      }
      request(api + "/admin/summary").then(function (result) {
        state.events = result.summary.events || [];
        state.orders = result.summary.latest_orders || [];
        renderDashboard(result.summary, state.orders);
      }).catch(function (error) { renderPageError(error.message); });
    });
  }

  function renderEvents(events, filter, view) {
    var target = document.querySelector("[data-admin-events-list]");
    if (!target) return;
    var query = String(filter || "").trim().toLowerCase();
    var rows = window.PerigalloAdminEvents.select(events, view, query);
    if (!rows.length) {
      target.innerHTML = '<div class="admin-empty"><strong>' + (query ? 'No se han encontrado eventos en esta vista.' : view === 'past' ? 'Todavía no hay momentos pasados.' : 'No hay eventos actuales o próximos.') + '</strong><span>' + (query ? 'Prueba con otro nombre o consulta la otra vista.' : view === 'past' ? 'Aquí podrás consultar las experiencias terminadas y los eventos archivados, con sus ventas y datos.' : 'Crea una nueva experiencia o consulta el histórico en Momentos pasados.') + '</span></div>';
      return;
    }
    target.innerHTML = rows.map(function (event) { return eventCard(event, false); }).join("");
  }

  function initEvents() {
    var root = document.querySelector("[data-admin-events-page]");
    if (!root) return;
    requireSession(function () {
      var create = root.querySelector("[data-admin-create-event]");
      var createTest = root.querySelector("[data-admin-create-test-event]");
      var search = root.querySelector("[data-admin-event-search]");
      var status = root.querySelector("[data-admin-page-status]");
      var view = new URLSearchParams(window.location.search).get("vista") === "pasados" ? "past" : "current";
      root.querySelectorAll("[data-admin-event-view]").forEach(function (link) {
        if (link.getAttribute("data-admin-event-view") === view) link.setAttribute("aria-current", "page");
      });
      root.querySelector("[data-admin-event-view-description]").textContent = view === "past"
        ? "Experiencias terminadas y eventos archivados. Conserva el acceso a sus ventas y datos."
        : "Tus eventos actuales y próximos. Consulta los anteriores en Momentos pasados.";
      function showEventsStatus(message, isError) {
        if (!status) return;
        status.textContent = message;
        status.hidden = false;
        status.className = "ticket-status " + (isError ? "is-error" : "is-success");
        status.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }
      function refreshEvents(message) {
        return request(api + "/admin/events").then(function (data) {
          state.events = data.events || [];
          renderEvents(state.events, search.value, view);
          if (message) showEventsStatus(message, false);
        });
      }
      function createEvent(isTest, button) {
        button.disabled = true;
        var originalLabel = button.textContent;
        button.textContent = "Creando…";
        jsonRequest(api + "/admin/events", "POST", { title: isTest ? "Nuevo evento de prueba" : "Nuevo evento", is_test: !!isTest }).then(function (data) {
          window.location.assign("/admin/eventos/" + data.event.id + "/editar/");
        }).catch(function (error) { renderPageError(error.message); button.disabled = false; button.textContent = originalLabel; });
      }
      create.addEventListener("click", function () { createEvent(false, create); });
      createTest.addEventListener("click", function () { createEvent(true, createTest); });
      refreshEvents().then(function () {
        search.addEventListener("input", function () { renderEvents(state.events, search.value, view); });
        var newMode = new URLSearchParams(window.location.search).get("new");
        if (newMode === "1") createEvent(false, create);
        if (newMode === "test") createEvent(true, createTest);
      }).catch(function (error) { renderPageError(error.message); });
      root.addEventListener("click", function (event) {
        var button = event.target.closest("[data-event-action]");
        if (!button) return;
        var id = Number(button.getAttribute("data-event-id"));
        var action = button.getAttribute("data-event-action");
        var item = state.events.find(function (row) { return Number(row.id) === id; });
        if (!id || !item) return;
        if (action === "archive" && !window.confirm('Archivarás “' + item.title + '”. Dejará de estar a la venta y conservará todos sus datos. ¿Continuar?')) return;
        if (action === "restore" && !window.confirm('Restaurarás “' + item.title + '” como borrador. Tendrás que revisarlo y publicarlo de nuevo cuando corresponda. ¿Continuar?')) return;
        if (action === "delete" && !window.confirm('¿Eliminar definitivamente la prueba “' + item.title + '”? Se borrarán también todos sus pedidos, entradas y registros técnicos. Esta acción no se puede deshacer.')) return;
        button.disabled = true;
        var url = api + "/admin/events/" + id + (action === "delete" ? "" : "/" + action);
        jsonRequest(url, action === "delete" ? "DELETE" : "POST", {}).then(function () {
          var message = action === "delete" ? "Evento eliminado definitivamente." : action === "archive" ? "Evento archivado. Sus ventas y datos se han conservado." : "Evento restaurado como borrador.";
          return refreshEvents(message);
        }).catch(function (error) { showEventsStatus(error.message || "No se ha podido completar la acción.", true); }).finally(function () { button.disabled = false; });
      });
    });
  }

  function renderCalendarBookings(orders) {
    var people = orders.reduce(function (sum, order) { return sum + Number(order.ticket_quantity || 0); }, 0);
    return '<p class="admin-sales-event-context">' + orders.length + (orders.length === 1 ? ' reserva' : ' reservas') + ' · ' + people + (people === 1 ? ' persona' : ' personas') + '</p><div class="reservation-table-wrap"><table class="reservation-table"><thead><tr><th>Cliente</th><th>Personas</th><th>Estado</th><th>Acciones</th></tr></thead><tbody>' + orders.map(function (order) {
      var orderStatus = order.is_reservation ? ({ confirmed: 'Confirmada', pending: 'Por confirmar' }[order.occupancy_status] || statusLabel(order.occupancy_status)) : statusLabel(isDoorPaymentPending(order) ? 'door_pending' : order.payment_status || order.status);
      return '<tr><td data-label="Cliente"><strong>' + escapeHtml(order.name || 'Sin nombre') + '</strong><small>' + escapeHtml(order.phone || '') + '</small>' + reservationTimeMarkup(order) + '</td><td data-label="Personas">' + Number(order.ticket_quantity || 0) + (window.PerigalloReservations?.childMenus(order) || '') + '</td><td data-label="Estado">' + escapeHtml(orderStatus) + '</td><td data-label="Acciones">' + orderActions(order) + '</td></tr>';
    }).join('') + '</tbody></table></div>';
  }

  function initSales() {
    var root = document.querySelector("[data-admin-sales-page]");
    if (!root) return;
    requireSession(function (sessionData) {
      var search = root.querySelector("[data-admin-sales-search]");
      var view = root.querySelector("[data-admin-order-filter]");
      var economic = root.querySelector("[data-reservation-economic-filter]");
      var sort = root.querySelector("[data-sales-sort]");
      var clear = root.querySelector("[data-sales-clear]");
      var list = root.querySelector("[data-admin-orders-list]");
      var side = root.querySelector("[data-sales-side]");
      var advanced = root.querySelector("[data-sales-advanced]");
      var extra = root.querySelector("#sales-extra");
      var quick = root.querySelectorAll("[data-quick]");
      var wide = window.matchMedia("(min-width: 940px)");
      var small = window.matchMedia("(max-width: 520px)");
      var placeholder = search.placeholder;
      function setPlaceholder() { search.placeholder = small.matches ? "Buscar pedido" : placeholder; }
      small.addEventListener("change", setPlaceholder);
      setPlaceholder();
      var selectedId = null;
      var selectedButton = null;
      root.querySelectorAll("[data-icon]").forEach(node => node.innerHTML = salesIcon(node.dataset.icon));
      var more = root.querySelector(".sales-more");
      document.addEventListener("click", function (event) {
        if (!event.target.closest(".sales-more summary")) more.open = false;
      });
      more.addEventListener("keydown", function (event) {
        if (event.key === "Escape") { more.open = false; more.querySelector("summary").focus(); }
      });
      root.querySelector("[data-sales-exports-link]").onclick = function () {
        root.querySelector(".admin-sales-exports").open = true;
      };
      function toggleAdvanced(open) {
        extra.hidden = !open;
        advanced.setAttribute("aria-expanded", String(open));
      }
      advanced.onclick = () => toggleAdvanced(extra.hidden);
      quick.forEach(function (button) {
        button.onclick = function () {
          view.value = "open";
          economic.value = button.dataset.quick;
          render(search.value);
        };
      });
      function updateQuickFilters() {
        var active = salesRows(state.orders, "open", "", search.value);
        quick.forEach(function (button) {
          var key = button.dataset.quick;
          var count = key ? active.filter(o => matchesSalesEconomic(o, key)).length : active.length;
          button.querySelector("span").textContent = count;
          button.setAttribute("aria-pressed", String(view.value === "open" && economic.value === key));
        });
        var custom = view.value !== "open" || !["","due","paid","invited","link-due"].includes(economic.value) || sort.value !== defaultSort;
        advanced.classList.toggle("is-custom", custom);

      }

      // Keep just one copy of each form and its actions when switching between layouts.
      function selectSale(button) {
        if (selectedButton) {
          var previous = document.getElementById(selectedButton.getAttribute("aria-controls"));
          previous.hidden = true;
          selectedButton.setAttribute("aria-expanded", "false");
          selectedButton.parentElement.append(previous);
        }
        selectedButton = button;
        selectedId = button?.dataset.saleId || null;
        side.hidden = !button || !wide.matches;
        if (!button) return;
        var panel = document.getElementById(button.getAttribute("aria-controls"));
        button.setAttribute("aria-expanded", "true");
        if (wide.matches) {
          side.append(panel);
          side.scrollTop = 0;
        }
        panel.hidden = false;
      }
      wide.addEventListener("change", function () {
        selectSale(selectedButton || (wide.matches ? list.querySelector(".sale-select") : null));
      });
      list.addEventListener("click", function (event) {
        var button = event.target.closest(".sale-select");
        if (!button) return;
        selectSale(!wide.matches && button === selectedButton ? null : button);
        if (!wide.matches && selectedButton) button.scrollIntoView({block:"start"});
      });
      list.addEventListener("keydown", function (event) {
        if (!event.target.matches(".sale-select") || !["ArrowUp","ArrowDown"].includes(event.key)) return;
        event.preventDefault();
        var row = event.target.parentElement;
        var adjacent = event.key === "ArrowDown" ? row.nextElementSibling : row.previousElementSibling;
        var button = adjacent?.querySelector(".sale-select");
        if (button) { selectSale(button); button.focus(); }
      });
      root.addEventListener("click", async function (event) {
        var copy = event.target.closest("[data-sales-copy]");
        if (!copy) return;
        try {
          await navigator.clipboard.writeText(copy.dataset.salesCopy);
          copy.textContent = "Copiado";
          window.setTimeout(() => copy.innerHTML = salesIcon("copy"), 1700);
        } catch {
          var range = document.createRange();
          range.selectNodeContents(copy.previousElementSibling);
          window.getSelection().removeAllRanges();
          window.getSelection().addRange(range);
          copy.textContent = "Copia el número";
        }
      });
      var calendarReservations = new URLSearchParams(window.location.search).get("vista") === "reservas";
      var calendarListFocused = false;
      var defaultView = calendarReservations ? "reservations" : "open";
      var defaultSort = calendarReservations ? "name" : "";
      view.value = defaultView;
      sort.value = defaultSort;
      if (calendarReservations) toggleAdvanced(true);
      var salesEvent = root.querySelector('[data-admin-sales-event]');
      var selectedSalesEvent = Math.max(0, Number(new URLSearchParams(window.location.search).get('event')) || 0);
      var salesLoadSequence = 0;
      function salesOrdersRequest() {
        return selectedSalesEvent ? request(api + '/admin/orders?event=' + encodeURIComponent(selectedSalesEvent)) : Promise.resolve({ orders: [] });
      }
      function bindSalesEvents(events) {
        if (!salesEvent) return;
        salesEvent.innerHTML = '<option value="">Selecciona un evento</option>' + events.map(function (event) {
          return '<option value="' + Number(event.id) + '">' + escapeHtml(event.title) + ' · ' + escapeHtml(formatDate(event.starts_at, true)) + '</option>';
        }).join('');
        if (!events.some(function (event) { return Number(event.id) === selectedSalesEvent; })) { selectedSalesEvent = 0; state.orders = []; }
        salesEvent.value = selectedSalesEvent ? String(selectedSalesEvent) : '';
        salesEvent.disabled = false;
        salesEvent.addEventListener('change', function () {
          selectedSalesEvent = Number(salesEvent.value) || 0;
          selectedId = null;
          var url = new URL(window.location.href);
          if (selectedSalesEvent) url.searchParams.set('event', selectedSalesEvent); else url.searchParams.delete('event');
          window.history.replaceState(null, '', url.pathname + url.search + url.hash);
          root.querySelectorAll('[data-attendee-export-event], [data-door-list-event], [data-payment-export-event]').forEach(function (select) { select.value = salesEvent.value; });
          reload();
        });
      }
      var status = root.querySelector("[data-admin-orders-status]");
      var modal = root.querySelector("[data-admin-cash-modal]");
      var form = root.querySelector("[data-admin-cash-order-form]");
      var editModal = root.querySelector("[data-admin-order-edit-modal]");
      var editForm = root.querySelector("[data-admin-order-edit-form]");
      var cashMeta = { events: [] };
      var attendeeExportEvent = root.querySelector("[data-attendee-export-event]");
      var attendeeExportSort = root.querySelector("[data-attendee-export-sort]");
      var attendeeExportButton = root.querySelector("[data-download-attendee-list]");
      var attendeeExportStatus = root.querySelector("[data-attendee-export-status]");
      var doorListEvent = root.querySelector("[data-door-list-event]");
      var doorListButton = root.querySelector("[data-download-door-list]");
      var doorListStatus = root.querySelector("[data-door-list-status]");
      var paymentListEvent = root.querySelector("[data-payment-export-event]");
      var paymentListButton = root.querySelector("[data-download-payment-list]");
      var paymentListStatus = root.querySelector("[data-payment-list-status]");
      function renderSalesSummary(event) {
        if (window.PerigalloReservations) {
          var target = root.querySelector("[data-admin-sales-summary]");
          if (!target) return;
          var expanded = target.querySelector(".sales-breakdown")?.open;
          target.hidden = !event;
          target.innerHTML = window.PerigalloReservations.summary(state.orders,{isClosedOrder:isClosedOrder,isSoldOrder:isSoldOrder,isPendingReservation:isPendingReservation,isDoorPaymentPending:isDoorPaymentPending},event);
          target.querySelectorAll(":scope > article").forEach(function (card, index) {
            card.insertAdjacentHTML("afterbegin", salesIcon(["users","wallet","paid","clock"][index]));
          });
          if (expanded) target.querySelector(".sales-breakdown").open = true;
          return;
        }
        var summary = root.querySelector("[data-admin-sales-summary]");
        if (!summary) return;
        var paid = state.orders.filter(function (order) { return Number(order.is_test) !== 1 && !isClosedOrder(order) && (order.payment_status === "paid" || order.status === "paid"); });
        var sold = state.orders.filter(function (order) { return Number(order.is_test) !== 1 && isSoldOrder(order); });
        var doorPending = sold.filter(isDoorPaymentPending);
        var cashPaid = paid.filter(function (order) { return order.sales_channel === "cash"; });
        var reservations = state.orders.filter(function (order) { return Number(order.is_test) !== 1 && isPendingReservation(order); });
        function tickets(rows) { return rows.reduce(function (total, order) { return total + Number(order.ticket_quantity || 0); }, 0); }
        summary.innerHTML = '<article><span>Entradas vendidas</span><strong>' + tickets(sold) + '</strong><small>Incluye ventas pendientes de pago en puerta</small></article>' +
          '<article><span>Ingresos cobrados</span><strong>' + formatMoney(paid.reduce(function (total, order) { return total + Number(order.total_cents || 0); }, 0)) + '</strong><small>Web, tarjeta y efectivo cobrados</small></article>' +
          '<article><span>Efectivo cobrado</span><strong>' + tickets(cashPaid) + '</strong><small>' + formatMoney(cashPaid.reduce(function (total, order) { return total + Number(order.total_cents || 0); }, 0)) + '</small></article>' +
          '<article><span>Pago en puerta pendiente</span><strong>' + tickets(doorPending) + '</strong><small>' + formatMoney(doorPending.reduce(function (total, order) { return total + Number(order.total_cents || 0); }, 0)) + ' por cobrar</small></article>' +
          '<article><span>Reservas pendientes</span><strong>' + tickets(reservations) + ' plazas</strong><small>' + reservations.length + (reservations.length === 1 ? ' pedido · ' : ' pedidos · ') + formatMoney(reservations.reduce(function (total, order) { return total + Number(order.total_cents || 0); }, 0)) + ' por cobrar</small></article>';
      }
      function render(filter, summaryChanged) {
        root.querySelector(".sales-event-name").textContent = salesEvent.selectedOptions[0]?.textContent || "Selecciona un evento";
        var activeFilter = view.value;
        var rows = salesRows(state.orders, calendarReservations && activeFilter === "reservations" ? "open" : activeFilter, economic.value, filter, sort.value);
        clear.disabled = !search.value && !economic.value && sort.value === defaultSort && activeFilter === defaultView;
        var calendarMode = calendarReservations && activeFilter === "reservations";
        root.querySelector(".sales-filters").hidden = !selectedSalesEvent;
        updateQuickFilters();
        selectedButton = null;
        side.replaceChildren();
        side.hidden = true;
        if (!selectedSalesEvent || !rows.length) {
          list.innerHTML = '<div class="sales-empty">' + (!selectedSalesEvent ? 'Selecciona un evento para consultar sus ventas.' :
            economic.value === "link-due" ? "No hay enlaces pendientes con estos filtros." : "No hay pedidos con estos filtros.") + '</div>';
        } else if (calendarMode) {
          list.innerHTML = renderCalendarBookings(rows);
        } else {
          list.innerHTML = '<div class="sale-columns" aria-hidden="true"><span>Titular</span><span>Plazas</span><span>Estado</span><span>Total</span></div>' + renderOrdersRows(rows, false);
          var current = selectedId && list.querySelector('[data-sale-id="' + selectedId + '"]');
          selectSale(current || (wide.matches ? list.querySelector(".sale-select") : null));
        }
        if (status) {
          var filtered = activeFilter !== "open" || economic.value || search.value;
          var due = filtered ? rows.reduce((total,row) => total + salesBalance(row), 0) : 0;
          status.textContent = selectedSalesEvent ? rows.length + (rows.length === 1 ? " pedido" : " pedidos") +
            (due > 0 && activeFilter !== "tests" ? " · " + formatMoney(due) + " por cobrar" : "") +
            (economic.value === "link-due" && rows.length ? " · Sin enlace activo o sin envío confirmado. Revisa WhatsApp antes de reenviar." : "") : "";
        }
        root.querySelector("[data-open-sheets]").disabled = !selectedSalesEvent;
        var event = state.events.find(function (item) { return Number(item.id) === selectedSalesEvent; });
        if (filter === undefined || summaryChanged) renderSalesSummary(event);
        if (calendarReservations && !calendarListFocused && selectedSalesEvent) {
          list.id = "listado-reservas";
          list.setAttribute("tabindex", "-1");
          list.style.scrollMarginTop = "90px";
          list.focus({ preventScroll: true });
          list.scrollIntoView({ block: "start" });
          calendarListFocused = true;
        }
      }
      function reload() {
        var sequence = ++salesLoadSequence;
        state.orders = [];
        render(search.value, true);
        if (status && selectedSalesEvent) status.textContent = 'Cargando ventas del evento…';
        return salesOrdersRequest().then(function (data) {
          if (sequence !== salesLoadSequence) return;
          state.orders = data.orders || [];
          render(search.value, true);
        }).catch(function (error) { if (sequence === salesLoadSequence) renderPageError(error.message); });
      }
      async function markLink(order, link) {
        var result = await jsonRequest("/api/admin/orders/" + Number(order.id) + "/payment-link-delivery", "POST", {
          key:link.key, sent:!link.source, mark_id:link.mark_id, expected_revision:order.reservation_revision
        });
        var current = state.orders.find(o => Number(o.id) === Number(order.id));
        if (current) {
          current.payment_link_deliveries = result.deliveries;
          render(search.value);
        }
        return result.deliveries;
      }
      root.addEventListener("click", async function (event) {
        var button = event.target.closest("[data-sale-mark]");
        if (!button) return;
        var order = state.orders.find(o => Number(o.id) === Number(button.dataset.saleOrder));
        var link = order?.payment_link_deliveries?.find(item => item.key === button.dataset.saleMark);
        if (!link) return;
        button.disabled = true;
        try {
          await markLink(order, link);
          var target = Array.from(root.querySelectorAll("[data-sale-mark]")).find(b =>
            b.dataset.saleOrder === button.dataset.saleOrder && b.dataset.saleMark === link.key);
          (target || selectedButton || root.querySelector('[data-quick="link-due"]')).focus({preventScroll:true});
        } catch (error) {
          button.disabled = false;
          button.closest(".sale-links").querySelector("[data-link-feedback]").textContent = error.message;
        }
      });
      if(window.PerigalloReservations)window.PerigalloReservations.init({root:root,markLink:markLink,icon:salesIcon,avatar:saleAvatar,session:sessionData,read:request,request:jsonRequest,chatUrl:nativeChatUrl,selectedEvent:function(){return selectedSalesEvent;},error:renderPageError,onChange:function(data){
        var eventId=Number(data.items?.[0]?.event_id);if(eventId&&eventId!==selectedSalesEvent){salesEvent.value=String(eventId);salesEvent.dispatchEvent(new Event('change'));return;}
        var index=state.orders.findIndex(function(o){return Number(o.id)===Number(data.order.id);});if(index>=0)state.orders[index]=Object.assign({},state.orders[index],data.order);else state.orders.unshift(data.order);render(search.value, true);
      }});
      [view, economic, sort].forEach(function (control) {
        control.addEventListener("change", function () { render(search.value); });
      });
      clear.addEventListener("click", function () {
        view.value = defaultView;
        sort.value = defaultSort;
        economic.value = search.value = "";
        toggleAdvanced(false);
        render();
        search.focus();
      });
      function setCashStatus(message) {
        var target = form && form.querySelector("[data-cash-order-status]");
        if (target) target.textContent = message || "";
      }
      function closeCashModal() {
        if (modal) modal.hidden = true;
        setCashStatus("");
      }
      function setEditStatus(message, stateName) {
        var target = editForm && editForm.querySelector("[data-order-edit-status]");
        if (!target) return;
        target.textContent = message || "";
        if (stateName) target.setAttribute("data-state", stateName); else target.removeAttribute("data-state");
      }
      function closeEditModal() {
        if (editModal) editModal.hidden = true;
        setEditStatus("");
      }
      function openEditModal(order) {
        if (!editModal || !editForm || !order) return;
        var fullName = String(order.name || "").trim();
        var parts = fullName ? fullName.split(/\s+/) : [];
        var fallbackFirstName = parts.shift() || "";
        var fallbackLastName = parts.join(" ");
        var firstName = String(order.first_name || fallbackFirstName);
        var lastName = String(order.last_name || fallbackLastName);
        editForm.order_id.value = String(order.id);
        editForm.first_name.value = firstName;
        editForm.last_name.value = lastName;
        editForm.email.value = String(order.email || "");
        editForm.phone.value = String(order.phone || "");
        var cashNotes = editForm.querySelector("[data-order-edit-cash-note]");
        if (cashNotes) {
          cashNotes.hidden = order.sales_channel !== "cash";
          editForm.cash_payment_notes.value = String(order.cash_payment_notes || "");
        }
        setEditStatus("");
        editModal.hidden = false;
        editForm.first_name.focus();
      }
      function setDefaultExpiry() {
        var input = form && form.querySelector("[data-cash-expiry]");
        if (!input || input.value) return;
        var date = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
        date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
        input.value = date.toISOString().slice(0, 16);
      }
      function renderCashTicketLines() {
        var eventId = Number(form && form.event_id.value);
        var event = cashMeta.events.filter(function (row) { return Number(row.id) === eventId; })[0];
        var lines = form && form.querySelector("[data-cash-ticket-lines]");
        var manualReserve = !!(form && form.inventory_mode && form.inventory_mode.value === "manual_reserve");
        if (!lines) return;
        if (!event || !(event.ticket_types || []).length) {
          lines.innerHTML = '<p>No hay tipos de entrada disponibles para esta emisión interna.</p>';
          renderCashAttendees();
          updateCashOrderTotal();
          return;
        }
        lines.innerHTML = (event.ticket_types || []).map(function (type) {
          var available = Number(manualReserve ? type.manual_available : type.available) || 0;
          var manualOnly = ["paused", "closed", "hidden"].includes(type.status);
          var availabilityLabel = manualReserve ? ' plazas del cupo manual' : ' disponibles';
          return '<label><span><strong>' + escapeHtml(type.name) + '</strong><small>' + formatMoney(type.final_price_cents) + ' · ' + available + availabilityLabel + (manualOnly ? ' · solo venta manual' : '') + '</small></span><input type="number" min="0" max="' + Math.min(available, Number(type.max_per_order || available)) + '" value="0" data-cash-ticket-quantity data-ticket-type-id="' + Number(type.id) + '" ' + (available ? '' : 'disabled') + '></label>';
        }).join("");
        renderCashAttendees();
        updateCashOrderTotal();
      }
      function cashBuyerName() {
        return [form && form.first_name ? form.first_name.value : "", form && form.last_name ? form.last_name.value : ""].map(function (value) { return String(value || "").trim(); }).filter(Boolean).join(" ");
      }
      function renderCashAttendees() {
        var section = form && form.querySelector("[data-cash-attendees]");
        var fields = section && section.querySelector("[data-cash-attendee-fields]");
        if (!section || !fields) return;
        var previous = Array.prototype.slice.call(fields.querySelectorAll("[data-cash-attendee-name]")).map(function (input) { return { name: input.value, automatic: input.getAttribute("data-cash-attendee-auto") === "true" }; });
        var eventId = Number(form.event_id.value);
        var event = cashMeta.events.filter(function (row) { return Number(row.id) === eventId; })[0];
        var tickets = [];
        Array.prototype.slice.call(form.querySelectorAll("[data-cash-ticket-quantity]")).forEach(function (input) {
          var quantity = Math.max(0, Math.floor(Number(input.value) || 0));
          var type = event && (event.ticket_types || []).filter(function (row) { return Number(row.id) === Number(input.getAttribute("data-ticket-type-id")); })[0];
          for (var index = 0; index < quantity; index++) tickets.push(type || {});
        });
        section.hidden = !tickets.length;
        if (!tickets.length) { fields.innerHTML = ""; return; }
        var buyer = cashBuyerName();
        fields.innerHTML = tickets.map(function (type, index) {
          var position = index + 1;
          var defaultName = position === 1
            ? buyer
            : "Acompañante " + position + (buyer ? " de " + buyer : "");
          var saved = previous[index] || null;
          var name = saved ? saved.name : defaultName;
          var automatic = saved ? saved.automatic : true;
          var label = position === 1 ? "Titular" : "Acompañante " + position;
          return '<label><span>' + label + (type.name ? ' · ' + escapeHtml(type.name) : '') + '</span><input type="text" maxlength="190" required data-cash-attendee-name data-cash-attendee-auto="' + automatic + '" value="' + escapeHtml(name) + '"></label>';
        }).join("");
      }
      function cashAttendeesPayload() {
        return Array.prototype.slice.call(form.querySelectorAll("[data-cash-attendee-name]")).map(function (input) { return { name: input.value.trim() }; });
      }
      function updateCashOrderTotal() {
        var eventId = Number(form && form.event_id.value);
        var event = cashMeta.events.filter(function (row) { return Number(row.id) === eventId; })[0];
        var total = form && form.querySelector("[data-cash-order-total]");
        var amount = total && total.querySelector("[data-cash-order-total-amount]");
        var label = total && total.querySelector("[data-cash-order-total-label]");
        if (!total || !amount || !label) return;
        if (!event) { total.hidden = true; return; }
        var subtotalCents = Array.prototype.slice.call(form.querySelectorAll("[data-cash-ticket-quantity]")).reduce(function (sum, input) {
          var typeId = Number(input.getAttribute("data-ticket-type-id"));
          var type = (event.ticket_types || []).filter(function (row) { return Number(row.id) === typeId; })[0];
          var quantity = Math.max(0, Math.floor(Number(input.value) || 0));
          return sum + (type ? quantity * Number(type.final_price_cents || 0) : 0);
        }, 0);
        var discountInput = form.querySelector("[data-cash-discount]");
        var discountCents = Math.max(0, Math.round(Number((discountInput && discountInput.value) || 0) * 100) || 0);
        if (discountInput) discountInput.max = (subtotalCents / 100).toFixed(2);
        var totalCents = Math.max(0, subtotalCents - discountCents);
        label.textContent = form.payment_flow.value === "manual_card" ? "Total a cobrar con tarjeta" : (form.cash_payment_status.value === "paid" ? "Total cobrado en efectivo" : "Total pendiente de cobro");
        amount.textContent = formatMoney(totalCents);
        total.hidden = false;
      }
      function populateCashEvents() {
        var select = form && form.querySelector("[data-cash-event]");
        if (!select) return;
        select.innerHTML = '<option value="">Selecciona un evento</option>' + cashMeta.events.map(function (event) { return '<option value="' + Number(event.id) + '">' + escapeHtml(event.title) + ' · ' + escapeHtml(formatDate(event.starts_at, true)) + '</option>'; }).join("");
      }
      function setAttendeeExportStatus(message, stateName) {
        if (!attendeeExportStatus) return;
        attendeeExportStatus.textContent = message || "";
        if (stateName) attendeeExportStatus.setAttribute("data-state", stateName); else attendeeExportStatus.removeAttribute("data-state");
      }
      function populateAttendeeExportEvents() {
        var selects = [attendeeExportEvent, doorListEvent, paymentListEvent].filter(Boolean);
        if (!selects.length) return;
        var requestedEventId = Number(new URLSearchParams(window.location.search).get("event"));
        var options = '<option value="">Selecciona un evento</option>' + cashMeta.events.map(function (event) {
          return '<option value="' + Number(event.id) + '">' + escapeHtml(event.title) + ' · ' + escapeHtml(formatDate(event.starts_at, true)) + '</option>';
        }).join("");
        selects.forEach(function (select) {
          select.innerHTML = options;
          if (requestedEventId && cashMeta.events.some(function (event) { return Number(event.id) === requestedEventId; })) select.value = String(requestedEventId);
        });
      }
      function attendeeHasAllergies(attendee) { return Number(attendee.has_allergies) === 1 || String(attendee.allergens || "").trim() !== ""; }
      function attendeeObservations(attendee) {
        return [
          { label: "Alergia", value: attendee.allergy_notes },
          { label: "Menú", value: attendee.dietary_notes },
          { label: "Nota manual", value: attendee.order_notes }
        ].map(function (note) {
          var value = String(note.value || "").trim();
          return value ? note.label + ": " + value : "";
        }).filter(Boolean).join(" · ");
      }
      function attendeeDietaryPreference(attendee) {
        return ({ vegetarian: "Vegetariano", vegan: "Vegano", pescatarian: "Pescetariano", other: "Otro (ver notas)" })[attendee.dietary_preference] || "";
      }
      function attendeeHasSpecialMenu(attendee) { return String(attendee.dietary_preference || "none") !== "none"; }
      function attendeePriority(attendee) {
        if (attendeeHasAllergies(attendee)) return 0;
        return attendeeHasSpecialMenu(attendee) ? 1 : 2;
      }
      function attendeeFileName(event) {
        return String((event && event.title) || "evento").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").toLowerCase() || "evento";
      }
      function attendeePdfText(value) {
        return String(value == null ? "" : value).replace(/[\u2013\u2014]/g, "-").replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/\u2026/g, "...");
      }
      function createAttendeePdf(attendees, event, sort) {
        if (!window.jspdf || !window.jspdf.jsPDF) throw new Error("No se ha podido cargar el generador de PDF. Recarga la página e inténtalo de nuevo.");
        var pdf = new window.jspdf.jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
        var pageWidth = 297;
        var pageHeight = 210;
        var margin = 12;
        var columns = [
          { label: "#", width: 8, key: "number" },
          { label: "ASISTENTE", width: 62, key: "name" },
          { label: "ALERGIAS", width: 64, key: "allergies" },
          { label: "GRAVE", width: 16, key: "severe" },
          { label: "MENÚ ESPECIAL", width: 38, key: "dietary" },
          { label: "NOTAS", width: 73, key: "notes" }
        ];
        var orderLabel = ({ priority: "Alergias y menús especiales primero", allergies: "Alergias primero", notes: "Observaciones primero", name: "Nombre" })[sort] || "Alergias y menús especiales primero";
        function addHeading() {
          pdf.setDrawColor(0);
          pdf.setTextColor(0);
          pdf.setFont("helvetica", "bold");
          pdf.setFontSize(15);
          pdf.text("LISTADO DE ASISTENTES", margin, 13);
          pdf.setFont("helvetica", "normal");
          pdf.setFontSize(9);
          pdf.text(attendeePdfText((event && event.title) || "Evento"), margin, 19);
          pdf.text("Orden: " + orderLabel + " · " + attendees.length + (attendees.length === 1 ? " asistente" : " asistentes"), pageWidth - margin, 19, { align: "right" });
          pdf.setFontSize(7);
          pdf.text("Uso interno · Alergias, menús especiales y notas manuales · Impresión en blanco y negro", margin, 24);
          var headerY = 29;
          var x = margin;
          pdf.setFont("helvetica", "bold");
          pdf.setFontSize(7);
          columns.forEach(function (column) {
            pdf.setFillColor(235);
            pdf.rect(x, headerY, column.width, 8, "FD");
            pdf.setTextColor(0);
            pdf.text(column.label, x + 2, headerY + 5);
            x += column.width;
          });
          return headerY + 8;
        }
        function rowValues(attendee, number) {
          return {
            number: String(number),
            name: attendeePdfText(attendee.name),
            allergies: attendeePdfText(attendeeHasAllergies(attendee) ? (String(attendee.allergens || "").trim() || "Indicada sin detalle") : "Sin alergias indicadas"),
            severe: Number(attendee.severe_allergy) === 1 ? "SI" : "No",
            dietary: attendeePdfText(attendeeDietaryPreference(attendee) || "-"),
            notes: attendeePdfText(attendeeObservations(attendee))
          };
        }
        function addFooter() {
          var pages = pdf.getNumberOfPages();
          for (var page = 1; page <= pages; page++) {
            pdf.setPage(page);
            pdf.setTextColor(0);
            pdf.setFont("helvetica", "normal");
            pdf.setFontSize(7);
            pdf.text("Perigallo · listado confidencial para la operativa del evento", margin, pageHeight - 8);
            pdf.text("Página " + page + " de " + pages, pageWidth - margin, pageHeight - 8, { align: "right" });
          }
        }
        var y = addHeading();
        pdf.setFont("helvetica", "normal");
        pdf.setFontSize(8);
        attendees.forEach(function (attendee, index) {
          var values = rowValues(attendee, index + 1);
          var cells = columns.map(function (column) { return pdf.splitTextToSize(values[column.key], Math.max(4, column.width - 4)); });
          var lines = cells.reduce(function (largest, cell) { return Math.max(largest, cell.length); }, 1);
          var rowHeight = Math.max(8, lines * 3.6 + 3);
          if (y + rowHeight > pageHeight - 15) {
            pdf.addPage();
            y = addHeading();
            pdf.setFont("helvetica", "normal");
            pdf.setFontSize(8);
          }
          var x = margin;
          columns.forEach(function (column, columnIndex) {
            pdf.rect(x, y, column.width, rowHeight);
            pdf.text(cells[columnIndex], x + 2, y + 4);
            x += column.width;
          });
          y += rowHeight;
        });
        addFooter();
        pdf.save("listado-asistentes-" + attendeeFileName(event) + ".pdf");
      }
      async function loadEventSheets(eventId) {
        var event = state.events.find(function (item) { return Number(item.id) === eventId; });
        if (!event) throw new Error('Selecciona el evento para preparar las hojas.');
        // Read the entire event, independent of filters, search and pagination.
        var data = await Promise.all([
          request(api + '/admin/orders?event=' + eventId, {cache:'no-store'}),
          request(api + '/admin/events/' + eventId + '/attendees/print-list', {cache:'no-store'})
        ]);
        var active = window.PerigalloReservations.committedOrdersForEvent(data[0].orders, {isSoldOrder,isPendingReservation});
        var names = (data[1].reserved_names || []).map(function (guest) { return {...guest, status:'reserved'}; });
        return {
          title: event.title + ' · ' + formatDate(event.starts_at, true),
          slug: attendeeFileName(event),
          rows: window.PerigalloEventSheets.prepare(active, data[1].attendees.concat(names), orderNotes)
        };
      }
      window.PerigalloEventSheets.init(root,loadEventSheets);
      function downloadAttendeeList() {
        var eventId = Number(attendeeExportEvent && attendeeExportEvent.value);
        if (!eventId) { setAttendeeExportStatus("Selecciona el evento del que quieres descargar el listado.", "error"); return; }
        var event = cashMeta.events.find(function (item) { return Number(item.id) === eventId; });
        var sort = attendeeExportSort ? attendeeExportSort.value : "priority";
        attendeeExportButton.disabled = true;
        setAttendeeExportStatus("Preparando listado…");
        request(api + "/admin/events/" + eventId + "/attendees/print-list").then(function (data) {
          var attendees = (data.attendees || []).filter(function (attendee) { return attendee.status === "issued"; });
          attendees.sort(function (left, right) {
            var leftAllergies = attendeeHasAllergies(left) ? 1 : 0;
            var rightAllergies = attendeeHasAllergies(right) ? 1 : 0;
            var leftNotes = attendeeObservations(left) ? 1 : 0;
            var rightNotes = attendeeObservations(right) ? 1 : 0;
            var priority = sort === "priority" ? attendeePriority(left) - attendeePriority(right) : sort === "notes" ? rightNotes - leftNotes : sort === "allergies" ? rightAllergies - leftAllergies : 0;
            if (priority) return priority;
            if (sort === "allergies") {
              var severity = Number(right.severe_allergy) - Number(left.severe_allergy);
              if (severity) return severity;
            }
            return String(left.name || "").localeCompare(String(right.name || ""), "es");
          });
          createAttendeePdf(attendees, event, sort);
          setAttendeeExportStatus(attendees.length + (attendees.length === 1 ? " asistente incluido en el PDF." : " asistentes incluidos en el PDF."), "success");
        }).catch(function (error) {
          setAttendeeExportStatus(error.message || "No se ha podido preparar el listado.", "error");
        }).finally(function () { attendeeExportButton.disabled = false; });
      }
      function setDoorListStatus(message, stateName) {
        if (!doorListStatus) return;
        doorListStatus.textContent = message || "";
        if (stateName) doorListStatus.setAttribute("data-state", stateName); else doorListStatus.removeAttribute("data-state");
      }
      function downloadDoorList() {
        var eventId = Number(doorListEvent && doorListEvent.value);
        if (!eventId) { setDoorListStatus("Selecciona el evento del que quieres descargar la lista de puerta.", "error"); return; }
        doorListButton.disabled = true;
        setDoorListStatus("Preparando lista de invitados…");
        loadEventSheets(eventId).then(function (sheet) {
          if (!sheet.rows.length) throw new Error('No hay reservas o ventas activas en este evento.');
          var report = window.PerigalloEventSheets.makeReport(sheet.rows);
          window.PerigalloEventSheets.download(report, 'door', sheet.title, sheet.slug);
          setDoorListStatus(report.totals.people + (report.totals.people === 1 ? " persona incluida en el PDF." : " personas incluidas en el PDF."), "success");
        }).catch(function (error) {
          setDoorListStatus(error.message || "No se ha podido preparar la lista de puerta.", "error");
        }).finally(function () { doorListButton.disabled = false; });
      }
      function paymentMethodLabel(method) {
        return ({ cash: "Efectivo", bizum: "Bizum", card: "Tarjeta", card_online:"Tarjeta online",card_present:"Tarjeta presencial",bank_transfer:"Transferencia",other:"Otro",mixed:"Mixto" })[method] || "Tarjeta";
      }
      function setPaymentListStatus(message, stateName) {
        if (!paymentListStatus) return;
        paymentListStatus.textContent = message || "";
        if (stateName) paymentListStatus.setAttribute("data-state", stateName); else paymentListStatus.removeAttribute("data-state");
      }
      function createPaymentListPdf(orders, totals, event) {
        if (!window.jspdf || !window.jspdf.jsPDF) throw new Error("No se ha podido cargar el generador de PDF. Recarga la página e inténtalo de nuevo.");
        var pdf = new window.jspdf.jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
        var pageWidth = 297;
        var pageHeight = 210;
        var margin = 12;
        var columns = [
          { label: "#", width: 9, key: "number" },
          { label: "CLIENTE", width: 59, key: "customer" },
          { label: "PEDIDO", width: 36, key: "reference" },
          { label: "ENTRADAS", width: 20, key: "tickets" },
          { label: "PAGO", width: 30, key: "method" },
          { label: "IMPORTE", width: 30, key: "amount" },
          { label: "NOTAS", width: 89, key: "notes" }
        ];
        function addHeading() {
          pdf.setDrawColor(0);
          pdf.setTextColor(0);
          pdf.setFont("helvetica", "bold");
          pdf.setFontSize(15);
          pdf.text("LISTADO DE COBROS", margin, 13);
          pdf.setFont("helvetica", "normal");
          pdf.setFontSize(9);
          pdf.text(attendeePdfText((event && event.title) || "Evento"), margin, 19);
          pdf.text(orders.length + (orders.length === 1 ? " pedido cobrado" : " pedidos cobrados"), pageWidth - margin, 19, { align: "right" });
          var summary = "Total: " + formatMoney(totals.total_cents) + " · Efectivo: " + formatMoney(totals.cash_cents) + " · Tarjeta: " + formatMoney(totals.card_cents);
          if(Number(totals.bank_transfer_cents||0))summary+=" · Transferencia: "+formatMoney(totals.bank_transfer_cents);
          if(Number(totals.other_cents||0))summary+=" · Otros: "+formatMoney(totals.other_cents);
          if (Number(totals.bizum_cents || 0) > 0) summary += " · Bizum: " + formatMoney(totals.bizum_cents);
          pdf.setFontSize(7);
          pdf.text(summary, margin, 24);
          var headerY = 29;
          var x = margin;
          pdf.setFont("helvetica", "bold");
          columns.forEach(function (column) {
            pdf.setFillColor(235);
            pdf.rect(x, headerY, column.width, 8, "FD");
            pdf.setTextColor(0);
            pdf.text(column.label, x + 2, headerY + 5);
            x += column.width;
          });
          return headerY + 8;
        }
        function addFooter() {
          var pages = pdf.getNumberOfPages();
          for (var page = 1; page <= pages; page++) {
            pdf.setPage(page);
            pdf.setTextColor(0);
            pdf.setFont("helvetica", "normal");
            pdf.setFontSize(7);
            pdf.text("Perigallo · listado interno de cobros", margin, pageHeight - 8);
            pdf.text("Página " + page + " de " + pages, pageWidth - margin, pageHeight - 8, { align: "right" });
          }
        }
        var y = addHeading();
        pdf.setFont("helvetica", "normal");
        pdf.setFontSize(8);
        orders.forEach(function (order, index) {
          var values = {
            number: String(index + 1),
            customer: attendeePdfText(order.customer_name || "Sin nombre"),
            reference: attendeePdfText(order.order_reference || "—"),
            tickets: String(order.ticket_quantity || 0),
            method: paymentMethodLabel(order.payment_method),
            amount: attendeePdfText(formatMoney(order.total_cents)),
            notes: attendeePdfText(order.notes || "—")
          };
          var cells = columns.map(function (column) { return pdf.splitTextToSize(values[column.key], Math.max(4, column.width - 4)); });
          var lines = cells.reduce(function (largest, cell) { return Math.max(largest, cell.length); }, 1);
          var rowHeight = Math.max(8, lines * 3.6 + 3);
          if (y + rowHeight > pageHeight - 15) {
            pdf.addPage();
            y = addHeading();
            pdf.setFont("helvetica", "normal");
            pdf.setFontSize(8);
          }
          var x = margin;
          columns.forEach(function (column, columnIndex) {
            pdf.rect(x, y, column.width, rowHeight);
            pdf.text(cells[columnIndex], x + 2, y + 4);
            x += column.width;
          });
          y += rowHeight;
        });
        addFooter();
        pdf.save("listado-cobros-" + attendeeFileName(event) + ".pdf");
      }
      function downloadPaymentList() {
        var eventId = Number(paymentListEvent && paymentListEvent.value);
        if (!eventId) { setPaymentListStatus("Selecciona el evento del que quieres descargar el listado de cobros.", "error"); return; }
        var event = cashMeta.events.find(function (item) { return Number(item.id) === eventId; });
        paymentListButton.disabled = true;
        setPaymentListStatus("Preparando listado de cobros…");
        request(api + "/admin/events/" + eventId + "/payments/print-list").then(function (data) {
          var orders = data.orders || [];
          if (!orders.length) throw new Error("No hay pedidos cobrados con entradas activas para este evento.");
          createPaymentListPdf(orders, data.totals || {}, event);
          setPaymentListStatus(orders.length + (orders.length === 1 ? " pedido incluido en el PDF." : " pedidos incluidos en el PDF."), "success");
        }).catch(function (error) {
          setPaymentListStatus(error.message || "No se ha podido preparar el listado de cobros.", "error");
        }).finally(function () { paymentListButton.disabled = false; });
      }
      function openCashModal(mode) {
        if (!modal) return;
        var manualReserve = mode === "manual_reserve";
        form.inventory_mode.value = manualReserve ? "manual_reserve" : "cash";
        form.payment_flow.value = "cash";
        form.cash_payment_status.value = "reserved";
        var title = modal.querySelector("[data-cash-order-title]");
        var description = modal.querySelector("[data-cash-order-description]");
        if (title) title.textContent = manualReserve ? "Entrada manual" : "Entrada en efectivo";
        if (description) description.textContent = manualReserve
          ? "Genera y envía las entradas desde el cupo manual, estén pagadas o pendientes de cobro. Si pagan después, podrás registrar el cobro desde el pedido."
          : "Marca si ya ha pagado o si queda pendiente. Solo una reserva pendiente tiene fecha de caducidad. Las entradas se abren en WhatsApp para enviarlas manualmente.";
        var submit = form.querySelector('[type="submit"]');
        if (submit) submit.textContent = "Generar y abrir WhatsApp";
        modal.hidden = false;
        renderCashTicketLines();
        updateCashPaymentFields();
        updateCashOrderTotal();
        form.querySelector('[name="first_name"]').focus();
      }
      function updateCashPaymentFields() {
        var expiry = form.querySelector("[data-cash-expiry-wrap]");
        var manualCard = form.payment_flow.value === "manual_card";
        var immediateManual = form.inventory_mode.value === "manual_reserve" && !manualCard;
        var reserved = manualCard || (!immediateManual && form.cash_payment_status.value === "reserved");
        var paymentWrap = form.querySelector("[data-cash-payment-wrap]");
        var cardNote = form.querySelector("[data-manual-card-payment-note]");
        if (paymentWrap) paymentWrap.hidden = manualCard;
        if (cardNote) cardNote.hidden = !manualCard;
        expiry.hidden = !reserved;
        form.reservation_expires_at.required = reserved;
        if (reserved) setDefaultExpiry();
        updateCashOrderTotal();
      }
      function actionMessage(action) {
        if (action === "cancel") return "Cancelar las entradas de este pedido impedirá su acceso. No realiza ningún abono. ¿Continuar?";
        if (action === "refund") return "Registra la devolución solo cuando el abono ya se haya realizado en Redsys/TPV. Esta acción revoca las entradas, pero no devuelve dinero automáticamente. ¿Confirmar?";
        if (action === "holded-retry") return "Se volverá a dejar el pedido en cola para Holded. No se emitirá ningún documento desde el navegador. ¿Continuar?";
        if (action === "confirm-door") return "Se confirmarán las entradas como vendidas, sin caducidad y pendientes de pago en puerta. No se registrará ningún cobro. ¿Continuar?";
        if (action === "cash-payment") return "¿Confirmas que ya se ha recibido el pago en efectivo? El pedido se sumará a las ventas cobradas.";
        if (action === "send-cash") return "Se abrirá WhatsApp con el enlace de las entradas preparado. ¿Continuar?";
        if (action === "send-manual-card") return "Se abrirá WhatsApp con el enlace seguro de pago por tarjeta. ¿Continuar?";
        if (action === "copy-payment-link") return "Se copiará el enlace seguro de pago por tarjeta. ¿Continuar?";
        if (action === "delivery-email") return "Se programará un nuevo correo con el mismo PDF de entradas. ¿Continuar?";
        if (action === "delivery-email-confirm") return "Confirma esto solo si sabes que el correo ya llegó. No se enviará ningún mensaje nuevo. ¿Marcar como enviado?";
        if (action === "delivery-whatsapp") return "Se programará un nuevo WhatsApp con el mismo PDF de entradas. ¿Continuar?";
        return "Eliminarás definitivamente este pedido de prueba y todas sus entradas. No se puede deshacer. ¿Continuar?";
      }
      Promise.all([salesOrdersRequest(), request(api + "/admin/cash-orders/meta"), request(api + "/admin/whatsapp/template-status"), request(api + "/admin/events")]).then(function (data) {
        state.orders = data[0].orders || [];
        cashMeta = data[1] || { events: [] };
        var templateStatus = root.querySelector("[data-admin-whatsapp-template-status]");
        if (templateStatus) {
          var template = data[2] && data[2].template || {};
          var labels = {not_configured:"No configurada",not_created:"No creada",in_review:"En revisión",approved:"Aprobada",rejected:"Rechazada",paused:"Pausada",disabled:"Deshabilitada",unknown:"Estado desconocido"};
          templateStatus.textContent = "Plantilla de WhatsApp · " + (template.template || "entradas_perigallo_confirmadas_v1") + ": " + (labels[template.status] || template.status || "Sin estado") + (template.reason ? " · " + template.reason : "");
          if (manualWhatsAppMode()) templateStatus.textContent = "WhatsApp Business · Envío manual de entradas. Descarga el PDF desde Compartir y adjúntalo en el chat. Envío automático pendiente de coexistencia de Meta.";
        }
        populateCashEvents();
        populateAttendeeExportEvents();
        state.events = data[3].events || [];
        bindSalesEvents(state.events);
        render();
        var refresh = root.querySelector("[data-refresh-sales]");
        if (refresh) refresh.addEventListener("click", function () {
          refresh.disabled = true;
          reload().finally(function () { refresh.disabled = false; });
        });
        search.addEventListener("input", function () { render(search.value); });
        root.querySelectorAll("[data-open-cash-order]").forEach(function (button) { button.addEventListener("click", function () { openCashModal("cash"); }); });
        root.querySelectorAll("[data-open-manual-order]").forEach(function (button) { button.addEventListener("click", function () { openCashModal("manual_reserve"); }); });
        if (attendeeExportButton) attendeeExportButton.addEventListener("click", downloadAttendeeList);
        if (doorListButton) doorListButton.addEventListener("click", downloadDoorList);
        if (paymentListButton) paymentListButton.addEventListener("click", downloadPaymentList);
        root.querySelectorAll("[data-close-cash-order]").forEach(function (button) { button.addEventListener("click", closeCashModal); });
        modal.addEventListener("click", function (event) { if (event.target === modal) closeCashModal(); });
        root.querySelectorAll("[data-close-order-edit]").forEach(function (button) { button.addEventListener("click", closeEditModal); });
        if (editModal) editModal.addEventListener("click", function (event) { if (event.target === editModal) closeEditModal(); });
        form.event_id.addEventListener("change", renderCashTicketLines);
        form.cash_payment_status.addEventListener("change", updateCashPaymentFields);
        form.addEventListener("input", function (event) {
          if (event.target.matches("[data-cash-ticket-quantity]")) {
            renderCashAttendees();
            updateCashOrderTotal();
          } else if (event.target.matches("[data-cash-discount]")) {
            updateCashOrderTotal();
          } else if (event.target.matches('[name="first_name"], [name="last_name"]')) {
            var buyer = cashBuyerName();
            var attendeeInputs = Array.prototype.slice.call(form.querySelectorAll("[data-cash-attendee-name]"));
            attendeeInputs.filter(function (input) { return input.getAttribute("data-cash-attendee-auto") === "true"; }).forEach(function (input) {
              var position = attendeeInputs.indexOf(input) + 1;
              input.value = position === 1 ? buyer : "Acompañante " + position + (buyer ? " de " + buyer : "");
            });
          } else if (event.target.matches("[data-cash-attendee-name]")) {
            event.target.setAttribute("data-cash-attendee-auto", "false");
          }
        });
        updateCashPaymentFields();
        form.addEventListener("submit", function (event) {
          event.preventDefault();
          var items = Array.prototype.slice.call(form.querySelectorAll("[data-cash-ticket-quantity]")).map(function (input) { return { ticket_type_id: Number(input.getAttribute("data-ticket-type-id")), quantity: Number(input.value || 0) }; }).filter(function (item) { return item.quantity > 0; });
          if (!items.length) { setCashStatus("Selecciona al menos una entrada."); return; }
          var submit = form.querySelector('[type="submit"]');
          var payload = { event_id: Number(form.event_id.value), first_name: form.first_name.value.trim(), last_name: form.last_name.value.trim(), phone: form.phone.value.trim(), cash_payment_status: form.cash_payment_status.value, payment_flow: form.payment_flow.value, reservation_expires_at: form.reservation_expires_at.value, cash_discount_euros: form.cash_discount_euros.value, cash_payment_notes: form.cash_payment_notes.value.trim(), inventory_mode: form.inventory_mode.value, attendees: cashAttendeesPayload(), items: items };
          submit.disabled = true;
          setCashStatus("Generando pedido…");
          jsonRequest(api + "/admin/cash-orders", "POST", payload).then(function (result) {
            var draft = new URL(result.whatsapp_url);
            form.reset(); renderCashTicketLines(); closeCashModal(); reload();
            window.location.assign(nativeChatUrl(draft.pathname.slice(1).replace(/^00/, ""), draft.searchParams.get("text")));
          }).catch(function (error) { setCashStatus(error.message || "No se ha podido generar el pedido."); }).finally(function () { submit.disabled = false; });
        });
        if (editForm) editForm.addEventListener("submit", function (event) {
          event.preventDefault();
          var orderId = Number(editForm.order_id.value);
          if (!orderId) return;
          var submit = editForm.querySelector('[type="submit"]');
          var payload = {
            first_name: editForm.first_name.value.trim(),
            last_name: editForm.last_name.value.trim(),
            email: editForm.email.value.trim(),
            phone: editForm.phone.value.trim(),
            cash_payment_notes: editForm.cash_payment_notes.value.trim()
          };
          submit.disabled = true;
          setEditStatus("Guardando corrección…");
          jsonRequest(api + "/admin/orders/" + orderId + "/contact", "PUT", payload).then(function () {
            closeEditModal();
            reload();
          }).catch(function (error) { setEditStatus(error.message || "No se han podido guardar los cambios.", "error"); }).finally(function () { submit.disabled = false; });
        });
        root.addEventListener("click", function (event) {
          var allergiesButton = event.target.closest("[data-order-allergies]");
          if (allergiesButton) {
            var allergiesOrderId = Number(allergiesButton.getAttribute("data-order-id"));
            if (!allergiesOrderId) return;
            allergiesButton.disabled = true;
            request(api + "/admin/orders/" + allergiesOrderId + "/attendees").then(showOrderAllergies).catch(function (error) { renderPageError(error.message); }).finally(function () { allergiesButton.disabled = false; });
            return;
          }
          var button = event.target.closest("[data-order-action]");
          if (!button) return;
          var action = button.getAttribute("data-order-action");
          var id = Number(button.getAttribute("data-order-id"));
          if (action === "edit") {
            var editableOrder = (state.orders || []).find(function (order) { return Number(order.id) === id; });
            if (editableOrder) openEditModal(editableOrder);
            return;
          }
          if (id && action === "send-manual-card" && ["127.0.0.1", "localhost"].indexOf(window.location.hostname) !== -1) {
            var localOrder = (state.orders || []).find(function(order){return Number(order.id) === id;});
            if(localOrder && canOpenPayment(localOrder)) openLocalPaymentShare(localOrder,button);
            return;
          }
          if (action === "copy-payment-link") {
            var copyOrder = state.orders.find(function (order) { return Number(order.id) === id; });
            if (!copyOrder || !canOpenPayment(copyOrder)) return;
            navigator.clipboard.writeText(manualCardPaymentUrl(copyOrder)).then(function () { button.textContent = "Enlace copiado"; }).catch(function () { renderPageError("No se ha podido copiar el enlace de pago."); });
            return;
          }
          if (action === "send-manual-card") {
            var paymentOrder = state.orders.find(function (order) { return Number(order.id) === id; });
            if (!paymentOrder || !canOpenPayment(paymentOrder)) return;
            window.location.assign(cashWhatsAppUrl(paymentOrder));
            return;
          }
          if (!id || !window.confirm(actionMessage(action))) return;
          if (action === "send-cash") {
            var cashOrder = (state.orders || []).find(function (order) { return Number(order.id) === id; });
            if (cashOrder) window.location.assign(cashWhatsAppUrl(cashOrder));
            return;
          }
          var holdedConfirmation = false;
          if (action === "holded-retry") {
            var holdedOrder = (state.orders || []).find(function (order) { return Number(order.id) === id; });
            if (holdedOrder && holdedOrder.holded_status === "requires_review" && !holdedOrder.holded_document_id) {
              holdedConfirmation = window.confirm("Este pedido pudo quedarse interrumpido mientras Holded creaba el documento. Busca primero la referencia Redsys en Holded. Pulsa Aceptar solo si has comprobado que NO existe documento ni pago; de lo contrario, cancela.");
              if (!holdedConfirmation) return;
            }
          }
          button.disabled = true;
          var url = api + "/admin/orders/" + id + (action === "cancel" ? "/cancel" : action === "refund" ? "/record-refund" : action === "holded-retry" ? "/holded/retry" : action === "confirm-door" ? "/confirm-door" : action === "cash-payment" ? "/cash-payment" : action === "send-cash" ? "/send-cash" : action === "delivery-email" ? "/delivery/email/retry" : action === "delivery-email-confirm" ? "/delivery/email/confirm" : action === "delivery-whatsapp" ? "/delivery/whatsapp/retry" : "/test");
          var method = action === "purge-test" ? "DELETE" : "POST";
          var note = action === "cash-payment" ? window.prompt("Apunte del cobro en efectivo (opcional):", "") : null;
          if (action === "cash-payment" && note === null) { button.disabled = false; return; }
          var body = action === "refund" ? { confirmed: true } : action === "cash-payment" ? { cash_payment_notes: note || "" } : action === "holded-retry" ? { confirm_no_external_document: holdedConfirmation } : {};
          jsonRequest(url, method, body).then(function () { reload(); }).catch(function (error) { renderPageError(error.message); }).finally(function () { button.disabled = false; });
        });
      }).catch(function (error) { renderPageError(error.message); });
    });
  }

  function holdedStatus(status) {
    return ({
      not_required: { label: "No requerido", tone: "neutral" },
      pending: { label: "Pendiente", tone: "pending" },
      processing: { label: "Procesando", tone: "pending" },
      synced: { label: "Sincronizado", tone: "synced" },
      error: { label: "Reintento programado", tone: "error" },
      requires_review: { label: "Revisión necesaria", tone: "review" }
    })[status] || { label: status || "Sin estado", tone: "neutral" };
  }

  function isFiscalOrder(order) {
    return Number(order.is_test) !== 1 && order.sales_channel !== "cash" && order.environment === "production" && (order.holded_by_receipt || order.payment_status === "paid" || order.status === "paid");
  }

  function billingOrderRow(order) {
    var fiscal = holdedStatus(order.holded_status);
    var reference = order.redsys_order || order.test_reference || ("Pedido " + order.id);
    var byReceipt = order.holded_by_receipt;
    var amounts = order.payments_by_method || {};
    var collected = byReceipt ? Number(amounts.card_online || 0) + Number(amounts.card_present || 0) : order.total_cents;
    var documentType = byReceipt ? "Tickets de tarjeta" : order.holded_document_type === "invoice" ? "Factura" : order.holded_document_type === "salesreceipt" ? "Recibo simplificado" : "Pendiente de determinar";
    var document = order.holded_document_number ? documentType + " · " + order.holded_document_number : documentType;
    var detail = order.holded_last_error
      ? '<small class="admin-billing-detail is-warning">' + escapeHtml(order.holded_last_error) + '</small>'
      : order.holded_synced_at
        ? '<small class="admin-billing-detail">Sincronizado ' + escapeHtml(formatDate(order.holded_synced_at, true)) + '</small>'
        : order.holded_next_attempt_at
          ? '<small class="admin-billing-detail">Próximo intento ' + escapeHtml(formatDate(order.holded_next_attempt_at, true)) + '</small>'
          : '';
    var retry = !byReceipt && order.holded_status !== "synced"
      ? '<button type="button" class="text-action" data-billing-retry="' + Number(order.id) + '">Preparar reintento</button>'
      : '';
    return '<article class="admin-billing-row">' +
      '<div><strong>' + escapeHtml(order.name || "Comprador sin nombre") + '</strong><small>' + escapeHtml(order.event_title || "Evento por asignar") + ' · ' + escapeHtml(reference) + (byReceipt ? ' · Cobros por separado' : ' · Cobrado ' + escapeHtml(formatDate(order.paid_at, true))) + '</small>' + detail + '</div>' +
      '<span>' + escapeHtml(document) + (byReceipt ? '<small>Por movimiento</small>' : Number(order.billing_requested) ? '<small>Datos fiscales solicitados</small>' : '<small>Venta de entrada</small>') + '</span>' +
      '<span class="admin-billing-amount">' + escapeHtml(formatMoney(collected)) + '</span>' +
      '<span class="admin-billing-status is-' + escapeHtml(fiscal.tone) + '">' + escapeHtml(fiscal.label) + '</span>' +
      '<div class="admin-billing-actions"><a class="text-action" href="/admin/ventas/?order=' + Number(order.id) + '">Ver venta</a>' + retry + '</div>' +
    '</article>';
  }

  function renderBilling(root, health, orders, filter) {
    var fiscalOrders = orders.filter(isFiscalOrder);
    var counts = fiscalOrders.reduce(function (total, order) {
      var key = order.holded_status || "not_required";
      total[key] = (total[key] || 0) + 1;
      return total;
    }, {});
    var activeFilter = filter || "all";
    var rows = fiscalOrders.filter(function (order) { return activeFilter === "all" || order.holded_status === activeFilter; });
    var integration = health.configuration || {};
    var integrationState = integration.enabled && !integration.dry_run && integration.configured
      ? "Conexión operativa"
      : integration.dry_run ? "Modo seguro · sin emisión" : "Configuración pendiente";
    var missing = integration.missing && integration.missing.length
      ? '<p class="admin-billing-warning">Faltan variables: ' + escapeHtml(integration.missing.join(", ")) + '</p>'
      : '';
    var filters = [["all", "Todas"], ["pending", "Pendientes"], ["synced", "Sincronizadas"], ["requires_review", "Revisión"], ["error", "Errores"]];
    root.innerHTML =
      '<header class="admin-page-heading admin-page-heading-compact"><div><span class="ticket-eyebrow">Administración financiera</span><h1>Facturación y <em>Holded.</em></h1><p>Cada venta real de entradas se refleja aquí y se sincroniza de forma asíncrona con Holded. El cobro en Redsys no depende de esta sincronización.</p></div><a class="ticket-btn" href="/admin/ventas/">Ver pedidos y ventas</a></header>' +
      '<section class="admin-billing-health"><div><span class="ticket-eyebrow">Estado de integración</span><strong>' + escapeHtml(integrationState) + '</strong><p>Entorno Holded: ' + escapeHtml(integration.environment || "production") + ' · ' + (integration.configured ? "Configuración completa" : "Revisión de configuración requerida") + '</p>' + missing + '</div><div><span class="ticket-eyebrow">Flujo de venta</span><p>Redsys confirma el pago → Perigallo registra el pedido → la cola crea el documento en Holded → el cron registra el pago.</p><small>Los reintentos no emiten documentos desde el navegador.</small></div></section>' +
      '<section class="admin-stat-grid admin-billing-stats" aria-label="Resumen de facturación"><article><span>Ventas cobradas</span><strong>' + fiscalOrders.length + '</strong><small>Pedidos reales en producción</small></article><article><span>Sincronizadas</span><strong>' + Number(counts.synced || 0) + '</strong><small>Documentos vinculados en Holded</small></article><article><span>Pendientes</span><strong>' + (Number(counts.pending || 0) + Number(counts.processing || 0)) + '</strong><small>Esperan al cron de Holded</small></article><article><span>Revisión</span><strong>' + (Number(counts.requires_review || 0) + Number(counts.error || 0)) + '</strong><small>Requieren atención administrativa</small></article></section>' +
      '<section class="admin-dashboard-section"><div class="admin-section-label"><div><span class="ticket-eyebrow">Documentos de ventas</span><h2>Seguimiento fiscal</h2></div><button type="button" class="text-action" data-billing-refresh>Actualizar estado</button></div>' +
      '<div class="admin-filter-group admin-billing-filters">' + filters.map(function (item) { return '<button type="button" data-billing-filter="' + item[0] + '"' + (activeFilter === item[0] ? ' class="is-active"' : '') + '>' + item[1] + ' <span>' + (item[0] === "all" ? fiscalOrders.length : Number(counts[item[0]] || 0)) + '</span></button>'; }).join("") + '</div>' +
      '<div class="admin-billing-list">' + (rows.length ? rows.map(billingOrderRow).join("") : '<div class="admin-empty"><strong>No hay ventas en este estado.</strong><span>Las ventas reales cobradas mediante el checkout aparecerán aquí cuando Redsys las confirme.</span></div>') + '</div></section>';
  }

  function initBilling() {
    var root = document.querySelector("[data-admin-billing-page]");
    if (!root) return;
    requireSession(function (sessionData) {
      if (!sessionData.is_owner) {
        root.innerHTML = '<section class="admin-empty"><strong>Acceso restringido.</strong><span>La facturación y la integración con Holded solo están disponibles para la cuenta propietaria.</span></section>';
        return;
      }
      var activeFilter = "all";
      function reload() {
        root.setAttribute("aria-busy", "true");
        Promise.all([request(api + "/admin/holded/health"), request(api + "/admin/orders")]).then(function (result) {
          state.orders = result[1].orders || [];
          renderBilling(root, result[0].holded || {}, state.orders, activeFilter);
        }).catch(function (error) { renderPageError(error.message || "No se ha podido cargar la facturación."); })
          .finally(function () { root.removeAttribute("aria-busy"); });
      }
      root.addEventListener("click", function (event) {
        var filter = event.target.closest("[data-billing-filter]");
        if (filter) { activeFilter = filter.getAttribute("data-billing-filter") || "all"; reload(); return; }
        if (event.target.closest("[data-billing-refresh]")) { reload(); return; }
        var retry = event.target.closest("[data-billing-retry]");
        if (!retry) return;
        var orderId = Number(retry.getAttribute("data-billing-retry"));
        if (!orderId || !window.confirm("El pedido se volverá a dejar en cola para Holded. No se emitirá ningún documento desde el navegador. ¿Continuar?")) return;
        var order = (state.orders || []).find(function (item) { return Number(item.id) === orderId; });
        var holdedConfirmation = false;
        if (order && order.holded_status === "requires_review" && !order.holded_document_id) {
          holdedConfirmation = window.confirm("Busca primero la referencia Redsys en Holded. Confirma solo si has comprobado que no existe documento ni pago. Si existe, cancela y conserva el pedido para revisión.");
          if (!holdedConfirmation) return;
        }
        retry.disabled = true;
        jsonRequest(api + "/admin/orders/" + orderId + "/holded/retry", "POST", { confirm_no_external_document: holdedConfirmation }).then(reload).catch(function (error) { renderPageError(error.message); }).finally(function () { retry.disabled = false; });
      });
      reload();
    });
  }

  function leadStatusLabel(status) {
    return ({ new: "Nueva", contacted: "Contactada", follow_up: "En seguimiento", proposal_sent: "Propuesta enviada", closed: "Cerrada", discarded: "Descartada" })[status] || status;
  }

  function leadAnswers(answers) {
    var labels = new Map(Object.entries({
      answers:"Respuestas",multi_select:"Preferencias",ranking:"Prioridades",years_together:"Años juntos",
      age_1:"Edad 1",age_2:"Edad 2","q-n1":"Nombre","q-n2":"Nombre de la pareja","q-email":"Correo",
      "q-tel":"Teléfono","q-invitados-estimado":"Invitados previstos","q-inv-ninos-n":"Niños",
      "q-fecha-alt":"Fecha alternativa","tipo-boda":"Tipo de celebración"
    }));
    function format(value) {
      if (value == null || value === "") return "";
      if (typeof value === "boolean") return value ? "Sí" : "No";
      if (typeof value !== "object") return escapeHtml(value);
      if (Array.isArray(value)) return value.map(format).filter(Boolean).join(" · ");
      var rows = Object.entries(value).map(function ([key, item]) {
        var answer = format(item);
        if (!answer) return "";
        var title = labels.get(key) || key.replace(/^q-/, "").replace(/[-_]/g, " ");
        return '<div><dt>' + escapeHtml(title) + '</dt><dd>' + answer + '</dd></div>';
      }).join("");
      return rows ? '<dl>' + rows + '</dl>' : "";
    }
    var content = format(answers);
    return content ? '<div class="lead-answers">' + content + '</div>' : '<p>Sin respuestas adicionales.</p>';
  }

  function renderLeadFormAdmin(root, settings, requests, selected) {
    var selectedDetail = selected ? '<section class="admin-dashboard-section"><div class="admin-section-label"><div>'+
      '<span class="ticket-eyebrow">Solicitud ' + escapeHtml(selected.public_reference) + '</span><h2>' +
      escapeHtml(selected.name) + (selected.partner_name ? ' y ' + escapeHtml(selected.partner_name) : '') +
      '</h2></div><button class="text-action" type="button" data-lead-close-detail>Cerrar ficha</button></div>'+
      '<article class="lead-card"><p><strong>Contacto</strong><br>' + escapeHtml(selected.email || 'Sin correo') +
      '<br>' + escapeHtml(selected.phone || 'Sin teléfono') + '</p><p><strong>Evento</strong><br>' +
      escapeHtml(selected.event_type) + ' · ' + escapeHtml(selected.event_date || 'Fecha por definir') + '<br>' +
      (selected.guest_count ? escapeHtml(selected.guest_count)+' invitados' : 'Asistentes por definir') +
      '</p><p><strong>Aviso por correo</strong><br>' +
      (selected.email_status === 'sent' ? 'Enviado' : selected.email_status === 'failed' ? 'Fallido' : 'Pendiente') +
      (selected.email_error ? ' · ' + escapeHtml(selected.email_error) : '') + '</p>'+
      '<label class="admin-search"><span>Estado comercial</span><select data-lead-detail-status>' +
      ["new", "contacted", "follow_up", "proposal_sent", "closed", "discarded"].map(function (status) {
        return '<option value="' + status + '"' + (selected.status === status ? ' selected' : '') + '>' + leadStatusLabel(status) + '</option>';
      }).join('') + '</select></label>' + leadAnswers(selected.answers) + '</article></section>' : '';
    var rows = requests.length ? requests.map(function (requestItem) {
      return '<article class="admin-order-row"><div><strong>' + escapeHtml(requestItem.name) + (requestItem.partner_name ? ' y ' + escapeHtml(requestItem.partner_name) : '') + '</strong><small>Recibida ' + escapeHtml(formatDate(requestItem.created_at, true)) + ' · ' + escapeHtml(requestItem.event_type) + ' · ' + escapeHtml(requestItem.event_date || 'Fecha por definir') + ' · ' + escapeHtml(requestItem.public_reference) + '</small></div><span>' + escapeHtml(requestItem.guest_count || '—') + ' invitados</span><span class="status-pill status-' + escapeHtml(requestItem.status) + '">' + escapeHtml(leadStatusLabel(requestItem.status)) + '</span><span>' + (requestItem.email_status === 'sent' ? 'Email enviado' : requestItem.email_status === 'failed' ? 'Email fallido' : 'Email pendiente') + '</span><button type="button" class="text-action" data-lead-open="' + Number(requestItem.id) + '">Ver solicitud</button></article>';
    }).join('') : '<div class="admin-empty"><strong>Aún no hay solicitudes.</strong><span>Las respuestas recibidas desde /formulario/ aparecerán aquí.</span></div>';
    var existing = root.querySelector("[data-lead-requests]");
    if (existing) {
      existing.innerHTML = rows;
      root.querySelector("[data-lead-detail]").innerHTML = selectedDetail;
      root.querySelectorAll("[data-lead-status]").forEach(button => {
        button.classList.toggle("is-active", button.dataset.leadStatus === (settings._leadStatus || "all"));
      });
      return;
    }
    root.innerHTML = '<p role="alert" class="ticket-status is-error" data-admin-page-status hidden></p><section class="admin-page-heading admin-page-heading-compact"><div><span class="ticket-eyebrow">Captación</span><h1>Formulario y solicitudes</h1><p>Las solicitudes se guardan aunque falle el aviso por correo.</p></div><a class="ticket-btn" href="/formulario/" target="_blank" rel="noopener noreferrer">Ver formulario público</a></section>' +
      '<details class="admin-user-create office-settings"><summary>Configurar formulario público</summary><form class="admin-user-form" data-lead-settings><label><span>Estado</span><select name="enabled"><option value="1"' + (Number(settings.enabled) ? ' selected' : '') + '>Activo</option><option value="0"' + (!Number(settings.enabled) ? ' selected' : '') + '>Pausado</option></select></label><label><span>URL pública</span><input value="https://perigallo.com/formulario/" readonly></label><label><span>Email de destino</span><input name="recipient_email" type="email" value="' + escapeHtml(settings.recipient_email || 'hola@perigallo.com') + '"></label><label><span>Título</span><input name="title" value="' + escapeHtml(settings.title || '') + '"></label><label><span>Subtítulo</span><input name="subtitle" value="' + escapeHtml(settings.subtitle || '') + '"></label><label class="office-wide"><span>Mensaje de confirmación</span><input name="confirmation_message" value="' + escapeHtml(settings.confirmation_message || '') + '"></label><button class="ticket-btn primary" type="submit">Guardar configuración</button></form><p class="ticket-status" data-lead-settings-status></p></details>' +
      '<section class="admin-dashboard-section"><div class="admin-section-label"><div><span class="ticket-eyebrow">Solicitudes recibidas</span><h2>Seguimiento comercial</h2></div></div><section class="admin-order-toolbar"><div class="admin-filter-group" data-lead-status-tabs>' + ["all", "new", "contacted", "follow_up", "proposal_sent", "closed", "discarded"].map(function (status) { return '<button type="button" data-lead-status="' + status + '" class="' + ((status === "all" ? !settings._leadStatus : settings._leadStatus === status) ? 'is-active' : '') + '">' + (status === 'all' ? 'Todas' : leadStatusLabel(status)) + '</button>'; }).join('') + '</div><label class="admin-search"><span>Tipo de evento</span><input type="search" data-lead-event-type value="' + escapeHtml(settings._leadEventType || '') + '" placeholder="Boda, celebración…"></label><label class="admin-search"><span>Fecha de solicitud</span><input type="date" data-lead-created-date value="' + escapeHtml(settings._leadCreatedDate || '') + '"></label><label class="admin-search"><span>Fecha prevista</span><input type="search" data-lead-event-date value="' + escapeHtml(settings._leadEventDate || '') + '" placeholder="2027-06-20"></label><label class="admin-search"><span>Buscar</span><input type="search" data-lead-search value="' + escapeHtml(settings._leadSearch || '') + '" placeholder="Nombre, email, teléfono o referencia"></label></section><div data-lead-detail>' + selectedDetail + '</div><section class="admin-orders-list" data-lead-requests>' + rows + '</section></section>';
  }

  function initLeadForms() {
    var root = document.querySelector("[data-admin-lead-form-page]");
    if (!root) return;
    requireSession(function (session) {
      if (session.role !== "admin") { renderPageError("Esta sección está reservada para administración."); return; }
      var filters = { status: "", q: "", event_type: "", event_date: "", created_date: "" };
      var selectedId = Number(new URLSearchParams(window.location.search).get("request") || 0);
      var leadRequest = 0, settingsRequest = request(api + "/admin/formulario/settings");
      function load(selected, reveal) {
        var version = ++leadRequest;
        var params = new URLSearchParams();
        if (filters.status) params.set("status", filters.status);
        if (filters.q) params.set("q", filters.q);
        if (filters.event_type) params.set("event_type", filters.event_type);
        if (filters.event_date) params.set("event_date", filters.event_date);
        if (filters.created_date) params.set("created_date", filters.created_date);
        return Promise.all([settingsRequest, request(api + "/admin/formulario/solicitudes?" + params.toString()), selected ? request(api + "/admin/formulario/solicitudes/" + selected) : Promise.resolve({ request: null })]).then(function (result) {
          if (version !== leadRequest) return;
          var notice = root.querySelector("[data-admin-page-status]");
          if (notice) notice.hidden = true;
          result[0].settings._leadStatus = filters.status;
          result[0].settings._leadSearch = filters.q;
          result[0].settings._leadEventType = filters.event_type;
          result[0].settings._leadEventDate = filters.event_date;
          result[0].settings._leadCreatedDate = filters.created_date;
          var initial = !root.querySelector("[data-lead-requests]");
          renderLeadFormAdmin(root, result[0].settings || {}, result[1].requests || [], result[2].request);
          if (initial) bind();
          bindLeadRows();
          if (selected && (initial || reveal)) root.querySelector("[data-lead-close-detail]")?.focus();
        });
      }
      function bind() {
        var settings = root.querySelector("[data-lead-settings]");
        if (settings) settings.addEventListener("submit", function (event) {
          event.preventDefault();
          var status = root.querySelector("[data-lead-settings-status]");
          status.textContent = "Guardando…";
          jsonRequest(api + "/admin/formulario/settings", "PUT", { enabled: settings.enabled.value === "1", recipient_email: settings.recipient_email.value.trim(), title: settings.title.value.trim(), subtitle: settings.subtitle.value.trim(), confirmation_message: settings.confirmation_message.value.trim() }).then(function () { status.textContent = "Configuración guardada."; }).catch(function (error) { status.textContent = error.message; });
        });
        root.querySelectorAll("[data-lead-status]").forEach(function (button) { button.addEventListener("click", function () { filters.status = button.dataset.leadStatus === "all" ? "" : button.dataset.leadStatus; load(selectedId).catch(function (error) { renderPageError(error.message); }); }); });
        var search = root.querySelector("[data-lead-search]");
        if (search) search.addEventListener("input", function () { filters.q = search.value.trim(); window.clearTimeout(search._leadTimer); search._leadTimer = window.setTimeout(function () { load(selectedId).catch(function (error) { renderPageError(error.message); }); }, 250); });
        root.querySelectorAll("[data-lead-event-type], [data-lead-event-date], [data-lead-created-date]").forEach(function (field) { field.addEventListener("input", function () { var filterName = field.hasAttribute("data-lead-event-type") ? "event_type" : field.hasAttribute("data-lead-event-date") ? "event_date" : "created_date"; filters[filterName] = field.value.trim(); window.clearTimeout(field._leadTimer); field._leadTimer = window.setTimeout(function () { load(selectedId).catch(function (error) { renderPageError(error.message); }); }, 250); }); });
      }
      function bindLeadRows() {
        root.querySelectorAll("[data-lead-open]").forEach(function (button) { button.addEventListener("click", function () { selectedId = Number(button.dataset.leadOpen); load(selectedId, true).catch(function (error) { renderPageError(error.message); }); }); });
        var close = root.querySelector("[data-lead-close-detail]");
        if (close) close.addEventListener("click", function () {
          var previous = selectedId;
          selectedId = 0;
          load(0).then(function () {
            (root.querySelector('[data-lead-open="'+previous+'"]') || root.querySelector('[data-lead-search]')).focus();
          }).catch(error => renderPageError(error.message));
        });
        var statusSelect = root.querySelector("[data-lead-detail-status]");
        var detailId = selectedId;
        if (statusSelect) statusSelect.addEventListener("change", async function () {
          statusSelect.disabled = true;
          try {
            await jsonRequest(api + "/admin/formulario/solicitudes/" + detailId + "/estado", "PUT", {status:statusSelect.value});
            await load(selectedId);
          } catch (error) {
            statusSelect.disabled = false;
            renderPageError(error.message);
          }
        });
      }
      load(selectedId).catch(function (error) { renderPageError(error.message); });
    });
  }

  function renderManagedUsers(root) {
    var list = root.querySelector("[data-admin-users-list]");
    if (!state.users.length) {
      list.innerHTML = '<div class="admin-empty"><strong>No hay cuentas adicionales.</strong><span>Crea una cuenta para administración o control de acceso.</span></div>';
      return;
    }
    list.innerHTML = state.users.map(function (user) {
      return '<article class="admin-user-row" data-admin-user-row data-user-id="' + Number(user.id) + '">' +
        '<div><strong>' + escapeHtml(user.username) + '</strong><small>' + (Number(user.is_active) ? 'Acceso activo' : 'Acceso desactivado') + (user.last_login_at ? ' · Último acceso ' + escapeHtml(formatDate(user.last_login_at, true)) : '') + '</small></div>' +
        '<label><span>Permiso</span><select data-user-role><option value="admin"' + (user.role === 'admin' ? ' selected' : '') + '>Administrador</option><option value="control_acceso"' + (user.role === 'control_acceso' ? ' selected' : '') + '>Control de acceso</option></select></label>' +
        '<label class="admin-user-active"><input type="checkbox" data-user-active' + (Number(user.is_active) ? ' checked' : '') + '><span>Acceso activo</span></label>' +
        '<div class="admin-user-actions"><button type="button" class="ticket-btn" data-save-user>Guardar permisos</button><button type="button" class="text-action" data-change-user-password>Cambiar contraseña</button></div>' +
      '</article>';
    }).join("");
  }

  function initUsers() {
    var root = document.querySelector("[data-admin-users-page]");
    if (!root) return;
    requireSession(function (sessionData) {
      if (!sessionData.is_owner) { renderPageError("Esta sección está reservada para la cuenta propietaria."); return; }
      var form = root.querySelector("[data-admin-create-user]");
      var status = root.querySelector("[data-admin-users-status]");
      function loadUsers() {
        request(api + "/admin/users").then(function (data) { state.users = data.users || []; renderManagedUsers(root); }).catch(function (error) { renderPageError(error.message); });
      }
      form.addEventListener("submit", function (event) {
        event.preventDefault();
        var submit = form.querySelector('[type="submit"]');
        submit.disabled = true;
        jsonRequest(api + "/admin/users", "POST", { username: form.username.value.trim(), password: form.password.value, role: form.role.value })
          .then(function () { form.reset(); status.textContent = "Cuenta creada."; loadUsers(); })
          .catch(function (error) { status.textContent = error.message; })
          .finally(function () { submit.disabled = false; });
      });
      root.addEventListener("click", function (event) {
        var row = event.target.closest("[data-admin-user-row]");
        if (!row) return;
        var id = Number(row.getAttribute("data-user-id"));
        if (event.target.closest("[data-save-user]")) {
          jsonRequest(api + "/admin/users/" + id, "PUT", { username: row.querySelector("strong").textContent, role: row.querySelector("[data-user-role]").value, is_active: row.querySelector("[data-user-active]").checked })
            .then(function () { status.textContent = "Permisos actualizados."; loadUsers(); })
            .catch(function (error) { status.textContent = error.message; });
        }
        if (event.target.closest("[data-change-user-password]")) {
          var password = window.prompt("Nueva contraseña (mínimo 12 caracteres):");
          if (!password) return;
          jsonRequest(api + "/admin/users/" + id + "/password", "POST", { password: password })
            .then(function () { status.textContent = "Contraseña actualizada."; })
            .catch(function (error) { status.textContent = error.message; });
        }
      });
      loadUsers();
    });
  }

  function centsFromInput(value) {
    var normalized = String(value || "").trim().replace(/\s/g, "").replace(/\./g, "").replace(",", ".");
    if (!normalized) return null;
    var amount = Number(normalized);
    return Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) : null;
  }

  function percentToBasisPoints(value) {
    var amount = Number(String(value || "").replace(",", "."));
    return Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) : 0;
  }

  function inputMoney(cents) {
    return cents == null || cents === "" ? "" : (Number(cents) / 100).toFixed(2).replace(".", ",");
  }

  function inputDate(value) {
    return value ? String(value).replace(" ", "T").slice(0, 16) : "";
  }

  function selectedOptionValues(select) {
    return Array.from(select.options).filter(function (option) { return option.selected; }).map(function (option) { return Number(option.value); });
  }

  function setSelectedOptions(select, values) {
    var selected = new Set((values || []).map(Number));
    Array.from(select.options).forEach(function (option) { option.selected = selected.has(Number(option.value)); });
  }

  function discountValueLabel(code) {
    if (code.discount_type === "fixed") return formatMoney(code.fixed_amount_cents);
    return (Number(code.percent_basis_points || 0) / 100).toLocaleString("es-ES", { maximumFractionDigits: 2 }) + "%";
  }

  function discountStatusLabel(code) {
    if (Number(code.is_archived)) return "Archivado";
    if (!Number(code.is_active)) return "Inactivo";
    if (code.discount_type === "percent" && Number(code.percent_basis_points || 0) < 100) return "Revisar valor";
    if (code.starts_at && new Date(String(code.starts_at).replace(" ", "T")) > new Date()) return "Programado";
    if (code.expires_at && new Date(String(code.expires_at).replace(" ", "T")) < new Date()) return "Caducado";
    if (code.maximum_total_uses != null && Number(code.consumed_uses || 0) >= Number(code.maximum_total_uses)) return "Agotado";
    return "Activo";
  }

  function renderDiscountList(root, query) {
    var target = root.querySelector("[data-admin-discount-list]");
    var status = root.querySelector("[data-admin-discount-list-status]");
    var term = String(query || "").trim().toLowerCase();
    var selectedEvent = Number((root.querySelector("[data-discount-list-event]") || {}).value || 0);
    var selectedType = String((root.querySelector("[data-discount-list-type]") || {}).value || "");
    var selectedDate = String((root.querySelector("[data-discount-list-date]") || {}).value || "");
    var rows = state.discountCodes.filter(function (code) {
      var matchesTerm = !term || [code.code, code.internal_description, code.event_names].join(" ").toLowerCase().includes(term);
      var eventIds = (code.event_ids || []).map(Number);
      var matchesEvent = !selectedEvent || code.event_scope === "all" || (code.event_scope === "included" ? eventIds.includes(selectedEvent) : !eventIds.includes(selectedEvent));
      var matchesType = !selectedType || code.discount_type === selectedType;
      var matchesDate = !selectedDate || (!code.starts_at || String(code.starts_at).slice(0, 10) <= selectedDate) && (!code.expires_at || String(code.expires_at).slice(0, 10) >= selectedDate);
      return matchesTerm && matchesEvent && matchesType && matchesDate;
    });
    if (status) status.textContent = rows.length + (rows.length === 1 ? " código mostrado" : " códigos mostrados");
    if (!rows.length) {
      target.innerHTML = '<div class="admin-empty"><strong>No hay códigos en este estado.</strong><span>Crea una campaña nueva o cambia los filtros.</span></div>';
      return;
    }
    target.innerHTML = rows.map(function (code) {
      var usage = Number(code.consumed_uses || 0) + (code.maximum_total_uses != null ? " / " + Number(code.maximum_total_uses) : "");
      var needsReview = code.discount_type === "percent" && Number(code.percent_basis_points || 0) < 100;
      return '<article class="admin-discount-row' + (needsReview ? ' is-needs-review' : '') + '" data-discount-id="' + Number(code.id) + '">' +
        '<div><span class="ticket-eyebrow">' + escapeHtml(discountStatusLabel(code)) + '</span><strong>' + escapeHtml(code.code) + '</strong><small>' + escapeHtml(code.internal_description || "Sin descripción interna") + '</small>' + (needsReview ? '<small class="admin-discount-warning">El porcentaje es inferior al 1 % y no producirá descuento.</small>' : '') + '</div>' +
        '<div><small>Descuento</small><strong>' + escapeHtml(discountValueLabel(code)) + '</strong><small>Usos: ' + escapeHtml(String(usage)) + '</small></div>' +
        '<div><small>Alcance</small><strong>' + escapeHtml(code.application_scope === "ticket_types" ? "Tipos seleccionados" : code.application_scope === "per_ticket" ? "Cada entrada" : "Pedido completo") + '</strong><small>' + escapeHtml(code.event_scope === "all" ? "Todas las experiencias" : (code.event_names || "Experiencias seleccionadas")) + '</small></div>' +
        '<div class="admin-discount-actions"><button type="button" class="text-action" data-discount-action="edit">Editar</button><button type="button" class="text-action" data-discount-action="history">Historial</button><button type="button" class="text-action" data-discount-action="duplicate">Duplicar</button>' + (Number(code.total_uses || 0) === 0 ? '<button type="button" class="text-action danger" data-discount-action="delete">Eliminar</button>' : (!Number(code.is_archived) ? '<button type="button" class="text-action danger" data-discount-action="archive">Archivar</button>' : '')) + '</div>' +
      '</article>';
    }).join("");
  }

  function syncDiscountFormVisibility(form) {
    var fixed = form.discount_type.value === "fixed";
    var percentField = form.querySelector("[data-discount-percent]");
    var fixedField = form.querySelector("[data-discount-fixed]");
    var percentInput = form.discount_percent;
    var fixedInput = form.fixed_amount;
    percentField.hidden = fixed;
    fixedField.hidden = !fixed;
    percentInput.disabled = fixed;
    percentInput.required = !fixed;
    fixedInput.disabled = !fixed;
    fixedInput.required = fixed;
    form.querySelector("[data-discount-value-hint]").hidden = fixed;
    form.querySelector("[data-discount-fixed-help]").hidden = !fixed;
    form.querySelector("[data-discount-events]").hidden = form.event_scope.value === "all";
    form.querySelector("[data-discount-ticket-types]").hidden = form.application_scope.value !== "ticket_types";
    syncDiscountValueHint(form);
  }

  function syncDiscountValueHint(form) {
    var hint = form.querySelector("[data-discount-value-hint]");
    if (!hint) return;
    var value = Number(form.discount_percent.value || 0);
    if (!value) {
      hint.textContent = "Escribe 18 para aplicar un 18 %.";
      return;
    }
    if (value < 1) {
      hint.textContent = "Un valor inferior al 1 % no genera descuento en las entradas actuales.";
      return;
    }
    hint.textContent = "Se aplicará un " + value.toLocaleString("es-ES", { maximumFractionDigits: 2 }) + " % de descuento.";
  }

  function setDiscountFormStatus(status, message, kind) {
    status.textContent = message;
    status.dataset.state = kind || "";
  }

  function hasAdvancedDiscountSettings(code) {
    return Boolean(
      code.internal_description ||
      code.event_scope && code.event_scope !== "all" ||
      code.application_scope && code.application_scope !== "order" ||
      code.maximum_discount_cents != null ||
      code.minimum_order_cents != null ||
      code.minimum_ticket_quantity != null ||
      code.maximum_discounted_ticket_quantity != null ||
      code.maximum_total_uses != null ||
      code.maximum_uses_per_customer != null ||
      code.starts_at ||
      code.expires_at ||
      Number(code.is_combinable)
    );
  }

  function populateDiscountOptions(form) {
    var meta = state.discountMeta || { events: [], ticket_types: [] };
    form.event_ids.innerHTML = (meta.events || []).map(function (event) { return '<option value="' + Number(event.id) + '">' + escapeHtml(event.title) + ' · ' + escapeHtml(formatDate(event.starts_at, false)) + '</option>'; }).join("");
    form.ticket_type_ids.innerHTML = (meta.ticket_types || []).map(function (type) { return '<option value="' + Number(type.id) + '">' + escapeHtml(type.event_title) + ' — ' + escapeHtml(type.name) + '</option>'; }).join("");
  }

  function resetDiscountForm(form) {
    form.reset();
    form.discount_id.value = "";
    form.discount_type.value = "percent";
    form.event_scope.value = "all";
    form.application_scope.value = "order";
    form.is_active.checked = true;
    form.querySelector("[data-discount-form-title]").textContent = "Nuevo código";
    form.querySelector("[data-discount-advanced]").open = false;
    setSelectedOptions(form.event_ids, []);
    setSelectedOptions(form.ticket_type_ids, []);
    syncDiscountFormVisibility(form);
  }

  function fillDiscountForm(form, code) {
    form.discount_id.value = code.id;
    form.code.value = code.code || "";
    form.internal_description.value = code.internal_description || "";
    form.discount_type.value = code.discount_type || "percent";
    form.discount_percent.value = code.percent_basis_points ? (Number(code.percent_basis_points) / 100).toFixed(2).replace(/\.00$/, "") : "";
    form.fixed_amount.value = inputMoney(code.fixed_amount_cents);
    form.maximum_discount.value = inputMoney(code.maximum_discount_cents);
    form.minimum_order.value = inputMoney(code.minimum_order_cents);
    form.minimum_ticket_quantity.value = code.minimum_ticket_quantity || "";
    form.maximum_discounted_ticket_quantity.value = code.maximum_discounted_ticket_quantity || "";
    form.maximum_total_uses.value = code.maximum_total_uses || "";
    form.maximum_uses_per_customer.value = code.maximum_uses_per_customer || "";
    form.starts_at.value = inputDate(code.starts_at);
    form.expires_at.value = inputDate(code.expires_at);
    form.event_scope.value = code.event_scope || "all";
    form.application_scope.value = code.application_scope || "order";
    form.is_active.checked = Number(code.is_active) === 1;
    form.is_combinable.checked = Number(code.is_combinable) === 1;
    setSelectedOptions(form.event_ids, code.event_ids || []);
    setSelectedOptions(form.ticket_type_ids, code.ticket_type_ids || []);
    form.querySelector("[data-discount-form-title]").textContent = "Editar " + (code.code || "código");
    form.querySelector("[data-discount-advanced]").open = hasAdvancedDiscountSettings(code);
    syncDiscountFormVisibility(form);
    form.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function formDiscountPayload(form) {
    return {
      code: form.code.value.trim(),
      internal_description: form.internal_description.value.trim(),
      discount_type: form.discount_type.value,
      percent_basis_points: percentToBasisPoints(form.discount_percent.value),
      fixed_amount_cents: centsFromInput(form.fixed_amount.value),
      maximum_discount_cents: centsFromInput(form.maximum_discount.value),
      application_scope: form.application_scope.value,
      event_scope: form.event_scope.value,
      event_ids: selectedOptionValues(form.event_ids),
      ticket_type_ids: selectedOptionValues(form.ticket_type_ids),
      minimum_order_cents: centsFromInput(form.minimum_order.value),
      minimum_ticket_quantity: form.minimum_ticket_quantity.value,
      maximum_discounted_ticket_quantity: form.maximum_discounted_ticket_quantity.value,
      maximum_total_uses: form.maximum_total_uses.value,
      maximum_uses_per_customer: form.maximum_uses_per_customer.value,
      starts_at: form.starts_at.value,
      expires_at: form.expires_at.value,
      is_active: form.is_active.checked,
      is_combinable: form.is_combinable.checked
    };
  }

  function renderDiscountHistory(root, code, usages) {
    var target = root.querySelector("[data-admin-discount-history]");
    target.hidden = false;
    target.innerHTML = '<div class="admin-section-label"><div><span class="ticket-eyebrow">Trazabilidad</span><h2>Historial · ' + escapeHtml(code.code) + '</h2></div><button type="button" class="text-action" data-close-discount-history>Cerrar</button></div>' +
      (!usages.length ? '<p class="ticket-copy">Este código aún no se ha aplicado a ningún pedido.</p>' : '<div class="admin-history-list">' + usages.map(function (usage) {
        return '<article><div><strong>' + escapeHtml(usage.name || "Pedido") + '</strong><small>' + escapeHtml(usage.event_title || "") + ' · ' + escapeHtml(usage.redsys_order || usage.test_reference || "") + '</small></div><div><strong>' + formatMoney(usage.discount_cents) + '</strong><small>' + escapeHtml(usage.status) + ' · ' + escapeHtml(formatDate(usage.consumed_at || usage.reserved_at, true)) + '</small></div></article>';
      }).join("") + '</div>');
  }

  function initDiscountCodes() {
    var root = document.querySelector("[data-admin-discounts-page]");
    if (!root) return;
    requireSession(function (session) {
      if (session.role !== "admin") { renderPageError("Esta sección está reservada para administración."); return; }
      var form = root.querySelector("[data-admin-discount-form]");
      var search = root.querySelector("[data-discount-search]");
      var stateFilter = "active";
      var formStatus = root.querySelector("[data-admin-discount-status]");
      function loadCodes() {
        return request(api + "/admin/discount-codes?state=" + encodeURIComponent(stateFilter)).then(function (data) { state.discountCodes = data.discount_codes || []; renderDiscountList(root, search.value); });
      }
      Promise.all([request(api + "/admin/discount-codes/meta"), loadCodes()]).then(function (result) {
        state.discountMeta = result[0];
        populateDiscountOptions(form);
        var eventFilter = root.querySelector("[data-discount-list-event]");
        eventFilter.innerHTML = '<option value="">Todas las experiencias</option>' + (state.discountMeta.events || []).map(function (event) { return '<option value="' + Number(event.id) + '">' + escapeHtml(event.title) + '</option>'; }).join("");
        resetDiscountForm(form);
      }).catch(function (error) { renderPageError(error.message); });
      form.discount_type.addEventListener("change", function () { syncDiscountFormVisibility(form); });
      form.discount_percent.addEventListener("input", function () { syncDiscountValueHint(form); });
      form.event_scope.addEventListener("change", function () { syncDiscountFormVisibility(form); });
      form.application_scope.addEventListener("change", function () { syncDiscountFormVisibility(form); });
      search.addEventListener("input", function () { renderDiscountList(root, search.value); });
      root.querySelectorAll("[data-discount-list-event], [data-discount-list-type], [data-discount-list-date]").forEach(function (filter) { filter.addEventListener("change", function () { renderDiscountList(root, search.value); }); });
      root.querySelectorAll("[data-discount-filter]").forEach(function (button) {
        button.addEventListener("click", function () { stateFilter = button.getAttribute("data-discount-filter") || "active"; root.querySelectorAll("[data-discount-filter]").forEach(function (item) { item.classList.toggle("is-active", item === button); }); loadCodes().catch(function (error) { renderPageError(error.message); }); });
      });
      root.querySelector("[data-discount-form-reset]").addEventListener("click", function () { resetDiscountForm(form); setDiscountFormStatus(formStatus, "", ""); });
      form.addEventListener("invalid", function (event) {
        if (event.target === form.discount_percent && Number(form.discount_percent.value || 0) > 0 && Number(form.discount_percent.value) < 1) {
          setDiscountFormStatus(formStatus, "El descuento mínimo es del 1 %. Escribe 18 para un 18 %.", "error");
          return;
        }
        setDiscountFormStatus(formStatus, "Revisa los campos marcados antes de guardar.", "error");
      }, true);
      form.addEventListener("submit", function (event) {
        event.preventDefault();
        var submit = form.querySelector('[type="submit"]');
        var id = Number(form.discount_id.value || 0);
        var percentage = Number(form.discount_percent.value || 0);
        if (form.discount_type.value === "percent" && (!Number.isFinite(percentage) || percentage < 1)) {
          setDiscountFormStatus(formStatus, "El descuento mínimo es del 1 %. Escribe 18 para un 18 %.", "error");
          form.discount_percent.focus();
          return;
        }
        submit.disabled = true;
        setDiscountFormStatus(formStatus, "Guardando…", "");
        jsonRequest(api + "/admin/discount-codes" + (id ? "/" + id : ""), id ? "PUT" : "POST", formDiscountPayload(form))
          .then(function (data) { fillDiscountForm(form, data.discount_code); setDiscountFormStatus(formStatus, "Código " + data.discount_code.code + " guardado" + (Number(data.discount_code.is_active) ? " y activo en checkout." : "."), "success"); return loadCodes(); })
          .catch(function (error) { setDiscountFormStatus(formStatus, error.message || "No se ha podido guardar el código.", "error"); })
          .finally(function () { submit.disabled = false; });
      });
      root.addEventListener("click", function (event) {
        if (event.target.closest("[data-close-discount-history]")) { root.querySelector("[data-admin-discount-history]").hidden = true; return; }
        var action = event.target.closest("[data-discount-action]");
        if (!action) return;
        var row = action.closest("[data-discount-id]");
        var id = Number(row.getAttribute("data-discount-id"));
        var code = state.discountCodes.find(function (item) { return Number(item.id) === id; });
        var actionName = action.getAttribute("data-discount-action");
        if (!code) return;
        if (actionName === "edit") { fillDiscountForm(form, code); return; }
        if (actionName === "history") { request(api + "/admin/discount-codes/" + id + "/history").then(function (data) { renderDiscountHistory(root, code, data.usages || []); }).catch(function (error) { renderPageError(error.message); }); return; }
        if (actionName === "duplicate") {
          if (!window.confirm("Se creará una copia inactiva del código " + code.code + ".")) return;
          jsonRequest(api + "/admin/discount-codes/" + id + "/duplicate", "POST", {}).then(function (data) { stateFilter = "inactive"; root.querySelectorAll("[data-discount-filter]").forEach(function (item) { item.classList.toggle("is-active", item.getAttribute("data-discount-filter") === "inactive"); }); return loadCodes().then(function () { fillDiscountForm(form, data.discount_code); }); }).catch(function (error) { renderPageError(error.message); });
          return;
        }
        if (actionName === "archive") {
          if (!window.confirm("Archivará " + code.code + ". Sus pedidos históricos se conservarán. ¿Continuar?")) return;
          jsonRequest(api + "/admin/discount-codes/" + id + "/archive", "POST", {}).then(function () { if (Number(form.discount_id.value) === id) resetDiscountForm(form); return loadCodes(); }).catch(function (error) { renderPageError(error.message); });
          return;
        }
        if (actionName === "delete") {
          if (!window.confirm("Eliminará definitivamente el código " + code.code + ". Esta acción solo es posible porque no tiene usos. ¿Continuar?")) return;
          jsonRequest(api + "/admin/discount-codes/" + id, "DELETE", {}).then(function () { if (Number(form.discount_id.value) === id) resetDiscountForm(form); return loadCodes(); }).catch(function (error) { renderPageError(error.message); });
        }
      });
    });
  }

  function analyticsNumber(value) { return new Intl.NumberFormat("es-ES").format(Number(value || 0)); }
  function analyticsDuration(seconds) {
    seconds = Number(seconds || 0);
    return String(Math.floor(seconds / 60)).padStart(2, "0") + ":" + String(seconds % 60).padStart(2, "0");
  }
  function analyticsChange(item, unit) {
    if (item.change === null || item.change === undefined) return '<small class="analytics-change">Sin periodo anterior</small>';
    var up = Number(item.change) >= 0;
    var suffix = unit === "points" ? " puntos" : " %";
    return '<small class="analytics-change ' + (up ? "is-positive" : "is-negative") + '">' + (up ? "↑ +" : "↓ ") + escapeHtml(String(item.change)) + suffix + ' vs. periodo anterior</small>';
  }
  function analyticsValue(key, item) {
    if (key === "conversion_rate" || key === "engagement_rate") return Number(item.value || 0).toLocaleString("es-ES", { maximumFractionDigits: 2 }) + " %";
    if (key === "revenue_cents") return formatMoney(item.value);
    if (key === "average_session_seconds") return analyticsDuration(item.value);
    return analyticsNumber(item.value);
  }
  function analyticsTableEmpty(message) { return '<div class="analytics-empty">' + escapeHtml(message) + '</div>'; }

  function renderAnalytics(root, data, stateData) {
    var kpis = data.kpis || {};
    var range = stateData.range;
    var primaryKeys = ["visitors", "sessions", "pageviews", "conversion_rate", "conversions", "average_session_seconds", "pages_per_session", "engagement_rate"];
    var cards = primaryKeys.map(function (key) {
      var item = kpis[key] || { label: key, value: 0, change: null };
      return '<article class="analytics-kpi"><span>' + escapeHtml(item.label) + '</span><strong>' + analyticsValue(key, item) + '</strong>' + analyticsChange(item, item.unit) + '</article>';
    }).join("");
    var timeline = data.timeline || [];
    var metric = stateData.metric;
    var maximum = Math.max.apply(Math, [1].concat(timeline.map(function (item) { return Number(item[metric] || 0); })));
    var bars = timeline.length ? timeline.map(function (item) {
      var value = Number(item[metric] || 0);
      return '<div class="analytics-bar-wrap" title="' + escapeHtml(item.bucket + ': ' + value) + '"><i style="height:' + Math.max(value ? 6 : 0, Math.round((value / maximum) * 100)) + '%"></i><span>' + escapeHtml(String(item.bucket).slice(range === "today" ? 11 : 5)) + '</span></div>';
    }).join("") : '<p class="ticket-copy">Los datos empezarán a aparecer cuando se registren nuevas visitas consentidas.</p>';
    var funnel = (data.funnel || []).map(function (step) { return '<div class="analytics-funnel-step"><div><span>' + escapeHtml(step.label) + '</span><strong>' + analyticsNumber(step.value) + '</strong></div><b style="width:' + Math.min(100, Number(step.rate || 0)) + '%"></b><small>' + Number(step.rate || 0).toLocaleString("es-ES") + ' %</small></div>'; }).join("");
    var pages = (data.pages || []).length ? '<div class="analytics-table">' + data.pages.map(function (page) { return '<a href="' + escapeHtml(page.path) + '" target="_blank" rel="noopener noreferrer"><span><strong>' + escapeHtml(page.title) + '</strong><small>' + escapeHtml(page.path) + '</small></span><span>' + analyticsNumber(page.visitors) + '</span><span>' + analyticsNumber(page.views) + '</span><span>' + analyticsNumber(page.average_scroll) + ' %</span></a>'; }).join("") + '</div>' : analyticsTableEmpty('Aún no hay páginas con datos.');
    var experiences = (data.experiences || []).length ? '<div class="analytics-table analytics-experience-table">' + data.experiences.map(function (item) { return '<article><span><strong>' + escapeHtml(item.title) + '</strong><small>/' + escapeHtml(item.slug) + '</small></span><span>' + analyticsNumber(item.visitors) + '<small>visitas</small></span><span>' + analyticsNumber(item.ticket_clicks) + '<small>clics</small></span><span>' + analyticsNumber(item.checkouts) + '<small>checkout</small></span><span>' + analyticsNumber(item.purchases) + '<small>compras</small></span><span>' + Number(item.conversion_rate).toLocaleString("es-ES") + ' %</span></article>'; }).join("") + '</div>' : analyticsTableEmpty('Las experiencias aparecerán cuando reciban visitas consentidas.');
    var list = function (items, label, value) { return items && items.length ? '<div class="analytics-ranking">' + items.map(function (item) { return '<div><span>' + escapeHtml(item[label]) + '</span><strong>' + analyticsNumber(item[value]) + '</strong></div>'; }).join("") + '</div>' : analyticsTableEmpty('Aún no hay datos.'); };
    var sectionRetention = (data.sections || []).length ? '<div class="analytics-ranking">' + data.sections.map(function (section) { return '<div><span>' + escapeHtml(section.id) + '<small>' + analyticsNumber(section.sessions) + ' sesiones</small></span><strong>' + Number(section.retention_rate || 0).toLocaleString("es-ES") + ' %</strong></div>'; }).join("") + '</div>' : analyticsTableEmpty('Las secciones aparecerán cuando reciban visitas consentidas.');
    var scrollDepths = (data.scroll_depths || []).some(function (item) { return Number(item.visitors || 0) > 0; }) ? '<div class="analytics-ranking">' + data.scroll_depths.map(function (item) { return '<div><span>Scroll ' + analyticsNumber(item.depth) + ' %</span><strong>' + Number(item.rate || 0).toLocaleString("es-ES") + ' %</strong></div>'; }).join("") + '</div>' : analyticsTableEmpty('Aún no hay hitos de scroll registrados.');
    var insights = (data.insights || []).length ? '<div class="analytics-insights">' + data.insights.map(function (item) { return '<p class="' + escapeHtml(item.tone || "") + '">' + escapeHtml(item.text) + '</p>'; }).join("") + '</div>' : analyticsTableEmpty('Los insights aparecerán al acumular datos comparables.');
    var realtime = data.realtime || { active_sessions: 0, pages: [] };
    root.innerHTML =
      '<section class="admin-page-heading analytics-heading"><div><span class="ticket-eyebrow">Analítica</span><h1>Analítica</h1><p>Visitas, actividad y conversiones de la web.</p></div><div class="analytics-live"><span>Ahora mismo</span><strong>' + analyticsNumber(realtime.active_sessions) + '</strong><small>sesiones activas</small></div></section>' +
      '<section class="analytics-controls" aria-label="Intervalo de analítica"><div class="analytics-range-tabs"><button type="button" data-analytics-range="today" class="' + (range === "today" ? "is-active" : "") + '">Hoy</button><button type="button" data-analytics-range="7d" class="' + (range === "7d" ? "is-active" : "") + '">7 días</button><button type="button" data-analytics-range="30d" class="' + (range === "30d" ? "is-active" : "") + '">30 días</button></div><form data-analytics-custom-range><label>Desde<input type="date" name="from" value="' + escapeHtml(stateData.from || "") + '"></label><label>Hasta<input type="date" name="to" value="' + escapeHtml(stateData.to || "") + '"></label><button class="ticket-btn" type="submit">Personalizado</button></form></section>' +
      '<section class="analytics-kpis">' + cards + '</section>' +
      '<section class="analytics-grid analytics-grid-main"><article class="analytics-panel analytics-timeline"><div class="analytics-panel-heading"><div><span class="ticket-eyebrow">Evolución</span><h2>Actividad en el tiempo</h2></div><div class="analytics-metric-tabs">' + ["visitors", "sessions", "pageviews", "conversions"].map(function (key) { return '<button type="button" data-analytics-metric="' + key + '" class="' + (metric === key ? "is-active" : "") + '">' + escapeHtml((kpis[key] || {}).label || key) + '</button>'; }).join("") + '</div></div><div class="analytics-bars">' + bars + '</div></article><article class="analytics-panel"><span class="ticket-eyebrow">Embudo de conversión</span><h2>De la visita a la compra</h2><div class="analytics-funnel">' + funnel + '</div></article></section>' +
      '<section class="analytics-grid"><article class="analytics-panel analytics-wide"><div class="analytics-panel-heading"><div><span class="ticket-eyebrow">Páginas</span><h2>Las más visitadas</h2></div><small>Visitantes · Vistas · Scroll medio</small></div>' + pages + '</article><article class="analytics-panel"><span class="ticket-eyebrow">Insights</span><h2>Qué merece atención</h2>' + insights + '</article></section>' +
      '<section class="analytics-grid"><article class="analytics-panel analytics-wide"><div class="analytics-panel-heading"><div><span class="ticket-eyebrow">Experiencias</span><h2>Interés y compra</h2></div><small>Visitas · Clics · Checkout · Compras</small></div>' + experiences + '</article><article class="analytics-panel"><span class="ticket-eyebrow">En este momento</span><h2>Páginas activas</h2>' + list(realtime.pages || [], "path", "sessions") + '</article></section>' +
      '<section class="analytics-grid analytics-grid-three"><article class="analytics-panel"><span class="ticket-eyebrow">Secciones</span><h2>Retención por bloque</h2>' + sectionRetention + '</article><article class="analytics-panel"><span class="ticket-eyebrow">Profundidad</span><h2>Hasta dónde llegan</h2>' + scrollDepths + '</article><article class="analytics-panel"><span class="ticket-eyebrow">Tráfico</span><h2>De dónde llegan</h2>' + list(data.sources || [], "label", "value") + '</article></section>' +
      '<section class="analytics-grid"><article class="analytics-panel"><span class="ticket-eyebrow">Dispositivos</span><h2>Cómo navegan</h2>' + list(data.devices || [], "label", "value") + '</article></section>' +
      '<section class="analytics-grid"><article class="analytics-panel"><span class="ticket-eyebrow">Acciones</span><h2>Clics relevantes</h2>' + ((data.actions || []).length ? '<div class="analytics-ranking">' + data.actions.map(function (action) { return '<div><span>' + escapeHtml(action.id) + '</span><strong>' + analyticsNumber(action.clicks) + '</strong></div>'; }).join("") + '</div>' : analyticsTableEmpty('Aún no hay acciones registradas.')) + '</article>' + (stateData.owner ? '<article class="analytics-panel analytics-settings"><span class="ticket-eyebrow">Informes</span><h2>Resumen por correo</h2><form data-analytics-settings><label>Destinatario<input type="email" name="report_email" value="' + escapeHtml(stateData.settings.report_email || "") + '" placeholder="correo@ejemplo.com"></label><div class="analytics-setting-checks"><label><input type="checkbox" name="daily_enabled"' + (stateData.settings.daily_enabled ? " checked" : "") + '> Diario</label><label><input type="checkbox" name="weekly_enabled"' + (stateData.settings.weekly_enabled ? " checked" : "") + '> Semanal</label><label><input type="checkbox" name="monthly_enabled"' + (stateData.settings.monthly_enabled ? " checked" : "") + '> Mensual</label></div><label>Hora<input type="number" min="0" max="23" name="report_hour" value="' + Number(stateData.settings.report_hour || 8) + '"></label><label>Zona horaria<input type="text" name="timezone" value="' + escapeHtml(stateData.settings.timezone || "Europe/Madrid") + '"></label><div class="analytics-settings-actions"><button class="ticket-btn primary" type="submit">Guardar configuración</button><button class="ticket-btn" type="button" data-analytics-test-report>Enviar informe de prueba</button></div><p class="ticket-status" data-analytics-settings-status></p></form></article>' : '<article class="analytics-panel"><span class="ticket-eyebrow">Privacidad</span><h2>Datos con consentimiento</h2><p class="ticket-copy">Sin direcciones IP, nombres, emails, teléfonos ni contenido de formularios. La compra se confirma solo desde el backend.</p></article>') + '</section>';
  }

  function initAnalytics() {
    var root = document.querySelector("[data-admin-analytics-page]");
    if (!root) return;
    requireSession(function (session) {
      if (session.role !== "admin") { renderPageError("Esta sección está reservada para administración."); return; }
      var stateData = { range: "7d", metric: "visitors", from: "", to: "", owner: !!session.is_owner, settings: {} };
      function query() {
        var params = new URLSearchParams({ range: stateData.range });
        if (stateData.range === "custom") { params.set("from", stateData.from); params.set("to", stateData.to); }
        return request(api + "/admin/analytics?" + params.toString()).then(function (result) { return result.analytics; });
      }
      function load() {
        var settingsRequest = stateData.owner ? request(api + "/admin/analytics/settings") : Promise.resolve({ settings: {} });
        return Promise.all([query(), settingsRequest]).then(function (result) { stateData.settings = result[1].settings || {}; renderAnalytics(root, result[0], stateData); bind(); });
      }
      function bind() {
        root.querySelectorAll("[data-analytics-range]").forEach(function (button) { button.addEventListener("click", function () { stateData.range = button.dataset.analyticsRange; stateData.from = ""; stateData.to = ""; load().catch(function (error) { renderPageError(error.message); }); }); });
        root.querySelectorAll("[data-analytics-metric]").forEach(function (button) { button.addEventListener("click", function () { stateData.metric = button.dataset.analyticsMetric; load().catch(function (error) { renderPageError(error.message); }); }); });
        var custom = root.querySelector("[data-analytics-custom-range]");
        if (custom) custom.addEventListener("submit", function (event) { event.preventDefault(); stateData.range = "custom"; stateData.from = custom.from.value; stateData.to = custom.to.value; load().catch(function (error) { renderPageError(error.message); }); });
        var settings = root.querySelector("[data-analytics-settings]");
        if (settings) settings.addEventListener("submit", function (event) { event.preventDefault(); var status = root.querySelector("[data-analytics-settings-status]"); status.textContent = "Guardando…"; jsonRequest(api + "/admin/analytics/settings", "PUT", { report_email: settings.report_email.value.trim(), daily_enabled: settings.daily_enabled.checked, weekly_enabled: settings.weekly_enabled.checked, monthly_enabled: settings.monthly_enabled.checked, report_hour: settings.report_hour.value, timezone: settings.timezone.value.trim() }).then(function () { status.textContent = "Configuración guardada."; }).catch(function (error) { status.textContent = error.message; }); });
        var test = root.querySelector("[data-analytics-test-report]");
        if (test) test.addEventListener("click", function () { var status = root.querySelector("[data-analytics-settings-status]"); test.disabled = true; status.textContent = "Enviando informe de prueba…"; jsonRequest(api + "/admin/analytics/send-test-report", "POST", {}).then(function (result) { status.textContent = result.report.status === "sent" ? "Informe de prueba enviado." : "No se pudo enviar el informe."; }).catch(function (error) { status.textContent = error.message; }).finally(function () { test.disabled = false; }); });
      }
      load().catch(function (error) { renderPageError(error.message); });
    });
  }

  function initContacts() {
    var root = document.querySelector("[data-admin-contacts-page]");
    if (!root) return;
    requireSession(function (session) {
      if (session.role !== "admin") { renderPageError("Esta sección está reservada para administración."); return; }
      var contactRequest = 0, searchTimer;
      function contactsError(error) {
        var notice = root.querySelector("[data-admin-page-status]");
        if (notice) { notice.hidden = false; notice.textContent = error.message; }
      }
      var consent = "all";
      var query = "";
      function consentLabel(value) { return value === "granted" ? "✓ Autorizado" : value === "revoked" ? "Revocado" : "Sin información"; }
      function consentClass(value) { return value === "granted" ? "is-granted" : value === "revoked" ? "is-revoked" : ""; }
      function render(items) {
        var list = root.querySelector(".contacts-list");
        if (!list) {
          root.innerHTML = '<section class="admin-page-heading admin-page-heading-compact"><div><span class="ticket-eyebrow">Gestión</span><h1>Base de datos</h1><p>Contactos centralizados. Los consentimientos comerciales son independientes de la compra y la privacidad.</p></div><div class="admin-inline-actions"><a class="ticket-btn" href="/api/admin/contactos/export?consent=' + encodeURIComponent(consent) + '">Exportar CSV</a>' + (session.is_owner ? '<button class="ticket-btn" type="button" data-contacts-backfill>Actualizar históricos</button>' : '') + '</div></section><section class="contacts-toolbar"><input type="search" data-contacts-search aria-label="Buscar contactos" placeholder="Buscar nombre, email o teléfono" value="' + escapeHtml(query) + '"><div class="contacts-tabs">' + [["all","Todos"],["email","Email autorizado"],["whatsapp","WhatsApp autorizado"],["marketing","Marketing autorizado"],["none","Sin consentimiento"],["revoked","Revocado"]].map(function (item) { return '<button type="button" data-contacts-filter="' + item[0] + '" class="' + (consent === item[0] ? 'is-active' : '') + '">' + item[1] + '</button>'; }).join('') + '</div></section><div data-contact-detail></div><section class="contacts-list"></section><p role="alert" class="ticket-status is-error" data-admin-page-status hidden></p>';
          list = root.querySelector(".contacts-list");
          bind();
        }
        root.querySelector("[data-admin-page-status]").hidden = true;
        root.querySelector("[data-contact-detail]").replaceChildren();
        root.querySelectorAll("[data-contacts-filter]").forEach(button => {
          button.classList.toggle("is-active", button.dataset.contactsFilter === consent);
        });
        root.querySelector(".admin-inline-actions a").href = "/api/admin/contactos/export?consent=" + encodeURIComponent(consent);
        list.innerHTML = (items.length ? items.map(function (contact) { return '<button type="button" class="contact-row" data-contact-id="' + Number(contact.id) + '"><span><strong>' + escapeHtml(contact.full_name) + '</strong><small>' + escapeHtml(contact.initial_source) + ' · ' + escapeHtml(contact.last_purchase_at || contact.updated_at) + '</small></span><span>' + escapeHtml(contact.email || '—') + '<small>' + escapeHtml(contact.phone || '—') + '</small></span><span class="contact-consent ' + consentClass(contact.email_marketing) + '">Email · ' + consentLabel(contact.email_marketing) + '</span><span class="contact-consent ' + consentClass(contact.whatsapp_marketing) + '">WhatsApp · ' + consentLabel(contact.whatsapp_marketing) + '</span><span>' + Number(contact.order_count || 0) + (Number(contact.order_count) === 1 ? ' pedido' : ' pedidos') + '</span></button>'; }).join('') : '<div class="admin-empty"><strong>No hay contactos todavía.</strong><span>Los pedidos pagados y formularios válidos se sincronizarán aquí.</span></div>');
      }
      async function load() {
        clearTimeout(searchTimer);
        var version = ++contactRequest;
        var params = new URLSearchParams({ consent: consent, q: query.trim() });
        var data = await request(api + "/admin/contactos?" + params.toString());
        if (version === contactRequest) render(data.contacts || []);
      }
      async function detail(id) {
        clearTimeout(searchTimer);
        var version = ++contactRequest;
        var data = await request(api + "/admin/contactos/" + id);
        if (version !== contactRequest) return;
        var c = data.contact;
        var rows = (data.orders || []).map(function (o) { return '<li>' + escapeHtml(o.event_title || 'Evento') + ' · ' + Number(o.ticket_quantity || 0) + ' entradas · ' + formatMoney(o.total_cents) + '</li>'; }).join('') || '<li>Sin compras</li>';
        var consents = (data.consents || []).map(function (item) { return '<li>' + escapeHtml(item.channel) + ' · ' + escapeHtml(item.status) + ' · ' + escapeHtml(item.created_at) + '</li>'; }).join('') || '<li>Sin información</li>';
        root.querySelector("[data-contact-detail]").innerHTML = '<section class="contact-detail"><button type="button" class="text-action" data-contact-close>Cerrar ficha</button><span class="ticket-eyebrow">Ficha de contacto</span><h2>' + escapeHtml(c.full_name) + '</h2><div class="contact-detail-grid"><article><h3>Contacto</h3><p>' + escapeHtml(c.email || 'Sin email') + '<br>' + escapeHtml(c.phone || 'Sin teléfono') + '</p></article><article><h3>Actividad</h3><ul>' + rows + '</ul></article><article><h3>Consentimientos</h3><ul>' + consents + '</ul><button class="contact-action" data-contact-revoke="email" data-contact-id="' + Number(c.id) + '">Revocar email</button> <button class="contact-action" data-contact-revoke="whatsapp" data-contact-id="' + Number(c.id) + '">Revocar WhatsApp</button></article></div></section>';
        var close = root.querySelector("[data-contact-close]");
        close.onclick = function () {
          root.querySelector("[data-contact-detail]").replaceChildren();
          root.querySelector('.contact-row[data-contact-id="'+Number(id)+'"]')?.focus();
        };
        close.focus();
        bindContactActions();
      }
      function bind() {
        var search = root.querySelector("[data-contacts-search]");
        search.addEventListener("input", function () {
          query = search.value;
          contactRequest++;
          clearTimeout(searchTimer);
          searchTimer = setTimeout(() => load().catch(contactsError), 220);
        });
        root.querySelectorAll("[data-contacts-filter]").forEach(function (button) { button.addEventListener("click", function () { consent = button.dataset.contactsFilter; load().catch(contactsError); }); });
        root.querySelector(".contacts-list").addEventListener("click", event => {
          var button = event.target.closest("[data-contact-id]");
          if (button) detail(button.dataset.contactId).catch(contactsError);
        });
        var backfill = root.querySelector("[data-contacts-backfill]"); if (backfill) backfill.addEventListener("click", function () { if (!window.confirm("Importará pedidos pagados y formularios existentes sin conceder consentimiento comercial. ¿Continuar?")) return; backfill.disabled = true; jsonRequest(api + "/admin/contactos/backfill", "POST", {}).then(load).catch(contactsError).finally(function () { backfill.disabled = false; }); });
      }
      function bindContactActions() {
        root.querySelectorAll("[data-contact-revoke]").forEach(button => {
          button.onclick = async function () {
            var id = button.dataset.contactId, channel = button.dataset.contactRevoke;
            if (!window.confirm("¿Revocar el consentimiento de marketing por " + (channel === "email" ? "correo" : "WhatsApp") + "? Los pedidos se conservarán.")) return;
            button.disabled = true;
            try {
              await jsonRequest(api + "/admin/contactos/" + id + "/" + channel + "/revocar", "POST", {});
              if (button.isConnected) await load();
            } catch (error) { contactsError(error); }
            finally { button.disabled = false; }
          };
        });
      }
      load().catch(contactsError);
    });
  }

  function initAdminChrome() {
    // Las demás secciones ya crean la navegación al cargar su sesión.
    if (!document.querySelector("[data-archive-admin], .admin-access-workspace")) return;
    requireSession(function () { /* The scanner shares the authenticated administrative shell. */ });
  }

  initTicketShare();
  function initCalendar() {
    var root = document.querySelector("[data-admin-calendar]");
    if (!root) return;
    requireSession(function (session) {
      if (session.role === "control_acceso") { window.location.replace("/admin/"); return; }
      window.PerigalloCalendar.mount(root, { request: request, escapeHtml: escapeHtml, statusLabel: statusLabel, onError: renderPageError });
    });
  }

  initCalendar();
  initLogin();
  initAdminChrome();
  initDashboard();
  initEvents();
  initSales();
  initBilling();
  initLeadForms();
  initUsers();
  initDiscountCodes();
  initAnalytics();
  initContacts();
})();
