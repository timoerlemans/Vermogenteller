// Checks the locked dependencies against the npm advisory database, for CI and locally with `npm run audit`.
// Reads only package-lock.json (no install, no scripts) and never changes packages.
// Exit codes: 0 nothing that blocks, 1 an advisory above the threshold, 2 the advisory database could not be reached,
// 3 the check itself failed (no or broken lockfile, invalid audit-exceptions.json).
import { execFile } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** The parts of `npm audit --json` (report version 2) that the check uses; a failed audit has message and error instead. */
export type AuditReport = {
  vulnerabilities?: Record<string, { name: string; severity: string; via: (string | { name: string; title: string; url?: string; source?: number; severity: string })[] }>;
  message?: string;
  error?: { code?: string; summary?: string; detail?: string };
};

/** npm reached no advisory database: a network failure, not a finding and not a fault of this repository. */
export class RegistryUnreachable extends Error {}
/** A temporary exception for one advisory, by its GHSA id, with the reason and the last day it applies. */
export type Exception = { advisory: string; reason: string; until: string };
export type Advisory = {
  id: string; title: string; url: string; severity: string; packages: string[];
  scope: 'productie' | 'ontwikkeling'; blocking: boolean; exception?: Exception;
};

const severities = ['info', 'low', 'moderate', 'high', 'critical'];
/** The lowest severity that fails the check: production code reaches users, dev tooling only this repository and CI. */
export const thresholds = { productie: 'moderate', ontwikkeling: 'high' } as const;

function advisories(report: AuditReport, which: string) {
  if (!report.vulnerabilities) {
    // npm gives a failed request to the advisory endpoint as a message without an error code; a local problem, such as
    // a missing lockfile (ENOLOCK), has a code.
    if (report.message && !report.error?.code) {
      throw new RegistryUnreachable(`Het adviesregister kon niet worden geraadpleegd (${which}): ` + report.message);
    }
    throw new Error(`npm audit kon ${which} niet controleren: ` + [report.error?.code, report.error?.summary || report.message].filter(Boolean).join(' '));
  }
  const found = new Map<string, Omit<Advisory, 'scope' | 'blocking'>>();
  for (const vulnerability of Object.values(report.vulnerabilities)) {
    for (const via of vulnerability.via) {
      // A string names another vulnerable package; its own entry carries the advisory.
      if (typeof via === 'string') {
        continue;
      }
      const id = via.url?.split('/').pop() || `${via.name}#${via.source ?? via.title}`;
      const known = found.get(id) ?? { id, title: via.title, url: via.url ?? '', severity: via.severity, packages: [] };
      if (!known.packages.includes(via.name)) {
        known.packages.push(via.name);
      }
      found.set(id, known);
    }
  }
  return found;
}

/**
 * Judges the advisories of a full audit and of one without dev dependencies: an advisory in the second touches
 * production code. Exceptions apply up to and including their until date.
 */
export function assess(all: AuditReport, production: AuditReport, exceptions: Exception[], today: string) {
  const everything = advisories(all, 'alle afhankelijkheden');
  const runtime = advisories(production, 'productieafhankelijkheden');
  const active = exceptions.filter(exception => exception.until >= today);
  const result = [...everything.values()].map((advisory): Advisory => {
    const scope = runtime.has(advisory.id) ? 'productie' : 'ontwikkeling';
    const exception = active.find(candidate => candidate.advisory === advisory.id);
    // A severity this script does not know blocks, rather than slipping through.
    const rank = severities.indexOf(advisory.severity);
    const aboveThreshold = rank < 0 || rank >= severities.indexOf(thresholds[scope]);
    return { ...advisory, scope, blocking: aboveThreshold && !exception, exception };
  }).sort((a, b) => (a.scope === b.scope ? severities.indexOf(b.severity) - severities.indexOf(a.severity) : a.scope === 'productie' ? -1 : 1));
  return {
    advisories: result,
    failed: result.some(advisory => advisory.blocking),
    expired: exceptions.filter(exception => exception.until < today && everything.has(exception.advisory)),
    unused: active.filter(exception => !everything.has(exception.advisory)),
  };
}

/** Reads the exceptions, and refuses an entry without a GHSA id, a reason, or an until date as YYYY-MM-DD (UTC). */
export function parseExceptions(text: string): Exception[] {
  let list: unknown;
  try {
    list = JSON.parse(text);
  } catch {
    throw new Error('audit-exceptions.json is geen geldige JSON.');
  }
  if (!Array.isArray(list)) {
    throw new Error('audit-exceptions.json moet een lijst zijn.');
  }
  for (const entry of list as Partial<Exception>[]) {
    if (typeof entry?.advisory !== 'string' || !entry.advisory || typeof entry.reason !== 'string' || !entry.reason.trim()
      || typeof entry.until !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(entry.until)) {
      throw new Error('Ongeldige uitzondering in audit-exceptions.json: ' + JSON.stringify(entry)
        + '. Gebruik { "advisory": "GHSA-…", "reason": "…", "until": "YYYY-MM-DD" }.');
    }
  }
  return list as Exception[];
}

function npmAudit(args: string[]) {
  return new Promise<AuditReport>((resolve, reject) => execFile('npm', ['audit', '--json', '--package-lock-only', ...args],
    { maxBuffer: 50_000_000, shell: process.platform === 'win32' }, (error, stdout) => {
      // npm audit exits with 1 when it finds advisories, so only the report tells success from failure.
      try {
        resolve(JSON.parse(stdout) as AuditReport);
      } catch {
        reject(new Error('Het adviesregister kon niet worden geraadpleegd: npm audit gaf geen JSON. ' + (error?.message ?? '')));
      }
    }));
}

/** Writes a GitHub Actions annotation in CI and a plain line elsewhere. */
function annotate(level: 'error' | 'warning' | 'notice', title: string, message: string) {
  // Workflow commands end at a newline and read % as an escape; a title also ends at a comma or colon.
  const escape = (text: string) => text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  console.log(process.env.GITHUB_ACTIONS
    ? `::${level} title=${escape(title).replace(/:/g, '%3A').replace(/,/g, '%2C')}::${escape(message)}`
    : `${level.toUpperCase()} ${title}: ${message}`);
}
/** Text from the advisory database in one cell of a Markdown table. */
const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\s+/g, ' ');

async function main() {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const summary = (text: string) => {
    if (process.env.GITHUB_STEP_SUMMARY) {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + '\n');
    }
  };
  let outcome;
  try {
    const exceptions = parseExceptions(readFileSync(root + 'audit-exceptions.json', 'utf8'));
    outcome = assess(await npmAudit([]), await npmAudit(['--omit=dev']), exceptions, new Date().toISOString().slice(0, 10));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (error instanceof RegistryUnreachable) {
      annotate('error', 'Adviesregister onbereikbaar', message);
      summary('## npm-securityadviezen\n\n⚠️ Niet gecontroleerd: het adviesregister was niet bereikbaar. Dit is geen gevonden advies; draai de controle later opnieuw.\n\n' + message);
      process.exitCode = 2;
    } else {
      annotate('error', 'Controle mislukt', message);
      summary('## npm-securityadviezen\n\n❌ De controle zelf is mislukt; dit is geen gevonden advies en ook geen storing van het register.\n\n' + message);
      process.exitCode = 3;
    }
    return;
  }
  const lines = ['## npm-securityadviezen', '',
    `Drempel: productie vanaf **${thresholds.productie}**, ontwikkeling vanaf **${thresholds.ontwikkeling}**.`, ''];
  if (outcome.advisories.length) {
    lines.push('| Advies | Ernst | Afhankelijkheid | Pakketten | Status |', '|---|---|---|---|---|');
  } else {
    lines.push('Geen bekende adviezen.');
  }
  for (const advisory of outcome.advisories) {
    const status = advisory.exception ? `uitzondering tot ${advisory.exception.until}: ${advisory.exception.reason}` : advisory.blocking ? 'blokkeert' : 'onder de drempel';
    lines.push(`| [${advisory.id}](${advisory.url}) ${cell(advisory.title)} | ${advisory.severity} | ${advisory.scope} | ${cell(advisory.packages.join(', '))} | ${cell(status)} |`);
    annotate(advisory.blocking ? 'error' : advisory.exception ? 'notice' : 'warning', `${advisory.severity} in ${advisory.scope}`,
      `${advisory.id} (${advisory.packages.join(', ')}): ${advisory.title} — ${status}`);
  }
  for (const exception of outcome.expired) {
    const blocks = outcome.advisories.some(advisory => advisory.id === exception.advisory && advisory.blocking);
    annotate(blocks ? 'error' : 'warning', 'Uitzondering verlopen', `${exception.advisory} gold tot ${exception.until}; los het advies op of verleng de uitzondering met een nieuwe reden.`);
  }
  for (const exception of outcome.unused) {
    annotate('notice', 'Uitzondering niet meer nodig', `${exception.advisory} komt niet meer voor; haal hem uit audit-exceptions.json.`);
  }
  summary(lines.join('\n'));
  console.log(lines.join('\n'));
  process.exitCode = outcome.failed ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main();
}
