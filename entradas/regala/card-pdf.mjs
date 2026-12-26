import { olive } from "./olive.mjs";

export function renderGift({ jsPDF, qrcode, font, logo, display, italic }, card) {
  const pdf=new jsPDF({orientation:"portrait",unit:"mm",format:[148,210],compress:true});
  pdf.addFileToVFS("Geist-Regular.ttf",font);
  pdf.addFont("Geist-Regular.ttf","Geist","normal");
  for(const [style,bytes] of [["normal",display],["italic",italic]]) {
    pdf.addFileToVFS("Bodoni-"+style+".ttf",bytes);
    pdf.addFont("Bodoni-"+style+".ttf","Bodoni",style);
  }
  pdf.setProperties({title:"Regala Perigallo · Menú degustación",author:"Perigallo"});
  const dark=[47,50,31],gold=[183,147,90],oliveInk=[83,86,52],ivory=[254,252,247],bronze=[126,89,45];
  const type=style=>pdf.setFont(style==="body"?"Geist":"Bodoni",style==="italic"?"italic":"normal");
  function center(text,y,size,style="body",color=dark) {
    type(style).setFontSize(size).setTextColor(...color);
    pdf.text(text,74,y,{align:"center"});
  }
  function fitted(text,y,size,style="body",color=dark) {
    type(style).setFontSize(size);
    center(text,y,Math.min(size,size*115/Math.max(1,pdf.getTextWidth(text))),style,color);
  }
  pdf.setFillColor(...ivory).rect(0,0,148,210,"F");
  pdf.setDrawColor(...gold).setLineWidth(.23).rect(5,5,138,200);
  pdf.setFillColor(...dark).rect(44,0,60,21,"F");
  pdf.addImage(logo,"PNG",54,9,40,40*150/1240);
  pdf.setLineWidth(.09);
  for(const flip of [true,false]){
    for(const path of olive()) {
      const [x,y,...rest]=path.map((v,i)=>i%2?(flip?28+v*.37:50-v*.37):(flip?40-v*.33:108+v*.33));
      pdf.lines([rest.map((n,i)=>n-(i%2?y:x))],x,y,[1,1],"S",false);
    }
  }
  center("Menú",37,29,"serif");
  center("degustación",49,31,"italic",oliveInk);
  center(card.people===1?"PARA UNA PERSONA":"PARA "+["","","DOS","TRES","CUATRO","CINCO","SEIS"][card.people]+" PERSONAS",61,9,"body",bronze);
  pdf.setLineWidth(.21).line(61,70,87,70);
  const title=card.recipient?"Para "+card.recipient:"Una mesa para ti";
  const note=card.message;
  const titleFont=/^[\u0020-\u00ff\u2010-\u201f]+$/.test(title)?"serif":"body";
  fitted(title,note?86:100,22,titleFont);
  if(note) {
    const style=/^[\u0020-\u00ff\u2010-\u201f]+$/.test(note)?"italic":"body";
    let size=14, lines;
    do {
      type(style).setFontSize(size);
      lines=pdf.splitTextToSize(note,108);
      if (lines.length <= 5 || size <= 9) break;
      size -= .5;
    } while (true);
    const spacing=Math.min(6.6,32/lines.length);
    lines.forEach((line,i)=>center(line,107+(i-(lines.length-1)/2)*spacing,size,style));
  }
  if(card.sender) fitted("De parte de "+card.sender,note?131:114,11,"body",bronze);
  pdf.setLineWidth(.2).line(14,141,134,141);
  const qr=qrcode(0,"M");
  qr.addData(card.url,"Byte");
  qr.make();
  const count=qr.getModuleCount(),cell=37/(count+8);
  pdf.setFillColor(255,255,255).rect(13,148,37,37,"F");
  pdf.setFillColor(...dark);
  for(let i=0;i<count;i++) for(let j=0;j<count;j++) {
    if(qr.isDark(i,j)) pdf.rect(13+(j+4)*cell,148+(i+4)*cell,cell+.025,cell+.025,"F");
  }
  function detail(value,y,size,color=dark) {
    pdf.setFont("Geist","normal").setFontSize(size).setTextColor(...color);
    pdf.text(value,94,y,{align:"center"});
  }
  detail("Escanea el QR o usa tu código en",154,10);
  detail("reservas.perigallo.com/reservar",160,10);
  detail("¿Tienes una tarjeta regalo?",166,9,bronze);
  detail(card.printCode,174,13);
  detail("Menú pagado · Válido hasta el "+card.expiresOn.split("-").reverse().join("/"),182,9);
  pdf.link(13,148,122,37,{url:card.url});
  center("Finca La Llaguna · Crevillent, Alicante",193,9,"body",bronze);
  center("Bebidas aparte · Un solo canje · Sujeto a disponibilidad",199,8);
  return pdf;
}

export async function downloadCard(card) {
  const loadScript = src => new Promise((resolve,reject)=>{
    const script=document.createElement("script");
    script.onload=resolve;
    script.onerror=reject;
    script.src=src;
    document.head.append(script);
  });
  async function asset(url) {
    const response=await fetch(url);
    if (!response.ok) throw Error();
    const blob=await response.blob();
    return new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(reader.result);
      reader.onerror=reject;
      reader.readAsDataURL(blob);
    });
  }
  const [logo,font,display,italic]=await Promise.all([
    asset("/brand/perigallo-lockup-white.png"),asset("/brand/Geist-Regular.ttf"),
    asset("/entradas/regala/bodoni-moda-latin-400-normal.ttf"), asset("/entradas/regala/bodoni-moda-latin-400-italic.ttf"),
    window.jspdf || loadScript("/assets/vendor/jspdf.umd.min.js"),
    window.qrcode || loadScript("/assets/vendor/qrcode-generator.min.js")]);
  renderGift({jsPDF:window.jspdf.jsPDF,qrcode:window.qrcode,logo,font:font.split(",")[1],display:display.split(",")[1],italic:italic.split(",")[1]},card).save("Regala-Perigallo.pdf");
}
