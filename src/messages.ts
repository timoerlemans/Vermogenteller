// The Dutch text of every problem the ledger logic reports, for the app and the MCP server.
import { ProblemError } from './domain/result.ts';
import type { Problem } from './types/problems.ts';

const goalFields = { name: 'de naam', amount: 'het streefbedrag', assetIds: 'de meetellende posten' } as const;

/** The text that explains a problem to the user. */
export function problemText(problem: Problem): string {
  switch (problem.code) {
    case 'amountFormat': return 'Vul een bedrag in, bijvoorbeeld 1.250,50.';
    case 'amountRange': return 'Dit bedrag valt buiten het ondersteunde bereik.';
    case 'invalidDate': return 'Kies een geldige peildatum.';
    case 'dateAfterToday': return 'Kies een geldige peildatum tot en met vandaag.';
    case 'noteTooLong': return 'Een notitie mag hoogstens 1000 tekens lang zijn.';
    case 'assetMissing': return 'Deze post bestaat niet meer.';
    case 'assetExists': return 'Deze post bestaat al.';
    case 'nameMissing': return 'Geef de post een naam.';
    case 'invalidColor': return 'Kies een geldige kleur.';
    case 'loanNotDebt': return 'Rente en maandbedrag horen alleen bij een hypotheek of schuld.';
    case 'invalidLoan':
      return 'Controleer de rente en het maandbedrag: elke periode heeft een eigen ingangsdatum, een rente tot 30% en een maandbedrag van € 0 of meer.';
    case 'debtFreeGoal': return 'Pas eerst het schuldenvrije spaardoel aan waarin deze post meetelt.';
    case 'negativeBalances': return 'Corrigeer eerst de negatieve standen voordat je deze post als hypotheek of schuld kunt indelen.';
    case 'duplicateAsset': return 'Elke post mag één keer voorkomen.';
    case 'assetClosed': return 'Deze post is op de gekozen datum gesloten.';
    case 'negativeDebt': return 'Vul voor een schuld het openstaande bedrag als positief getal in.';
    case 'invalidContribution': return 'Vul een geldige netto-inleg in.';
    case 'remainderRange': return 'De resterende inleg valt buiten het ondersteunde bereik.';
    case 'invalidClosure': return 'Kies een sluitingsdatum op of na de laatste meting en een andere tegenrekening.';
    case 'recipientInactive': return 'Kies een tegenrekening die op de sluitingsdatum actief is.';
    case 'measurementMissing': return 'Deze stand bestaat niet meer.';
    case 'closingDateFixed': return 'De datum van een sluitingsstand kan niet worden gewijzigd.';
    case 'dateTaken': return 'Deze post heeft al een stand op de gekozen datum.';
    case 'contributionPeriods': return 'De gekozen peildatum past niet bij de periodes met vastgelegde netto-inleg.';
    case 'goalNameMissing': return 'Geef het spaardoel een naam.';
    case 'goalNegative': return 'Vul een streefbedrag van € 0 of hoger in.';
    case 'goalZero': return 'Een streefbedrag van € 0 kan alleen bij schulden of hypotheken.';
    case 'goalAssetsMissing': return 'Kies minstens één post.';
    case 'goalField':
      return 'Controleer ' + goalFields[problem.field] + ' van spaardoel ' + problem.goal + '. ' + problemText(problem.problem);
    case 'goalConflict':
      return 'Er is niets opgeslagen. ' + (problem.conflicts.length > 1 ? 'Deze spaardoelen botsen' : 'Dit spaardoel botst')
        + ' met een wijziging in een ander venster of op een ander apparaat.';
  }
}

/** The text of the problem of a field, or undefined when it has none. */
export function fieldText(problem: Problem | undefined) {
  return problem && problemText(problem);
}

/** The text of an error for the user: the problem of a ProblemError, or the message of another error. */
export function errorMessage(error: unknown) {
  if (error instanceof ProblemError) { return problemText(error.problem); }
  return error instanceof Error ? error.message : 'Er is iets misgegaan.';
}
