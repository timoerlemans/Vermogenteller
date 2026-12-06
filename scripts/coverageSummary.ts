// The summary of an LCOV report: lines, branches and functions in total and per file, and the source files in scope
// that the report lacks because no test loaded them. Writes summary.md next to the report and, in GitHub Actions,
// adds it to the summary of the job. Used by scripts/coverage.ts and scripts/e2eCoverage.ts.
import { appendFileSync, globSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

type Count = { found: number; hit: number };
type FileCoverage = { file: string; lines: Count; branches: Count; functions: Count };

/** The coverage of every file in an LCOV report. */
export function parseLcov(text: string): FileCoverage[] {
  const files: FileCoverage[] = [];
  let current: FileCoverage | undefined;
  for (const line of text.split(/\r?\n/)) {
    const [key, value = ''] = line.split(/:(.*)/s);
    if (key === 'SF') {
      // As in the repository: relative and with forward slashes, also for absolute or Windows paths.
      current = { file: relative(process.cwd(), value).replaceAll('\\', '/'), lines: { found: 0, hit: 0 }, branches: { found: 0, hit: 0 }, functions: { found: 0, hit: 0 } };
      files.push(current);
    } else if (current) {
      const number = Number(value);
      if (key === 'LF') { current.lines.found = number; }
      else if (key === 'LH') { current.lines.hit = number; }
      else if (key === 'BRF') { current.branches.found = number; }
      else if (key === 'BRH') { current.branches.hit = number; }
      else if (key === 'FNF') { current.functions.found = number; }
      else if (key === 'FNH') { current.functions.hit = number; }
    }
  }
  return files;
}

const percent = ({ found, hit }: Count) => found ? (hit / found * 100).toFixed(2).replace('.', ',') + '%' : '–';
const total = (files: FileCoverage[], kind: 'lines' | 'branches' | 'functions') =>
  files.reduce((sum, file) => ({ found: sum.found + file[kind].found, hit: sum.hit + file[kind].hit }), { found: 0, hit: 0 });

/** The summary in Markdown; missing lists the files in scope that no test loaded. */
export function summary(title: string, files: FileCoverage[], missing: string[]) {
  const row = (name: string, part: FileCoverage[]) =>
    `| ${name} | ${percent(total(part, 'lines'))} | ${percent(total(part, 'branches'))} | ${percent(total(part, 'functions'))} |`;
  const header = '| | Regels | Takken | Functies |\n| :-- | --: | --: | --: |';
  return [
    `## ${title}`, '', header, row(`**Totaal** (${files.length} bestanden)`, files), '',
    missing.length
      ? `**Niet geladen door een test** (${missing.length}, niet in de cijfers): ${missing.map(file => '`' + file + '`').join(', ')}`
      : 'Alle bronbestanden in de scope zijn door een test geladen.',
    '', '<details><summary>Per bestand</summary>', '', header,
    ...[...files].sort((a, b) => a.file.localeCompare(b.file)).map(file => row('`' + file.file + '`', [file])),
    '', '</details>', '',
  ].join('\n');
}

/** Writes and prints the summary of the report at lcov, with the files of the patterns that it lacks. */
export function writeSummary(lcov: string, title: string, patterns: string[], exclude: string[]) {
  const files = parseLcov(readFileSync(lcov, 'utf8'));
  if (!files.length) {
    throw new Error(`${lcov} bevat geen enkel bestand.`);
  }
  const measured = new Set(files.map(file => file.file));
  const missing = globSync(patterns, { exclude }).map(file => file.replaceAll('\\', '/')).filter(file => !measured.has(file)).sort();
  const text = summary(title, files, missing);
  writeFileSync(join(dirname(lcov), 'summary.md'), text);
  console.log(text.slice(0, text.indexOf('<details>')).trim());
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + '\n');
  }
}
