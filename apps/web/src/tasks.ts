import {
  emptySubmission,
  type Assignment,
  type Snapshot,
} from "../../../packages/domain/src";

export type Task = {
  id: string;
  name: string;
  courseId: string;
  date: string;
  done: boolean;
};

// Use the offset on the selected evening, including on daylight saving change days.
function endOfDay(date: string, zone: string) {
  const evening = date + "T23:59:59.999";
  const offset = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    timeZoneName: "longOffset",
  })
    .formatToParts(new Date(evening + "Z"))
    .find((part) => part.type === "timeZoneName")!.value;
  return new Date(evening + (offset.slice(3) || "Z")).toISOString();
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
    dueAt: task.date ? endOfDay(task.date, zone) : null,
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
