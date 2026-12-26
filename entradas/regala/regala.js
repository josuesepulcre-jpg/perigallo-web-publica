import { cover, letter, enableDownload } from "./card.mjs?v=4";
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
  el("selection").textContent="Menú degustación · "+count+(count===1?" persona":" personas");
  el("payTotal").textContent=el("total").textContent = count * 38 + " €";
  el("manual").hidden = true;
  message("");
}
if (/^[1-6]$/.test(query.get("personas"))) people.value = query.get("personas");
el("minus").onclick = () => { people.selectedIndex--; update(); };
el("plus").onclick = () => { people.selectedIndex++; update(); };
people.onchange = update;
update();

const delivery=()=>form.elements.delivery.value;
function chooseDelivery() {
  const mail=delivery()==="email", mobile=delivery()==="whatsapp";
  el("guide").textContent=mail ? "Al confirmar el pago, enviaremos la invitación y el PDF sin precio a esta dirección."
    : mobile ? "En cuanto se confirme el pago, Perigallo enviará la invitación por WhatsApp a este número. Incluirá el código y un enlace para reservar, sin mostrar el precio."
    : "Recibirás una tarjeta sin precio, con QR y código de reserva. Puedes imprimirla o compartir el enlace cuando quieras.";
  el("toEmail").hidden=!mail;
  el("consent").hidden=el("toPhone").hidden=!mobile;
  for (const [id,active] of [["mailTo",mail],["phoneTo",mobile],["permission",mobile]]) {
    el(id).required=active;
    el(id).disabled=!active;
  }
}
el("delivery").onchange=chooseDelivery;
chooseDelivery();
window.addEventListener("pageshow",chooseDelivery);

function showCheckout(active) {
  el("personalize").hidden=active;
  el("checkout").hidden=el("checkout").disabled=!active;
  el("first").removeAttribute("aria-current");
  el("second").removeAttribute("aria-current");
  el(active?"second":"first").setAttribute("aria-current","step");
  el("manual").hidden=true;
  message("");
  const heading=el(active?"checkout":"personalize").querySelector("h1");
  heading.focus({preventScroll:true});
  if(document.querySelector(".steps").getBoundingClientRect().top<0) {
    document.querySelector(".steps").scrollIntoView({block:"start"});
  }
  if(!active) resizeNote();
}
el("next").onclick=el("second").onclick=()=>showCheckout(true);
el("first").onclick=el("edit").onclick=()=>showCheckout(false);
function toggleSuggestions() {
  const opening=el("suggestions").hidden;
  el("suggestions").hidden=!opening;
  el("ideas").setAttribute("aria-expanded",String(opening));
  el("ideas").querySelector("span").textContent=opening?"−":"+";
}
el("ideas").onclick=toggleSuggestions;
for(const choice of el("suggestions").querySelectorAll("button")) {
  choice.onclick=()=>{
    el("message").value=choice.textContent;
    resizeNote();
    toggleSuggestions();
    el("message").focus();
  };
}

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
  if (el("checkout").hidden) return showCheckout(true);
  const button = el("pay");
  if (button.disabled) return;
  button.disabled = true;
  el("first").disabled=el("second").disabled=el("edit").disabled=true;
  message("Preparando el pago seguro…");
  try {
    const contact=delivery()==="whatsapp" ? el("phoneTo").value.replace(/[ ()-]/g,"") : delivery()==="email" ? el("mailTo").value.trim() : "";
    const { payment } = await api("", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...currentCard(), delivery:delivery(), contact, automatic:delivery()==="whatsapp", permission:el("permission").checked, email: el("email").value.trim(), accepted: el("accepted").checked }),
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
    el("first").disabled=el("second").disabled=el("edit").disabled=false;
    message(error.message || "No se pudo iniciar el pago. Inténtalo más tarde.");
  }
};

async function receipt(attempt = 0) {
  el("buy").hidden = el("view").hidden = true;
  el("receipt").hidden = false;
  const details = el("details");
  if (!attempt) details.textContent = "Esperando la confirmación del banco…";
  try {
    const token = sessionStorage.getItem("gift-" + order);
    if (!token) throw Error();
    const { gift } = await api("/receipt", { headers: { "X-Gift-Token": token } });
    if (gift.status === "paid") {
      display(gift);
      el("status").textContent="Compra confirmada";
      el("title").innerHTML="Tu regalo <em>está listo.</em>";
      const mobile=gift.delivery==="whatsapp";
      const sent=gift.deliveryStatus==="sent";
      const waiting=gift.delivery!=="personal" && !gift.deliveryStatus;
      const number=sessionStorage.getItem("mobile-"+order);
      // Only purchases started before automatic delivery can still require this step.
      const manual=mobile && gift.deliveryStatus==="manual" && /^[1-9][0-9]{7,14}$/.test(number);
      el("whatsapp").hidden=!manual;
      if(manual) el("whatsapp").href="https://wa.me/"+number+"?text="+encodeURIComponent("¡Te regalo una comida en Perigallo! Abre tu invitación para elegir día y hora. "+gift.url);
      if(!manual) sessionStorage.removeItem("mobile-"+order);
      details.textContent=(mobile && gift.deliveryStatus==="accepted" ? "WhatsApp ha aceptado la invitación para su envío. Ya no tienes que hacer nada."
        : sent ? "Hemos enviado la invitación por "+(mobile?"WhatsApp.":"correo electrónico.")
        : waiting ? "Estamos preparando el envío. Consulta el estado en tu correo."
        : manual ? "Falta enviarlo. Abre WhatsApp y confirma el envío."
        : gift.deliveryStatus==="manual" ? "Comparte la invitación por WhatsApp."
        : gift.deliveryStatus==="failed" ? "No hemos podido confirmar el envío. Si la invitación no llega, puedes compartir el enlace."
        : "Descarga la tarjeta para imprimirla o comparte la invitación.")
        +" Válido hasta el "+gift.expiresOn.split("-").reverse().join("/")+", incluido.";
      if(!gift.emailed && attempt>=5) details.textContent+=" Guarda el enlace o descarga el PDF por si no recibes el correo.";
      if((waiting || (!gift.emailed && gift.delivery==="personal")) && attempt<5) setTimeout(()=>receipt(attempt+1),2500);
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
