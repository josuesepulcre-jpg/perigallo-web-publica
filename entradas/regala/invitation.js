import { letter,enableDownload } from "./card.mjs?v=4";
async function openInvitation(){
  const target=document.getElementById("invitation");
  const token=location.hash.slice(1);
  // The example URL registered with Meta opens the read-only calendar, never a paid voucher.
  if(token==="a".repeat(64)){
    location.replace("https://reservas.perigallo.com/reservar?bono=muestra");
    return;
  }
  try {
    if(!/^[a-f0-9]{64}$/.test(token)) throw Error();
    const response=await fetch("/api/gifts/invitation",{headers:{"X-Gift-Token":token},cache:"no-store"});
    if(response.status===410) {
      target.innerHTML='<div class="letter"><h2>Esta tarjeta ha caducado.</h2><a class="cta" href="/contacto/">Contactar con Perigallo ↗</a></div>';
      return;
    }
    if(!response.ok) throw Error();
    const {gift}=await response.json();
    if(!gift?.bookingUrl || !gift.people) throw Error();
    letter(target,gift);
    document.getElementById("tools").hidden=false;
    enableDownload(gift);
    document.getElementById("share").onclick=async()=>{
      const feedback=document.querySelector(".feedback");
      try {
        if(navigator.share) {
          await navigator.share({title:"Regala Perigallo",text:"Una mesa para ti en Perigallo",url:gift.url});
        } else {
          await navigator.clipboard.writeText(gift.url);
          feedback.textContent="Enlace privado copiado. Compártelo solo con quien recibe el regalo.";
        }
      } catch(error) {
        if(error.name!=="AbortError") feedback.textContent="Para compartir la invitación, copia el enlace completo de esta página.";
      }
    };
  } catch {
    target.innerHTML='<div class="letter"><h2>No hemos podido abrir la invitación.</h2><p>Comprueba que tienes el enlace completo o vuelve a intentarlo en unos minutos.</p><a class="cta" href="/contacto/">Contactar con Perigallo ↗</a></div>';
  }
}
openInvitation();
