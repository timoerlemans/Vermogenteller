import { parseCents } from '../domain/money.ts';
import { err, ok } from '../domain/result.ts';
import { allowsZeroGoal } from './model.ts';
import type { Asset, Goal, GoalConflict, GoalDraft, GoalErrors } from '../types/ledger.ts';
import type { GoalProblem } from '../types/problems.ts';
import type { Result } from '../types/result.ts';

/** The problem of each field of a savings goal; whether a target of € 0 is allowed depends on the chosen assets. */
export function goalErrors(assets: readonly Asset[], goal: GoalDraft): GoalErrors {
  const cents = parseCents(goal.amount);
  const amount = !cents.ok ? cents.error
    : cents.value < 0 ? { code: 'goalNegative' } as const
      : cents.value === 0 && goal.assetIds.length && !allowsZeroGoal(assets, goal.assetIds) ? { code: 'goalZero' } as const
        : undefined;
  return {
    name: goal.name.trim() ? undefined : { code: 'goalNameMissing' },
    amount,
    assetIds: goal.assetIds.length ? undefined : { code: 'goalAssetsMissing' },
  };
}

/** The goals from the settings form, or the first problem in screen order, naming the field and the goal. */
export function readGoals(assets: readonly Asset[], goals: readonly GoalDraft[]): Result<Goal[], GoalProblem> {
  const read: Goal[] = [];
  for (const [index, goal] of goals.entries()) {
    const errors = goalErrors(assets, goal);
    for (const field of ['name', 'amount', 'assetIds'] as const) {
      const problem = errors[field];
      if (problem) { return err({ code: 'goalField', field, goal: goal.name.trim() || index + 1, problem }); }
    }
    const cents = parseCents(goal.amount);
    if (!cents.ok) { return err({ code: 'goalField', field: 'amount', goal: goal.name.trim() || index + 1, problem: cents.error }); }
    read.push({ id: goal.id, name: goal.name.trim(), cents: cents.value, assetIds: goal.assetIds });
  }
  return ok(read);
}

/** The id of the goal a conflict is about. */
export function conflictId({ mine, theirs }: GoalConflict) {
  return (mine ?? theirs)!.id;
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
 * a post that no longer exists, is a goalConflict. Mine keep their order; new goals from elsewhere follow.
 */
export function mergeGoals(base: readonly Goal[], mine: readonly Goal[], theirs: readonly Goal[], assets: readonly Asset[]): Result<Goal[], GoalProblem> {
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
  return conflicts.length ? err({ code: 'goalConflict', conflicts }) : ok(merged);
}
