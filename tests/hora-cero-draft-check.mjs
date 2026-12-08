import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const source=readFileSync('assets/js/ticketing.js','utf8');
function extract(name){const start=source.indexOf('  function '+name+'(');return source.slice(start,source.indexOf('\n  function ',start+1));}
const c={Intl,Date,money:new Intl.NumberFormat("es-ES",{style:"currency",currency:"EUR"}),window:{location:{origin:'https://perigallo.com'}},textParagraphs:s=>'<p>'+c.escapeHtml(s)+'</p>',ticketTypeRow:(t,e,p)=>`<article data-event="${e.id}" data-preview="${p}" data-price="${t.final_price_cents}" data-available="${t.available}"></article>`,experienceInformation:()=>''};
vm.createContext(c);for(const name of ['escapeHtml','cents','fmtDateOnly','horaCeroFlightRoute','renderHoraCero'])vm.runInContext(extract(name),c);
const type={id:5,final_price_cents:12000,available:0,max_per_order:10};
const e={id:4,slug:'hora-cero-2026',starts_at:'2026-12-31 14:00:00',title:'La Perigalla — Hora Cero',short_description:'<script>bad</script>',description:'Intro\n\n14:00 · Australia / Sídney\nBarbie\nBrasas\n\n22:00 · Rusia / Moscú\nResopón sorpresa a la rusa\nCena con distintas elaboraciones\n\n00:00 · España\nCampanadas, brindis y uvas\nMedianoche',ticket_types:[type]};
const html=c.renderHoraCero(e,true);assert.equal((html.match(/class="hc-stop"/g)||[]).length,3);assert.match(html,/120,00/);assert.match(html,/Resopón sorpresa a la rusa/);assert.match(html,/España/);assert.match(html,/00:00/);assert.doesNotMatch(html,/22:30/);assert.match(html,/Plazas limitadas/);assert.doesNotMatch(html,/Nuestra medianoche|Nuestra Hora Cero|→ ESPAÑA/);assert.match(html,/data-available="10"/);assert.equal(type.available,0,'Preview must not mutate real stock');assert.doesNotMatch(html,/<script>bad/);assert.match(html,/&lt;script&gt;/);assert.match(c.renderHoraCero(e,false),/data-available="0"/);assert.match(html,/href="#reservar"/);console.log('Hora Cero: editorial chapters, price, escaping, preview-only quantity and immutable stock passed');
const filterStart=source.indexOf('      var types = (event.ticket_types || []).filter(function (type) {');
const filterEnd=source.indexOf('\n      if (!types.length)',filterStart);
const filterCode=source.slice(filterStart,filterEnd);
const checkout={event:{slug:'hora-cero-2026',ticket_types:[{active:false,visible:true,status:'draft'},{active:true,visible:true,status:'archived'}]},preview:true};vm.createContext(checkout);vm.runInContext(filterCode,checkout);assert.equal(checkout.types.length,1,'Authenticated preview accepts the draft ticket');checkout.preview=false;vm.runInContext(filterCode,checkout);assert.equal(checkout.types.length,0,'Public checkout still rejects draft tickets');console.log('Draft checkout isolation passed');
const detailed={...e,description:'Intro\n\n14:00 · Australia\nCóctel\nBienvenida\n> Estación | Pieza pública | Texto <b>seguro</b>\n? Cocina | Propuesta privada | Receta en desarrollo'};
const draftDetail=c.renderHoraCero(detailed,true), publicDetail=c.renderHoraCero(detailed,false);
assert.match(draftDetail,/<details id="hc-destination-1" class="hc-chapter">/);
assert.match(draftDetail,/<article class="hc-piece">/);
assert.match(draftDetail,/Propuesta privada/);
assert.doesNotMatch(publicDetail,/Propuesta privada|Receta en desarrollo/);
assert.match(publicDetail,/Pieza pública/);
assert.match(publicDetail,/Texto &lt;b&gt;seguro&lt;\/b&gt;/);
console.log('Expandable chapter details, escaped menu copy and private proposal isolation passed');

const season = JSON.parse(readFileSync('api/src/season-event-content.json', 'utf8')).hora;
const seasonHtml = c.renderHoraCero({...season, ticket_types: [type]}, false);
assert.equal((seasonHtml.match(/class="hc-stop"/g) || []).length, 7);
assert.match(seasonHtml, /href="#hc-destination-7"[^]*?id="hc-destination-7"[^]*?Campanadas, brindis y uvas/);
assert.equal(season.ends_at, '2027-01-01 00:00:00');
