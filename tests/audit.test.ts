import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assess, parseExceptions, RegistryUnreachable, type AuditReport } from '../scripts/audit.ts';

/** A report in the format of npm audit --json, with one advisory per package. */
function report(advisories: { id: string; name: string; severity: string }[]): AuditReport {
  return {
    vulnerabilities: Object.fromEntries(advisories.map(({ id, name, severity }) => [name, {
      name, severity, via: [{ source: 1, name, title: 'Fictief advies voor ' + name, url: 'https://github.com/advisories/' + id, severity, range: '<2.0.0' }],
    }])),
  };
}

const prod = { id: 'GHSA-aaaa-aaaa-aaaa', name: 'runtime-lib', severity: 'moderate' };
const devHigh = { id: 'GHSA-bbbb-bbbb-bbbb', name: 'build-tool', severity: 'high' };
const devLow = { id: 'GHSA-cccc-cccc-cccc', name: 'lint-plugin', severity: 'low' };

test('een advies in een productieafhankelijkheid laat de controle vanaf moderate falen, in een ontwikkelafhankelijkheid vanaf high', () => {
  const result = assess(report([prod, devHigh, devLow]), report([prod]), [], '2026-12-06');
  assert.deepEqual(result.advisories.map(({ id, scope, blocking }) => [id, scope, blocking]), [
    ['GHSA-aaaa-aaaa-aaaa', 'productie', true],
    ['GHSA-bbbb-bbbb-bbbb', 'ontwikkeling', true],
    ['GHSA-cccc-cccc-cccc', 'ontwikkeling', false],
  ]);
  assert.equal(result.failed, true);
  assert.equal(assess(report([devLow]), report([]), [], '2026-12-06').failed, false);
  assert.equal(assess(report([{ ...prod, severity: 'low' }]), report([{ ...prod, severity: 'low' }]), [], '2026-12-06').failed, false);
  assert.equal(assess(report([]), report([]), [], '2026-12-06').failed, false);
});

test('een uitzondering geldt tot en met haar einddatum en daarna niet meer', () => {
  const exceptions = [{ advisory: 'GHSA-aaaa-aaaa-aaaa', reason: 'Alleen bereikbaar via een uitgeschakelde optie', until: '2026-12-31' }];
  const current = assess(report([prod]), report([prod]), exceptions, '2026-12-31');
  assert.deepEqual([current.failed, current.advisories[0].exception?.reason], [false, exceptions[0].reason]);
  const expired = assess(report([prod]), report([prod]), exceptions, '2027-01-01');
  assert.deepEqual([expired.failed, expired.expired.map(exception => exception.advisory)], [true, ['GHSA-aaaa-aaaa-aaaa']]);
  assert.deepEqual(assess(report([]), report([]), exceptions, '2026-12-06').unused.map(exception => exception.advisory), ['GHSA-aaaa-aaaa-aaaa']);
});

test('een onbereikbaar adviesregister is een andere uitkomst dan een gevonden advies', () => {
  const unreachable = { message: 'request to https://registry.npmjs.org/-/npm/v1/security/advisories/bulk failed, reason: getaddrinfo ENOTFOUND', error: { summary: '', detail: '' } };
  assert.throws(() => assess(unreachable, report([]), [], '2026-12-06'), /adviesregister.*ENOTFOUND/s);
  assert.throws(() => assess(report([]), unreachable, [], '2026-12-06'), RegistryUnreachable);
  // A local npm failure has an error code and is not reported as an outage of the register.
  const noLockfile = { message: 'This command requires an existing lockfile.', error: { code: 'ENOLOCK', summary: 'This command requires an existing lockfile.', detail: '' } };
  assert.throws(() => assess(noLockfile, report([]), [], '2026-12-06'),
    (error: Error) => !(error instanceof RegistryUnreachable) && /ENOLOCK/.test(error.message));
});

test('een advies in productie én ontwikkeling telt als productie, en een onbekende ernst of ontbrekende URL blokkeert niet stil', () => {
  const shared = report([{ ...prod, severity: 'moderate' }]);
  shared.vulnerabilities!['build-tool'] = { name: 'build-tool', severity: 'moderate', via: ['runtime-lib'] };
  assert.deepEqual(assess(shared, report([prod]), [], '2026-12-06').advisories.map(advisory => [advisory.scope, advisory.blocking]), [['productie', true]]);
  const odd = { vulnerabilities: { 'odd-lib': { name: 'odd-lib', severity: 'severe', via: [{ name: 'odd-lib', title: 'Zonder URL', source: 42, severity: 'severe' }] } } };
  const result = assess(odd, report([]), [], '2026-12-06');
  assert.deepEqual(result.advisories.map(advisory => [advisory.id, advisory.blocking]), [['odd-lib#42', true]]);
});

test('ongeldige uitzonderingen worden geweigerd', () => {
  assert.deepEqual(parseExceptions('[{ "advisory": "GHSA-aaaa-aaaa-aaaa", "reason": "Fictief", "until": "2026-12-31" }]').length, 1);
  assert.throws(() => parseExceptions('[{ "advisory": "GHSA-aaaa-aaaa-aaaa", "reason": "Fictief", "until": "2026-6-1" }]'), /Ongeldige uitzondering/);
  assert.throws(() => parseExceptions('[{ "advisory": "GHSA-aaaa-aaaa-aaaa", "until": "2026-12-31" }]'), /Ongeldige uitzondering/);
  assert.throws(() => parseExceptions('{}'), /lijst/);
  assert.throws(() => parseExceptions('[,'), /geen geldige JSON/);
});

test('een advies dat via een ander pakket binnenkomt, telt één keer, ook als meerdere pakketten het tonen', () => {
  const all = report([devHigh]);
  all.vulnerabilities!['parent-tool'] = { name: 'parent-tool', severity: 'high', via: ['build-tool'] };
  assert.deepEqual(assess(all, report([]), [], '2026-12-06').advisories.map(advisory => [advisory.id, advisory.packages]),
    [['GHSA-bbbb-bbbb-bbbb', ['build-tool']]]);
});
