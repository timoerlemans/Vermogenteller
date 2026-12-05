import test from 'node:test';
import assert from 'node:assert/strict';
import { noSaves, saveFinished, saveStarted, saveStatus, saveStatusTone } from '../src/saveStatus.ts';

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

test('bij overlappende opslagen blijft de status op opslaan tot de laatste klaar is', () => {
  let progress = saveStarted(saveStarted(noSaves, 1), 2);
  progress = saveFinished(progress, 1, true);
  assert.equal(progress.running, 1);
  progress = saveFinished(progress, 2, true);
  assert.equal(progress.running, 0);
  assert.equal(progress.failed, false);
});

test('alleen de laatst gestarte opslag bepaalt of de status op mislukt staat', () => {
  // An earlier save that fails after a newer one succeeded does not mark the data as unsaved.
  let progress = saveStarted(saveStarted(noSaves, 1), 2);
  progress = saveFinished(saveFinished(progress, 2, true), 1, false);
  assert.equal(progress.failed, false);
  // A failed last save stays visible until a next save succeeds.
  progress = saveFinished(saveStarted(progress, 3), 3, false);
  assert.equal(progress.failed, true);
  progress = saveFinished(saveStarted(progress, 4), 4, true);
  assert.equal(progress.failed, false);
});
