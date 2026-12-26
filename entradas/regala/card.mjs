import { engraving } from "./olive.mjs";
const words=["","una persona","dos personas","tres personas","cuatro personas","cinco personas","seis personas"];

export function cover(card) {
  const scene=document.createElement("div");
  scene.className="stationery";
  scene.innerHTML=`<img class="paper" src="/entradas/regala/papeleria.webp" width="1122" height="1402" alt="">
    <div class="cover">
      <img alt="Perigallo" src="/brand/perigallo-lockup-white.svg">
      <div class="menu">Menú <em>degustación</em></div>
      <p class="count"></p>
      <p class="inscription"></p>
    </div>`;
  const panel=scene.querySelector(".cover");
  panel.querySelector(".count").textContent="Para "+words[card.people];
  const name=panel.querySelector(".inscription");
  name.textContent=card.recipient || "Finca La Llaguna · Crevillent";
  if(card.recipient) {
    name.classList.add("personal");
    // Reserve room between the engraved branches. The full name also appears in the letter.
    if(card.recipient.length>20) name.style.fontSize="2.1cqw";
  }
  panel.append(engraving(),engraving());
  return scene;
}

export function letter(container,card) {
  const note=document.createElement("div");
  note.className="letter";
  note.innerHTML=`<p class="label">Una invitación a Perigallo</p>
    <h2></h2><p class="dedication"></p><p class="signature"></p>
    <div class="experience"><p class="menu-title">Menú degustación</p>
    <p class="party"></p><p>Finca La Llaguna · Crevillent, Alicante</p></div>`;
  note.querySelector("h2").textContent=card.recipient?"Para "+card.recipient:"Una mesa para ti";
  note.querySelector(".dedication").textContent=card.message;
  note.querySelector(".signature").textContent=card.sender?"De parte de "+card.sender:"";
  note.querySelector(".party").textContent=card.people+(card.people===1?" persona":" personas")+" · Bebidas aparte";
  if(card.bookingUrl) {
    const expiry=document.createElement("p");
    expiry.className="valid";
    const date=new Intl.DateTimeFormat("es-ES",{dateStyle:"long",timeZone:"UTC"}).format(new Date(card.expiresOn));
    expiry.textContent="El menú ya está pagado. Disfrútalo hasta el "+date+" incluido, en una sola reserva según disponibilidad.";
    const link=document.createElement("a");
    link.className="cta";
    link.innerHTML="Elegir fecha y hora <span aria-hidden='true'>⟶</span>";
    link.href=card.bookingUrl;
    const code=document.createElement("div");
    code.className="redemption";
    code.innerHTML='<small>Código de reserva</small><span></span><button type="button">Copiar</button>';
    code.querySelector("span").textContent=card.printCode;
    const copy=code.querySelector("button");
    copy.onclick=async()=>{
      try {
        await navigator.clipboard.writeText(card.printCode);
        copy.textContent="Copiado";
        setTimeout(()=>{copy.textContent="Copiar";},2500);
      } catch {
        window.getSelection()?.selectAllChildren(code.querySelector("span"));
        copy.textContent="Copia el texto seleccionado";
      }
    };
    note.append(expiry,link,code);
  } else {
    const label=document.createElement("p");
    label.className="valid";
    label.textContent="Vista previa · Al confirmar el pago, la invitación incluirá la fecha de caducidad, el enlace para reservar y el código de la tarjeta.";
    note.append(label);
  }
  const photo=document.createElement("div");
  photo.className="portrait";
  photo.append(cover(card));
  container.replaceChildren(photo,note);
}

export function enableDownload(card) {
  const button=document.getElementById("download");
  button.onclick=async()=>{
    button.disabled=true;
    const feedback=document.querySelector(".feedback");
    feedback.textContent="";
    try {
      const {downloadCard}=await import("./card-pdf.mjs?v=4");
      await downloadCard(card);
    } catch {
      feedback.textContent="No se ha podido descargar el PDF. El enlace de la invitación sigue disponible.";
    } finally { button.disabled=false; }
  };
}
