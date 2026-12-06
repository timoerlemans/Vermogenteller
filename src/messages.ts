// The Dutch text of every problem the ledger logic reports, for the app and the MCP server.
import { ProblemError } from './domain/result.ts';
import type { LedgerViolation, Problem, RowLabel } from './types/problems.ts';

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
    case 'invalidLedger': return 'De administratie in dit bestand is ongeldig: ' + violationText(problem.violation) + '.';
  }
}

const quoted = (name: string) => '„' + name + '”';
const assetLabel = (label: RowLabel) => 'name' in label ? quoted(label.name) : 'post ' + label.number;
const goalLabel = (label: RowLabel) => 'spaardoel ' + ('name' in label ? quoted(label.name) : label.number);

/** Why a stored or imported ledger is invalid, as a clause in lower case without a full stop. */
export function violationText(violation: LedgerViolation): string {
  switch (violation.rule) {
    case 'lists': return 'de lijsten met posten, standen, inleg of de voorkeuren ontbreken';
    case 'assetRecord': return `post ${violation.number} is geen post`;
    case 'assetId': return `${assetLabel(violation.asset)} heeft geen geldige sleutel`;
    case 'assetDuplicateId': return `${assetLabel(violation.asset)} heeft dezelfde sleutel als een eerdere post`;
    case 'assetName': return `post ${violation.number} heeft geen naam, of een naam van meer dan 200 tekens`;
    case 'assetKind': return `${assetLabel(violation.asset)} heeft een onbekende soort`;
    case 'assetAvailability': return `${assetLabel(violation.asset)} heeft een ongeldige beschikbaarheid`;
    case 'assetClosedOn': return `${assetLabel(violation.asset)} heeft een ongeldige sluitdatum`;
    case 'assetColor': return `${assetLabel(violation.asset)} heeft een ongeldige kleur`;
    case 'assetLoan': return `${assetLabel(violation.asset)} heeft ongeldige rente of een ongeldig maandbedrag`;
    case 'measurementInvalid': return `stand ${violation.number} heeft geen geldige post, datum of bedrag`;
    case 'measurementAsset': return `stand ${violation.number} hoort bij een onbekende post`;
    case 'measurementDuplicate': return `${quoted(violation.asset)} heeft twee standen op ${violation.date}`;
    case 'measurementNegativeDebt': return `${quoted(violation.asset)} heeft een negatieve schuld op ${violation.date}`;
    case 'measurementAfterClose':
      return `${quoted(violation.asset)} heeft een stand op ${violation.date}, na de sluitdatum ${violation.closedOn}`;
    case 'assetNoMeasurement': return `${quoted(violation.asset)} heeft geen enkele stand`;
    case 'closedWithoutZero': return `${quoted(violation.asset)} is gesloten op ${violation.closedOn}, maar heeft daar geen stand van € 0`;
    case 'contributionInvalid': return `inlegperiode ${violation.number} heeft geen geldige post, datums of bedrag`;
    case 'contributionAsset': return `inlegperiode ${violation.number} hoort bij een onbekende post`;
    case 'contributionOffMeasurement':
      return `de inleg van ${quoted(violation.asset)} van ${violation.from} tot ${violation.to} begint of eindigt niet op een stand`;
    case 'contributionOverlap':
      return `de inlegperiodes van ${quoted(violation.asset)} overlappen: één loopt tot ${violation.earlierTo}, een andere begint op ${violation.laterFrom}`;
    case 'notesList': return 'de notities zijn geen lijst';
    case 'noteDate': return `notitie ${violation.number} heeft geen geldige datum`;
    case 'noteText': return `de notitie bij ${violation.date} is leeg of langer dan 1000 tekens`;
    case 'noteDuplicate': return `er zijn twee notities bij ${violation.date}`;
    case 'preferences': return 'het ritme, de grafieksoort, het rendement op schulden of de mijlpaalstap in de voorkeuren is ongeldig';
    case 'goalsList': return 'de spaardoelen zijn geen lijst';
    case 'goalRecord': return `spaardoel ${violation.number} is geen spaardoel`;
    case 'goalId': return `${goalLabel(violation.goal)} heeft geen sleutel, of dezelfde als een eerder doel`;
    case 'goalName': return `spaardoel ${violation.number} heeft geen naam, of een naam van meer dan 200 tekens`;
    case 'goalAmount': return `${goalLabel(violation.goal)} heeft een ongeldig doelbedrag`;
    case 'goalAssets': return `${goalLabel(violation.goal)} telt geen posten, dezelfde post twee keer of een onbekende post`;
    case 'goalZeroAssets': return `${goalLabel(violation.goal)} heeft doelbedrag € 0 maar telt ook bezittingen`;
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
