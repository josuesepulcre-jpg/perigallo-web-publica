import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
const url = "https://perigallo.com/entradas/regala/invitacion/#" + "e".repeat(64);
test('The A5 invitation has a clickable private URL and no purchase details', () => {
  for (const message of ["¡Feliz aniversario!", "W".repeat(180)]) {
    const input=JSON.stringify({people:2,recipient:"Clara y Martín",sender:"Lucía",message,url,printCode:"ABCD-1234-EF56-7890-ABCD",expiresOn:"2027-03-26",
      buyer_email:"private@example.invalid",reference:"1234BG555555",amountCents:7600});
    const result=spawnSync(process.execPath,['api/scripts/render-gift-pdf.mjs'],{input});
    assert.equal(result.status,0);
    const pdf=result.stdout.toString('latin1');
    assert.match(pdf,/^%PDF-/);
    assert.match(pdf,/\/Count 1\b/);
    assert.ok(pdf.includes(url));
    assert.ok(!pdf.includes("private@example.invalid") && !pdf.includes("1234BG555555"));
  }
});
