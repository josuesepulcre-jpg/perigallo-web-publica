import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { renderGift } from "../../entradas/regala/card-pdf.mjs";
const require=createRequire(import.meta.url);
const {jsPDF}=require("../../assets/vendor/jspdf.umd.min.js");
const qrcode=require("../../assets/vendor/qrcode-generator.min.js");
const font=readFileSync(new URL("../../brand/Geist-Regular.ttf",import.meta.url)).toString("base64");
const display=readFileSync(new URL("../../entradas/regala/bodoni-moda-latin-400-normal.ttf",import.meta.url)).toString("base64");
const italic=readFileSync(new URL("../../entradas/regala/bodoni-moda-latin-400-italic.ttf",import.meta.url)).toString("base64");
const logo="data:image/png;base64,"+readFileSync(new URL("../../brand/perigallo-lockup-white.png",import.meta.url)).toString("base64");
try {
  const card=JSON.parse(readFileSync(0,"utf8"));
  const doc=renderGift({jsPDF,qrcode,font,logo,display,italic},card);
  process.stdout.write(Buffer.from(doc.output("arraybuffer")));
} catch {
  process.exitCode=1;
}
