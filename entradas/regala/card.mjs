import { engraving } from "./olive.mjs";
const words=["","una persona","dos personas","tres personas","cuatro personas","cinco personas","seis personas"];

export function cover(card) {
  const panel=document.createElement("div");
  panel.className="cover";
  panel.innerHTML=`<img alt="Perigallo" src="/brand/perigallo-lockup-white.svg">
    <div class="menu">Menú <em>degustación</em></div><p class="count"></p>`;
  panel.querySelector(".count").textContent="Para "+words[card.people];
  panel.append(engraving(),engraving());
  return panel;
}

export function letter(container,card) {
  const note=document.createElement("div");
  note.className="letter";
  note.innerHTML=`<h2></h2><p class="dedication"></p><p class="signature"></p>
    <div class="venue">Finca La Llaguna · Crevillent, Alicante</div>
    <p class="fine">Bebidas aparte · Un solo canje según disponibilidad</p>`;
  note.querySelector("h2").textContent=card.recipient?"Para "+card.recipient:"Una mesa para ti";
  note.querySelector(".dedication").textContent=card.message || "Hay regalos que se disfrutan sin prisa. Este es uno de ellos.";
  note.querySelector(".signature").textContent=card.sender?"De parte de "+card.sender:"";
  if(card.bookingUrl) {
    const expiry=document.createElement("p");
    expiry.className="fine";
    expiry.textContent="Menú pagado · Disfrútalo hasta el "+card.expiresOn.split("-").reverse().join("/")+" incluido";
    const code=document.createElement("p");
    code.className="code";
    code.textContent=card.printCode;
    note.append(expiry,code);
    const link=document.createElement("a");
    link.className="cta";
    link.textContent="Elegir fecha y hora   →";
    link.href=card.bookingUrl;
    note.append(link);
  } else {
    const label=document.createElement("p");
    label.className="label";
    label.textContent="Vista previa · 3 meses desde el pago";
    note.append(label);
  }
  container.replaceChildren(cover(card),note);
}

export function enableDownload(card) {
  const button=document.getElementById("download");
  button.onclick=async()=>{
    button.disabled=true;
    const feedback=document.querySelector(".feedback");
    feedback.textContent="";
    try {
      const {downloadCard}=await import("./card-pdf.mjs?v=3");
      await downloadCard(card);
    } catch {
      feedback.textContent="No se ha podido descargar el PDF. El enlace de la invitación sigue disponible.";
    } finally { button.disabled=false; }
  };
}
