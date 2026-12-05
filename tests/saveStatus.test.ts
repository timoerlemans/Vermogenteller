import test from 'node:test';
import assert from 'node:assert/strict';
import { saveStatus, saveStatusTone } from '../src/saveStatus.ts';

const base = { loading: false, loadError: false, own: true, saving: false, saveFailed: false };

test('de opslagstatus toont alleen "opgeslagen" als dat ook klopt', () => {
  assert.equal(saveStatus(base), 'saved');
  assert.equal(saveStatus({ ...base, loading: true }), 'loading');
  assert.equal(saveStatus({ ...base, loadError: true }), 'offline');
  assert.equal(saveStatus({ ...base, own: false }), 'example');
  assert.equal(saveStatus({ ...base, saving: true }), 'saving');
  assert.equal(saveStatus({ ...base, saveFailed: true }), 'failed');
  assert.equal(saveStatus({ ...base, loadError: true, own: false }), 'offline');
  assert.equal(saveStatusTone.failed, 'problem');
  assert.equal(saveStatusTone.offline, 'problem');
  assert.equal(saveStatusTone.example, 'neutral');
  assert.equal(saveStatusTone.saved, 'ok');
});
