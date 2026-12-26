"use strict";
const el = id => document.getElementById(id);
const query = new URLSearchParams(location.search);
const people = el("people");
const form = document.querySelector("form");
const order = query.get("pedido");
const message = text => { el("message").textContent = text; };

function update() {
  const count = Number(people.value);
  el("minus").disabled = count <= 1;
  el("plus").disabled = count >= 6;
  el("total").textContent = count * 38 + " €";
  el("manual").hidden = true;
  message("");
}
if (/^[1-6]$/.test(query.get("personas"))) people.value = query.get("personas");
el("minus").onclick = () => { people.selectedIndex--; update(); };
el("plus").onclick = () => { people.selectedIndex++; update(); };
people.onchange = update;
update();

async function copy(url, success) {
  try {
    await navigator.clipboard.writeText(url);
    message(success);
  } catch {
    el("manual").hidden = false;
    el("manual").value = url;
    el("manual").select();
    message("Selecciona y copia este enlace.");
  }
}
el("copy").onclick = () => copy(location.origin + location.pathname + "?personas=" + people.value,
  "Enlace de pago copiado · " + el("total").textContent);

async function api(path, options) {
  const response = await fetch("/api/gifts" + path, { ...options, cache: "no-store" });
  const result = await response.json();
  if (!response.ok || !result.ok) throw Error(result.error || "No se pudo consultar la compra.");
  return result;
}
form.onsubmit = async event => {
  event.preventDefault();
  const button = form.querySelector(".cta");
  if (button.disabled) return;
  button.disabled = true;
  message("Preparando el pago seguro…");
  try {
    const { payment } = await api("", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ people: Number(people.value), email: el("email").value.trim(), accepted: el("accepted").checked }),
    });
    sessionStorage.setItem("gift-" + payment.reference, payment.receipt);
    const redirect = document.createElement("form");
    redirect.method = "POST";
    redirect.action = payment.url;
    for (const [name,value] of Object.entries(payment.fields)) {
      const field = document.createElement("input");
      Object.assign(field, { type:"hidden", name, value });
      redirect.append(field);
    }
    document.body.append(redirect);
    redirect.submit();
  } catch (error) {
    button.disabled = false;
    message(error.message || "No se pudo iniciar el pago. Inténtalo más tarde.");
  }
};

async function receipt(attempt = 0) {
  el("buy").hidden = true;
  el("receipt").hidden = false;
  const details = el("details");
  details.textContent = "Esperando la confirmación del banco…";
  try {
    const token = sessionStorage.getItem("gift-" + order);
    if (!token) throw Error();
    const { gift } = await api("/receipt", { headers: { "X-Gift-Token": token } });
    if (gift.status === "paid") {
      document.querySelector("h1").textContent = "Tu regalo está listo.";
      details.textContent = "Pago confirmado · " + gift.amountCents / 100 + " € · " + gift.reference +
        ". Comparte el enlace del bono para que elijan mesa para " + gift.people + (gift.people === 1 ? " persona." : " personas.") +
        " Bebidas aparte. " + (gift.emailed ? "También lo hemos enviado a tu correo." : "Guarda el enlace por si no recibes el correo.");
      el("open").href = gift.url;
      el("open").hidden = el("send").hidden = false;
      el("send").onclick = () => copy(gift.url, "Enlace del bono copiado. Compártelo solo con quien recibe el regalo.");
    } else if (gift.status === "denied") {
      details.textContent = "Pago rechazado. No se ha emitido el bono.";
      el("retry").hidden = false;
    } else if (gift.status === "pending" && attempt < 12) {
      setTimeout(() => receipt(attempt + 1), 2500);
    } else throw Error();
  } catch {
    details.textContent = "No hemos podido confirmar el pago aquí. Revisa tu correo antes de volver a pagar. Si necesitas ayuda, contacta con Perigallo indicando el pedido " + order + ".";
  }
}
if (order) receipt();
