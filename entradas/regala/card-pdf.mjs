import { olive } from "./olive.mjs";

export function renderGift({ jsPDF, qrcode, font, logo }, card) {
  const pdf=new jsPDF({orientation:"portrait",unit:"mm",format:[148,210],compress:true});
  pdf.addFileToVFS("Geist-Regular.ttf",font);
  pdf.addFont("Geist-Regular.ttf","Geist","normal");
  pdf.setProperties({title:"Regala Perigallo · Menú degustación",author:"Perigallo"});
  const dark=[29,56,45],gold=[212,186,131],ivory=[252,249,241],bronze=[118,89,46];
  function center(text,y,size,style="body",color=dark) {
    pdf.setFont(style==="body"?"Geist":"times",style==="italic"?"italic":"normal");
    pdf.setFontSize(size).setTextColor(...color);
    pdf.text(text,74,y,{align:"center"});
  }
  function fitted(text,y,size,width=115) {
    pdf.setFont("Geist","normal").setFontSize(size);
    center(text,y,Math.min(size,size*width/Math.max(1,pdf.getTextWidth(text))));
  }
  pdf.setFillColor(...ivory).rect(0,0,148,210,"F");
  pdf.setFillColor(...dark).rect(0,0,148,73,"F");
  pdf.setDrawColor(...gold).setLineWidth(.24).rect(5,5,138,200);
  pdf.setLineWidth(.10);
  for(const flip of [true,false]){
    for(const path of olive()) {
      const [x,y,...rest]=path.map((v,i)=>i%2?(flip?11+v*.57:62-v*.57):(flip?39-v*.44:109+v*.44));
      pdf.lines([rest.map((n,i)=>n-(i%2?y:x))],x,y,[1,1],"S",false);
    }
  }
  pdf.addImage(logo,"PNG",53,13,42,42*150/1240);
  center("Menú",34,30,"serif",ivory);
  center("degustación",46,32,"italic",gold);
  center(card.people===1?"PARA UNA PERSONA":"PARA "+["","","DOS","TRES","CUATRO","CINCO","SEIS"][card.people]+" PERSONAS",59,9,"body",ivory);
  const title=card.recipient?"Para "+card.recipient:"Una mesa para ti";
  fitted(title,91,19);
  const note=card.message || "Hay regalos que se disfrutan sin prisa. Este es uno de ellos.";
  let size=12, lines;
  do {
    pdf.setFont("Geist","normal").setFontSize(size);
    lines=pdf.splitTextToSize(note,106);
    if (lines.length <= 5 || size <= 9) break;
    size -= .5;
  } while (true);
  const spacing=Math.min(5.7,28/lines.length);
  lines.forEach((line,i)=>center(line,112+(i-(lines.length-1)/2)*spacing,size));
  if(card.sender) fitted("De parte de "+card.sender,135,11);
  pdf.setDrawColor(177,149,95).setLineWidth(.25).line(64,142,84,142);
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
  const [logo,font]=await Promise.all([asset("/brand/perigallo-lockup-white.png"),asset("/brand/Geist-Regular.ttf"),
    window.jspdf || loadScript("/assets/vendor/jspdf.umd.min.js"),
    window.qrcode || loadScript("/assets/vendor/qrcode-generator.min.js")]);
  renderGift({jsPDF:window.jspdf.jsPDF,qrcode:window.qrcode,logo,font:font.split(",")[1]},card).save("Regala-Perigallo.pdf");
}
