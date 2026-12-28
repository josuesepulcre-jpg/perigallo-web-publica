(function () {
  'use strict';

  const money = new Intl.NumberFormat('es-ES', {style:'currency', currency:'EUR'});
  const alphabetical = new Intl.Collator('es', {sensitivity:'base', numeric:true});
  const counts = ['people', 'adults', 'children', 'invited'];
  const labels = ['Personas', 'Adultos', 'Niños', 'Invitados'];
  const trim = value => String(value ?? '').trim();
  const normalized = value => trim(value).toLocaleLowerCase('es').normalize('NFD')
    .replace(/[\u0300\u0301\u0308]/g, '').normalize('NFC').replace(/\s+/g,' ');

  function phoneKey(value) {
    const digits = trim(value).replace(/[\s().-]/g,'').replace(/^(?:\+|00)/,'');
    if (!/^[1-9]\d{6,14}$/.test(digits) || /^(\d)\1+$/.test(digits)) return '';
    return /^[6789]\d{8}$/.test(digits) ? '34'+digits : digits;
  }

  function totals(entries) {
    const result = {people:0, adults:0, children:0, invited:0, due:0, inside:0};
    for (const entry of entries) {
      for (const key of Object.keys(result)) result[key] += entry[key];
    }
    return result;
  }

  // A ticket provides arrival information, never an additional place.
  function prepare(orders, attendees, orderNotes) {
    const guests = new Map();
    for (const t of attendees) {
      if (t.status !== 'issued' && t.status !== 'reserved') continue;
      const key = Number(t.order_id);
      if (!guests.has(key)) guests.set(key, []);
      guests.get(key).push(t);
    }
    const seen = new Set();
    const rows = [];
    for (const o of orders) {
      const id = Number(o.id);
      if (seen.has(id)) continue;
      seen.add(id);
      const people = Number(o.ticket_quantity), children = Number(o.child_quantity || 0);
      if (!people) continue;
      const name = trim(o.name).replace(/\s+/g, ' ');
      const phone = phoneKey(o.phone), email = trim(o.email).toLowerCase();
      const tickets = guests.get(id) || [];
      const names = tickets.map(t => trim(t.name)).filter(n => n && normalized(n) !== normalized(name) && !/^acompa[ñn]ante\s+\d+(\s+de\b.*)?$/i.test(n));
      const due = o.is_reservation ? Number(o.outstanding_cents) :
        (o.status === 'paid' || o.payment_status === 'paid' ? 0 : Number(o.total_cents));
      rows.push({
        name: name || 'Sin nombre', holder: normalized(name), phone,
        email: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? email : '',
        ref: trim(o.redsys_order) || String(id), time: trim(o.reservation_time),
        people, children, adults: people-children, invited:Number(o.invited_quantity || 0),
        due, notes:orderNotes(o), names,
        inside:Math.min(people,tickets.filter(t => t.status==='issued' && t.access_status==='inside').length)
      });
    }
    return rows.sort((a,b) => alphabetical.compare(a.name,b.name) || alphabetical.compare(a.ref,b.ref));
  }

  function makeReport(rows, grouped=true) {
    // When a shared email points to two phones, keep the reservations distinct.
    const phonesByEmail = new Map();
    for (const r of rows) {
      if (!r.email || !r.phone) continue;
      const key = JSON.stringify([r.holder,r.email]);
      if (!phonesByEmail.has(key)) phonesByEmail.set(key,new Set());
      phonesByEmail.get(key).add(r.phone);
    }
    const groups = new Map();
    for (const r of rows) {
      const phones = phonesByEmail.get(JSON.stringify([r.holder,r.email]));
      const phone = r.phone || (phones?.size===1 ? [...phones][0] : '');
      const contact = phone || (phones?.size>1 ? '' : r.email);
      const key = grouped && r.holder && contact ? JSON.stringify([r.holder,contact]) : r;
      if (!groups.has(key)) groups.set(key,[]);
      groups.get(key).push(r);
    }
    const lines = Array.from(groups.values(), parts => {
      const multiple = parts.length > 1;
      const prefix = p => multiple ? p.ref+' · ' : '';
      const references = parts.map(p => [p.ref, p.time, multiple ? p.people+' pers.' : ''].filter(Boolean).join(' · '));
      const notes = parts.filter(p => p.notes).map(p => prefix(p)+p.notes);
      const companions = parts.filter(p => p.names.length).map(p => prefix(p)+p.names.join(', '));
      const amounts = parts.filter(p => p.due>0).map(p => prefix(p)+money.format(p.due/100));
      const sum = totals(parts);
      const balance = sum.due>0 ? (amounts.length>1 ? ['Total '+money.format(sum.due/100), ...amounts] : amounts)
        : [sum.people===sum.invited ? 'Invitación' : 'Pagado'];
      return {...sum, name:parts[0].name, references, notes, companions, balance};
    });
    return {grouped, lines, totals:totals(lines), orders:rows.length};
  }

  function csv(report) {
    function cell(value) {
      let text = String(value);
      if (/^[\s\u0000-\u001f]*[=+@-]/.test(text)) text = "'"+text;
      return '"'+text.replace(/"/g,'""')+'"';
    }
    const data = [['Nombre','Reserva',...labels,'Notas']];
    for (const r of report.lines) data.push([r.name,r.references.join(' | '),...counts.map(k=>r[k]),r.notes.join(' | ')]);
    data.push(['TOTAL',report.orders,...counts.map(k=>report.totals[k]),'']);
    return '\uFEFF'+data.map(row=>row.map(cell).join(';')).join('\r\n')+'\r\n';
  }

  function preview(container,report) {
    const table = document.createElement('table');
    table.className = 'reservation-table sheets-table';
    const headers = ['Nombre','Reserva',...labels,'Notas'];
    const head = table.createTHead().insertRow();
    for (const title of headers) {
      const th = document.createElement('th');
      th.scope = 'col';
      th.textContent = title;
      head.append(th);
    }
    const body = table.createTBody();
    for (const r of report.lines) {
      const row = body.insertRow();
      const values = [r.name,r.references.join('\n'),...counts.map(k=>r[k]),r.notes.join('\n')||'—'];
      values.forEach((v,i)=>{
        const cell = row.insertCell();
        cell.dataset.label = headers[i];
        cell.textContent = v;
      });
    }
    const total = document.createElement('div');
    total.className = 'sheets-totals';
    const metrics = [['Reservas',report.orders],...counts.map((key,i)=>[labels[i],report.totals[key]])];
    if (report.grouped) metrics.unshift(['Titulares',report.lines.length]);
    for (const [label,value] of metrics) {
      const span = document.createElement('span'), number = document.createElement('strong');
      number.textContent=value;
      span.append(label,number);
      total.append(span);
    }
    const wrap = document.createElement('div');
    wrap.className='reservation-table-wrap';
    wrap.append(table);
    container.replaceChildren(total,wrap);
  }

  function pdf(report, event, door) {
    if (!window.jspdf?.jsPDF) throw new Error('No se pudo cargar el generador de PDF. Recarga la página.');
    const doc = new window.jspdf.jsPDF({orientation:'landscape',unit:'mm',format:'a4',compress:true});
    const left=10, right=287, bottom=193, lineHeight=4.75;
    const title = door ? 'Lista de puerta' : 'Resumen de reservas';
    const stamp = new Intl.DateTimeFormat('es-ES',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Madrid'}).format(new Date());
    const all = report.totals;
    const columns = door ? [
      ['Nombre',46],['Reserva',39],['Personas',18],['Adultos',15],['Niños',13],['Notas y acompañantes',66],['Pendiente',35],['Llegadas',45]
    ] : [
      ['Nombre',51],['Reserva',48],['Personas',18],['Adultos',16],['Niños',14],['Invitados',18],['Notas',112]
    ];
    const boxCount = 8;
    const text = value => String(value).replace(/[–—]/g,'-').replace(/[‘’]/g,"'").replace(/[“”]/g,'"')
      .replace(/…/g,'...').replace(/\u00a0/g,' ').replace(/[^\x20-\xff€\n]/gu,' ');
    function font(size,bold=false,shade=25) {
      doc.setFont('helvetica',bold?'bold':'normal');
      doc.setFontSize(size);
      doc.setTextColor(shade);
    }
    function header() {
      font(9,true);
      doc.text('P E R I G A L L O',left,12);
      font(9);
      doc.text(text(event),right,12,{align:'right',maxWidth:215});
      const offset=doc.splitTextToSize(text(event),215).length*4;
      font(18,true);
      doc.text(title,left,19+offset);
      font(10,true);
      doc.text(report.grouped?'Por titular':'Por reserva individual',right,19+offset,{align:'right'});
      const figures = [report.orders+(report.orders===1?' reserva':' reservas'),all.people+(all.people===1?' persona':' personas'),
        all.adults+(all.adults===1?' adulto':' adultos'),all.children+(all.children===1?' niño':' niños'),
        all.invited+(all.invited===1?' invitado incluido':' invitados incluidos')];
      if (report.grouped) figures.unshift(report.lines.length+(report.lines.length===1?' titular':' titulares'));
      if (door) figures.push('Pendiente   '+text(money.format(all.due/100)));
      font(10);
      doc.text(figures.join('     /     '),left,26+offset);
      let x=left;
      const top=30+offset;
      doc.setFillColor(232,232,228);
      doc.rect(left,top,right-left,8,'F');
      font(7.5,true);
      columns.forEach(([label,width],i)=>{
        const numeric=i>=2 && i<=(door?4:5);
        doc.text(label.toUpperCase(),x+(numeric?width/2:2),top+5.1,{align:numeric?'center':'left'});
        x+=width;
      });
      return top+8;
    }
    const pageStart=header();
    let y=pageStart;
    function nextPage() {doc.addPage(); y=header();}
    for (const r of report.lines) {
      const details = door ? r.notes.concat(r.companions.map(n=>'Acompañantes · '+n)) : r.notes;
      const values = door ? [r.name,r.references,r.people,r.adults,r.children,details,r.balance,[]]
        : [r.name,r.references,r.people,r.adults,r.children,r.invited,details];
      const isNumber = i=>i>=2 && i<=(door?4:5);
      const style = i=>font(i===2 ? 11 : (i===0?9.5:8.5),i===0||i===2);
      const cells = values.map((value,i)=>{
        if (door && i===7) return Array(Math.ceil(r.people/boxCount)).fill('');
        style(i);
        const parts = Array.isArray(value)?value:[value];
        return (parts.length?parts:['-']).flatMap(s=>doc.splitTextToSize(text(s),columns[i][1]-4));
      });
      const lines=Math.max(...cells.map(c=>c.length));
      // Keep ordinary groups on one page. Very long notes continue under the same holder.
      if (y+lines*lineHeight+5>bottom && y>pageStart) nextPage();
      let start=0;
      while (start<lines) {
        const take=Math.min(lines-start,Math.floor((bottom-y-5)/lineHeight));
        if (take<=0) throw new Error('El encabezado es demasiado largo para la hoja.');
        let x=left;
        columns.forEach(([,width],i)=>{
          if (door && i===7) {
            for(let n=start*boxCount;n<Math.min(r.people,(start+take)*boxCount);n++){
              const bx=x+2+(n%boxCount)*5.1, by=y+2.5+(Math.floor(n/boxCount)-start)*lineHeight;
              doc.setDrawColor(85);
              doc.rect(bx,by,3.55,3.55);
              if(n<r.inside){doc.line(bx,by,bx+3.55,by+3.55);doc.line(bx+3.55,by,bx,by+3.55);}
            }
          } else {
            style(i);
            const cell = cells[i].slice(start,start+take);
            if (i===0 && start && !cell.length) cell.push(cells[0][0], '(continuación)');
            cell.forEach((line,j)=>doc.text(line,x+(isNumber(i)?width/2:2),y+5.9+j*lineHeight,
              {align:isNumber(i)?'center':'left',maxWidth:width-3}));
          }
          x+=width;
        });
        y+=Math.max(take,start?2:1)*lineHeight+5;
        doc.setDrawColor(192);
        doc.line(left,y,right,y);
        start+=take;
        if(start<lines) nextPage();
      }
    }
    const pages=doc.getNumberOfPages();
    for(let page=1; page<=pages; page++){
      doc.setPage(page);
      font(8,false,70);
      const help = door?'Una casilla por persona. Las marcadas corresponden a personas que ya están dentro.':'Los invitados están incluidos en el total de personas. Se incluyen las reservas activas pendientes de pago.';
      doc.text(help,left,201);
      doc.text('Uso interno   /   '+stamp+' Madrid   /   '+page+' de '+pages,right,201,{align:'right'});
    }
    return doc;
  }

  function download(report,kind,title,slug) {
    const suffix=slug+(report.grouped?'-por-titular':'-por-reserva');
    if (kind!=='csv') {
      const door=kind==='door';
      pdf(report,title,door).save((door?'lista-puerta-':'resumen-')+suffix+'.pdf');
      return;
    }
    const url=URL.createObjectURL(new Blob([csv(report)],{type:'text/csv;charset=utf-8'}));
    const a=document.createElement('a');
    a.href=url;
    a.download='resumen-'+suffix+'.csv';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  }

  function init(root,load) {
    const dialog=root.querySelector('[data-event-sheets]');
    const open=root.querySelector('[data-open-sheets]');
    const eventSelect=root.querySelector('[data-admin-sales-event]');
    const status=dialog.querySelector('[data-sheets-status]');
    const hint=dialog.querySelector('[data-sheets-hint]');
    const container=dialog.querySelector('[data-sheets-preview]');
    const mode=dialog.querySelector('[data-sheets-mode]');
    const buttons=dialog.querySelectorAll('[data-sheet]');
    let sheet, report, sequence=0;
    function render() {
      report=sheet?.rows.length?makeReport(sheet.rows,mode.value==='group'):null;
      mode.disabled=!report;
      buttons.forEach(b=>b.disabled=!report);
      container.replaceChildren();
      hint.textContent='';
      if (!report) return;
      hint.textContent=(report.grouped?'Se agrupan las compras con el mismo titular y teléfono. Si falta el teléfono, se usa el correo cuando identifica a un solo titular. ':'Cada compra figura por separado. ')+
        'Incluye todas las reservas y ventas activas del evento. Los invitados ya están incluidos en el total.';
      preview(container,report);
    }
    open.onclick=async()=>{
      const id=Number(eventSelect.value), current=++sequence;
      if(!id)return;
      dialog.querySelector('[data-sheets-event]').textContent=eventSelect.selectedOptions[0].textContent;
      status.textContent='Preparando las hojas…';
      sheet=null;
      render();
      dialog.showModal();
      try{
        const data=await load(id);
        if(current!==sequence||!dialog.open)return;
        sheet=data;
        status.textContent=data.rows.length?'':'No hay reservas o ventas activas en este evento.';
        render();
      }catch(error){if(current===sequence)status.textContent=error.message;}
    };
    dialog.querySelector('[data-close-sheets]').onclick=()=>dialog.close();
    dialog.onclose=()=>{sequence++;sheet=null;render();};
    mode.onchange=render;
    buttons.forEach(b=>b.onclick=()=>{
      if(!report)return;
      status.textContent='';
      try{download(report,b.dataset.sheet,sheet.title,sheet.slug);}
      catch(error){status.textContent=error.message;}
    });
  }
  window.PerigalloEventSheets={init,prepare,makeReport,csv,download};
})();
