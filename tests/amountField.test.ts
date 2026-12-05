import assert from 'node:assert/strict';
import { test } from 'node:test';
import { errorAttributes, shownAmountError } from '../src/amountField.ts';

test('een bedragveld toont zijn fout pas na het typen en koppelt de melding aan het veld', () => {
  const message = 'Vul een bedrag in, bijvoorbeeld 1.250,50.';
  assert.equal(shownAmountError('1.250,', '1.250,'), undefined);
  assert.equal(shownAmountError('1.250,', undefined), message);
  // A value that changed from elsewhere is not what the user typed, so its error shows right away.
  assert.equal(shownAmountError('veel', '1.250,'), message);
  assert.equal(shownAmountError('', undefined), undefined);
  assert.equal(shownAmountError('-5', undefined, 'Vul een streefbedrag van € 0 of hoger in.'), 'Vul een streefbedrag van € 0 of hoger in.');
  assert.deepEqual(errorAttributes(message, 'fout'), { 'aria-invalid': true, 'aria-describedby': 'fout' });
  assert.deepEqual(errorAttributes(undefined, 'fout'), {});
});
