import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { expect, it } from "vitest";
import { defaults } from "../apps/web/src/data";
import { timeError, withTasks } from "../apps/web/src/tasks";
import { Assignments, Calendar, Home, TaskEditor } from "../apps/web/src/views";
import { dueText, statusOf } from "../packages/domain/src";
import { demoSnapshot } from "../packages/domain/src/demo";

const now = new Date("2026-03-08T17:00:00Z");
const canvas = { ...demoSnapshot(now), assignments: [] };
const task = {
  id: "task-1",
  name: "Read chapter",
  courseId: "",
  date: "",
  done: false,
};
function workspace(item: import("../apps/web/src/tasks").Task = task) {
  const prefs = { ...defaults, tasks: [item] };
  const data = withTasks(canvas, prefs.tasks, prefs.zone);
  return { data, prefs, now, open() {}, updatePrefs() {} };
}

it("uses the selected time or interval end as the deadline", () => {
  const single = { ...task, date: "2026-03-08", time: "12:30" };
  const first = workspace(single).data.assignments[0];
  expect(first.dueAt).toBe("2026-03-08T16:30:00.000Z");
  expect(statusOf(first, now).overdue).toBe(true);
  const range = { ...single, endTime: "14:00" };
  const props = workspace(range);
  const a = props.data.assignments[0];
  expect(a.dueAt).toBe("2026-03-08T18:00:00.000Z");
  expect(statusOf(a, now).overdue).toBe(false);
  expect(dueText(a, defaults.zone, now)).toBe("Today, 12:30 PM – 2:00 PM");
  const html = renderToStaticMarkup(
    h(TaskEditor, { ...props, task: range, close() {} }),
  );
  expect(html).toContain('aria-checked="true"');
  expect(html.match(/type="time"/g)).toHaveLength(2);
  const undated = workspace({ ...range, date: "" }).data.assignments[0];
  expect(undated.dueAt).toBeNull();
  expect(dueText(undated, defaults.zone)).toContain("12:30 PM – 2:00 PM");
});

it("rejects reversed, zero-length and skipped times", () => {
  const date = "2026-03-08";
  expect(timeError(date, "02:15", "", defaults.zone)).toBeTruthy();
  expect(timeError(date, "01:30", "03:15", defaults.zone)).toBe("");
  expect(timeError(date, "15:00", "14:00", defaults.zone)).toBeTruthy();
  expect(timeError(date, "15:00", "15:00", defaults.zone)).toBeTruthy();
  expect(timeError(date, "", "15:00", defaults.zone)).toBeTruthy();
});

it("uses the end time in the workspace timezone on both sides of daylight saving", () => {
  const interval = { ...task, date: "2026-11-01", time: "00:45", endTime: "02:15" };
  const deadline = (zone: string) => withTasks(canvas, [interval], zone).assignments[0].dueAt;
  expect(deadline("America/New_York")).toBe("2026-11-01T07:15:00.000Z");
  expect(deadline("America/Los_Angeles")).toBe("2026-11-01T10:15:00.000Z");
  expect(deadline("UTC")).toBe("2026-11-01T02:15:00.000Z");
});

it("prevents an open edit from rolling back a synced interval or restoring a deleted task", () => {
  const original = { ...task, time: "13:00", endTime: "14:00" };
  const editor = (tasks: typeof original[]) => renderToStaticMarkup(
    h(TaskEditor, { ...workspace(original), prefs: { ...defaults, tasks }, task: original, close() {} }),
  );
  expect(editor([{ ...original, endTime: "15:00" }])).toContain("changed on another device");
  expect(editor([])).toContain("deleted on another device");
  expect(editor([])).not.toContain("Delete task");
  expect(editor([{ ...original, done: true }])).toContain("Delete task");
});

it("shows an undated task without a course and offers edit and complete instead of hide", () => {
  const props = workspace();
  for (const view of [
    h(Home, { ...props, incomplete: false }),
    h(Assignments, props),
    h(Calendar, props),
  ]) {
    const html = renderToStaticMarkup(h(MemoryRouter, null, view));
    expect(html).toContain("Complete Read chapter");
    expect(html).toContain("Edit Read chapter");
    expect(html).not.toContain("Hide Read chapter");
    expect(html).toContain("No due date");
  }
  expect(
    renderToStaticMarkup(h(TaskEditor, { ...props, task, close() {} })),
  ).toContain("Delete task");
});

it("keeps tasks out of the Canvas snapshot and closes the day in the selected zone", () => {
  const item = { ...task, date: "2026-03-08", courseId: "1" };
  const a = workspace(item).data.assignments[0];
  expect(canvas.assignments).toHaveLength(0);
  expect(a).toMatchObject({
    courseId: "1",
    omitFromGrade: true,
    points: null,
    dueAt: "2026-03-09T03:59:59.999Z",
  });
  expect(statusOf(a, now).needsWork).toBe(true);
  const tomorrow = new Date("2026-03-09T04:00:00Z");
  expect(statusOf(a, tomorrow).overdue).toBe(true);
  const done = workspace({ ...item, done: true }).data.assignments[0];
  expect(statusOf(done, tomorrow)).toMatchObject({
    label: "Done",
    overdue: false,
    needsWork: false,
    graded: false,
    grading: "",
  });
});
