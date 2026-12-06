import { parseCents } from '../domain/money.ts';
import { allowsZeroGoal } from './model.ts';
import type { Asset, Goal, GoalConflict, GoalDraft, GoalErrors } from '../types/ledger.ts';

const goalFields = { name: 'de naam', amount: 'het streefbedrag', assetIds: 'de meetellende posten' } as const;

/** The error of each field of a savings goal; whether a target of € 0 is allowed depends on the chosen assets. */
export function goalErrors(assets: readonly Asset[], goal: GoalDraft): GoalErrors {
  let amount: string | undefined;
  try {
    const cents = parseCents(goal.amount);
    amount = cents < 0 ? 'Vul een streefbedrag van € 0 of hoger in.'
      : cents === 0 && goal.assetIds.length && !allowsZeroGoal(assets, goal.assetIds) ? 'Een streefbedrag van € 0 kan alleen bij schulden of hypotheken.'
        : undefined;
  } catch (error) {
    amount = error instanceof Error ? error.message : 'Ongeldige invoer.';
  }
  return {
    name: goal.name.trim() ? undefined : 'Geef het spaardoel een naam.',
    amount,
    assetIds: goal.assetIds.length ? undefined : 'Kies minstens één post.',
  };
}

/** The goals from the settings form; throws the first error in screen order, naming the field and the goal. */
export function readGoals(assets: readonly Asset[], goals: readonly GoalDraft[]): Goal[] {
  goals.forEach((goal, index) => {
    const errors = goalErrors(assets, goal);
    for (const field of ['name', 'amount', 'assetIds'] as const) {
      const error = errors[field];
      if (error) {
        const name = goal.name.trim() ? 'spaardoel ' + goal.name.trim() : 'spaardoel ' + (index + 1);
        throw new Error('Controleer ' + goalFields[field] + ' van ' + name + '. ' + error);
      }
    }
  });
  return goals.map(({ id, name, amount, assetIds }) => ({ id, name: name.trim(), cents: parseCents(amount), assetIds }));
}

/** The id of the goal a conflict is about. */
export function conflictId({ mine, theirs }: GoalConflict) {
  return (mine ?? theirs)!.id;
}

/** Goals that cannot be merged without overwriting a change made elsewhere. */
export class GoalConflictError extends Error {
  readonly conflicts: GoalConflict[];
  constructor(conflicts: GoalConflict[]) {
    const many = conflicts.length > 1;
    super('Er is niets opgeslagen. ' + (many ? 'Deze spaardoelen botsen' : 'Dit spaardoel botst')
      + ' met een wijziging in een ander venster of op een ander apparaat.');
    this.conflicts = conflicts;
  }
}

function sameGoal(a: Goal | undefined, b: Goal | undefined) {
  if (!a || !b) {
    return a === b;
  }
  return a.name === b.name && a.cents === b.cents && a.assetIds.length === b.assetIds.length
    && a.assetIds.every(id => b.assetIds.includes(id));
}

/**
 * Merges the goals edited here (mine) and the newest saved goals (theirs), both based on the goals the form started from.
 * A goal changed on one side only takes that change; a goal changed differently on both sides, or one that would count
 * a post that no longer exists, throws a GoalConflictError. Mine keep their order; new goals from elsewhere follow.
 */
export function mergeGoals(base: readonly Goal[], mine: readonly Goal[], theirs: readonly Goal[], assets: readonly Asset[]): Goal[] {
  const byId = (goals: readonly Goal[]) => new Map(goals.map(goal => [goal.id, goal]));
  const was = byId(base);
  const own = byId(mine);
  const other = byId(theirs);
  const known = new Set(assets.map(asset => asset.id));
  const merged: Goal[] = [];
  const conflicts: GoalConflict[] = [];
  for (const id of new Set([...own.keys(), ...other.keys()])) {
    const before = was.get(id);
    const here = own.get(id);
    const there = other.get(id);
    if (sameGoal(here, before) || sameGoal(here, there)) {
      if (there) {
        merged.push(there);
      }
    } else if (!sameGoal(there, before)) {
      conflicts.push({ reason: 'changed', mine: here, theirs: there });
    } else if (here && !here.assetIds.every(assetId => known.has(assetId))) {
      conflicts.push({ reason: 'removedPost', mine: here, theirs: there });
    } else if (here) {
      merged.push(here);
    }
  }
  if (conflicts.length) {
    throw new GoalConflictError(conflicts);
  }
  return merged;
}
