import test from 'node:test';
import assert from 'node:assert/strict';
import { decode, monthEndBalances, parseCents } from '../scripts/anonimiseer-rabobank.ts';

const header = '"IBAN/BBAN","Munt","Volgnr","Datum","Bedrag","Saldo na trn","Naam tegenpartij","Omschrijving-1"';

function rabobank(...rows: string[]) {
  return [header, ...rows].join('\r\n') + '\r\n';
}

test('de uitvoer bevat per maand alleen de einddatum en het laatste saldo', () => {
  const output = monthEndBalances(rabobank(
    '"NL11RABO0123456789","EUR","000000000000000101","2026-01-02","+250,00","+10.250,00","J. Fictief","Sparen"',
    '"NL11RABO0123456789","EUR","000000000000000102","2026-01-20","-1.000,00","+9.250,00","J. Fictief","Naar betaalrekening"',
    '"NL11RABO0123456789","EUR","000000000000000103","2026-02-28","+0,05","+9.250,05","","Rente"',
  ));

  assert.equal(output, 'datum,saldo\n2026-01-31,9250.00\n2026-02-28,9250.05\n');
  assert.ok(!output.includes('Fictief') && !output.includes('RABO'));
});

test('een maand zonder transacties houdt het saldo van de maand ervoor', () => {
  const output = monthEndBalances(rabobank(
    '"NL11RABO0123456789","EUR","1","2025-11-15","+100,00","+100,00","",""',
    '"NL11RABO0123456789","EUR","2","2026-02-03","+50,00","+150,00","",""',
  ));

  assert.equal(output, 'datum,saldo\n2025-11-30,100.00\n2025-12-31,100.00\n2026-01-31,100.00\n2026-02-28,150.00\n');
});

test('transacties op dezelfde dag worden op volgnummer gesorteerd, ongeacht de volgorde in het bestand', () => {
  const output = monthEndBalances(rabobank(
    '"NL11RABO0123456789","EUR","10","2026-03-31","-20,00","+80,00","",""',
    '"NL11RABO0123456789","EUR","9","2026-03-31","+100,00","+100,00","",""',
  ));

  assert.equal(output, 'datum,saldo\n2026-03-31,80.00\n');
});

test('bij meerdere spaarrekeningen is het saldo het totaal, ook voor de eerste transactie van een rekening', () => {
  const output = monthEndBalances(rabobank(
    '"NL11RABO0123456789","EUR","1","2026-01-10","+10,00","+1.010,00","",""',
    '"NL33RABO5555555555","EUR","1","2026-02-10","+5,00","+505,00","",""',
  ));

  assert.equal(output, 'datum,saldo\n2026-01-31,1510.00\n2026-02-28,1515.00\n');
});

test('Rabobank-bedragen worden exact naar centen omgezet', () => {
  assert.equal(parseCents('+10.250,00'), 1025000);
  assert.equal(parseCents('-0,05'), -5);
  assert.equal(parseCents('12,5'), 1250);
  assert.throws(() => parseCents('12.50'), /Onbekend bedrag/);
});

test('een export in Latin-1 wordt ook gelezen', () => {
  const bytes = Uint8Array.from('"Naam initiërende partij"', (char) => char.charCodeAt(0));

  assert.equal(decode(bytes), '"Naam initiërende partij"');
});

test('een bestand zonder bedrag- of saldokolom wordt geweigerd', () => {
  assert.throws(() => monthEndBalances('"Datum","Omschrijving"\n"2026-01-01","x"'), /"Bedrag", "Saldo na trn"/);
});
