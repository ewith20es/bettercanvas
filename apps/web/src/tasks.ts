import {
  emptySubmission,
  type Assignment,
  type Snapshot,
} from "../../../packages/domain/src";

import type { SharedPreferences } from "../../../packages/domain/src/preferences";
export type Task = SharedPreferences["tasks"][number];

// Resolve local wall time using the workspace zone, even across DST changes.
function instant(date: string, time: string, zone: string) {
  const local = date + "T" + time;
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    timeZoneName: "longOffset",
  });
  let guess = new Date(local + "Z");
  if (!Number.isFinite(+guess)) return null;
  for (let i = 0; i < 3; i++) {
    const offset = formatter
      .formatToParts(guess)
      .find((part) => part.type === "timeZoneName")!
      .value.slice(3);
    const next = new Date(local + (offset || "Z"));
    if (+next === +guess) return next.toISOString();
    guess = next;
  }
  return null;
}

export function timeError(
  date: string,
  time: string,
  end: string,
  zone: string,
) {
  if (end && !time) return "Choose a start time for this interval.";
  if (end && end <= time)
    return "End time must be later than start time on the same day.";
  if (date && [time, end].some((t) => t && !instant(date, t, zone)))
    return "That time is skipped by daylight saving time. Choose another time.";
  return "";
}

function clock(time: string) {
  const [hour, minutes] = time.split(":");
  return `${Number(hour) % 12 || 12}:${minutes} ${Number(hour) < 12 ? "AM" : "PM"}`;
}

// Only assignment views receive this copy. Keep the Canvas snapshot untouched.
export function withTasks(
  data: Snapshot,
  tasks: Task[],
  zone: string,
): Snapshot {
  if (!tasks.length) return data;
  const items = tasks.map((task): Assignment => ({
    personal: true,
    id: task.id,
    name: task.name,
    courseId: task.courseId,
    timeLabel: task.time
      ? clock(task.time) + (task.endTime ? " – " + clock(task.endTime) : "")
      : undefined,
    dueAt: task.date
      ? instant(task.date, task.endTime || task.time || "23:59:59.999", zone)
      : null,
    points: null,
    omitFromGrade: true,
    url: "",
    types: [],
    locked: false,
    unlockAt: null,
    lockAt: null,
    submission: {
      ...emptySubmission,
      state: task.done ? "submitted" : "unsubmitted",
    },
  }));
  return { ...data, assignments: [...data.assignments, ...items] };
}
