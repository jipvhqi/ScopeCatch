/**
 * Schedule arithmetic. Dates are YYYY-MM-DD strings and work days are Monday
 * to Friday. Public holidays are not modeled.
 */
const DAY_MS = 86_400_000;
const parse = (date: string) => new Date(`${date}T00:00:00Z`);
const format = (date: Date) => date.toISOString().slice(0, 10);
const isWorkDay = (date: Date) => date.getUTCDay() !== 0 && date.getUTCDay() !== 6;

/** The date `days` work days after `date`. */
export function addWorkDays(date: string, days: number): string {
  let current = parse(date);
  for (let left = days; left > 0; ) {
    current = new Date(current.getTime() + DAY_MS);
    if (isWorkDay(current)) left--;
  }
  return format(current);
}

/** Work days after `from`, up to and including `to`. */
export function workDaysBetween(from: string, to: string): number {
  let count = 0;
  for (let d = parse(from).getTime() + DAY_MS; d <= parse(to).getTime(); d += DAY_MS) {
    if (isWorkDay(new Date(d))) count++;
  }
  return count;
}

export interface PlannedTask {
  id: string;
  name: string;
  startsOn: string;
  workDays: number;
}

export interface ScheduledTask extends PlannedTask {
  endsOn: string;
}

/**
 * Adds lost days to tasks and moves whatever depends on them. A task starts on
 * its planned date unless something it waits for finishes later, so gaps in the
 * plan absorb delays before anything else moves.
 */
export function applyDelays(
  tasks: readonly PlannedTask[],
  dependencies: readonly { taskId: string; dependsOnId: string }[],
  delays: readonly { taskId: string; addedWorkDays: number }[],
): { tasks: ScheduledTask[]; finishesOn: string | null } {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const done = new Map<string, ScheduledTask>();
  const visiting = new Set<string>();

  const schedule = (id: string): ScheduledTask => {
    const finished = done.get(id);
    if (finished) return finished;
    const task = byId.get(id);
    if (!task) throw new Error(`Unknown task ${id}`);
    if (visiting.has(id)) throw new Error(`Task ${id} depends on itself`);
    visiting.add(id);

    let startsOn = task.startsOn;
    for (const { dependsOnId } of dependencies.filter((d) => d.taskId === id)) {
      const earliest = addWorkDays(schedule(dependsOnId).endsOn, 1);
      if (earliest > startsOn) startsOn = earliest;
    }
    const added = delays.filter((d) => d.taskId === id).reduce((sum, d) => sum + d.addedWorkDays, 0);
    const workDays = task.workDays + added;
    const result = { ...task, startsOn, workDays, endsOn: addWorkDays(startsOn, workDays - 1) };
    done.set(id, result);
    return result;
  };

  const scheduled = tasks.map((task) => schedule(task.id));
  const finishesOn = scheduled.reduce<string | null>((last, t) => (last && last > t.endsOn ? last : t.endsOn), null);
  return { tasks: scheduled, finishesOn };
}
