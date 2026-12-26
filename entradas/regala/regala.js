import { cover, letter, enableDownload } from "./card.mjs";
const el = id => document.getElementById(id);
const query = new URLSearchParams(location.search);
const people = el("people");
const form = document.querySelector("form");
const order = query.get("pedido");
const message = text => { document.querySelector(".feedback").textContent = text; };
const currentCard = () => ({
  people:Number(people.value), recipient:el("recipient").value.trim(), sender:el("sender").value.trim(),
  message:el("message").value.trim().replace(/\s+/gu," "),
});
function display(card) {
  el("cover").replaceChildren(cover(card));
  const person=document.createElement("span");
  person.className="inscription";
  person.textContent=card.recipient ? card.recipient : "Finca La Llaguna · Crevillent";
  el("cover").append(person);
}
const dialog=document.querySelector("dialog");
el("view").onclick=el("preview").onclick=()=>{
  letter(el("sample"),currentCard());
  dialog.showModal();
};
el("close").onclick=()=>dialog.close();
dialog.addEventListener("click",event=>{ if(event.target===dialog) dialog.close(); });
el("recipient").oninput=()=>display(currentCard());
function resizeNote(){
  const field=el("message");
  if(!field.offsetWidth) return;
  el("length").textContent=field.value.length+" / 180";
  field.style.height="auto";
  field.style.height=(field.scrollHeight+2)+"px";
}
el("message").oninput=resizeNote;
window.addEventListener("resize",resizeNote);
document.fonts.ready.then(resizeNote);

function update() {
  display(currentCard());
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
  "Enlace de pago copiado · " + el("total").textContent + ". Solo incluye el número de comensales. Quien pague podrá personalizar el regalo.");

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
      body: JSON.stringify({ ...currentCard(), email: el("email").value.trim(), accepted: el("accepted").checked }),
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
  el("buy").hidden = el("view").hidden = true;
  el("receipt").hidden = false;
  const details = el("details");
  details.textContent = "Esperando la confirmación del banco…";
  try {
    const token = sessionStorage.getItem("gift-" + order);
    if (!token) throw Error();
    const { gift } = await api("/receipt", { headers: { "X-Gift-Token": token } });
    if (gift.status === "paid") {
      display(gift);
      el("status").textContent="Compra confirmada";
      el("title").innerHTML="Tu regalo <em>está listo.</em>";
      details.textContent = gift.emailed ? "Hemos enviado la invitación a tu correo. También puedes compartirla ahora." : "Guarda ahora el enlace o descarga la tarjeta por si no recibes el correo.";
      el("summary").textContent=gift.people+(gift.people===1?" persona":" personas")+" · Pedido "+gift.reference;
      el("paid").textContent=gift.amountCents/100+" €";
      el("open").href=gift.url;
      el("ready").hidden=false;
      enableDownload(gift);
      el("send").onclick = () => copy(gift.url, "Enlace del bono copiado. Compártelo solo con quien recibe el regalo.");
    } else if (gift.status === "denied") {
      el("title").textContent="Pago no realizado";
      details.textContent = "Pago rechazado. No se ha emitido el bono.";
      el("retry").hidden = false;
    } else if (gift.status === "pending" && attempt < 12) {
      setTimeout(() => receipt(attempt + 1), 2500);
    } else throw Error();
  } catch {
    el("title").textContent="Revisa tu compra";
    details.textContent = "No hemos podido confirmar el pago aquí. Revisa tu correo antes de volver a pagar. Si necesitas ayuda, contacta con Perigallo indicando el pedido " + order + ".";
  }
}
if (/^[0-9]{4}BG[A-F0-9]{6}$/.test(order)) receipt();
