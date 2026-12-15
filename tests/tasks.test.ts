import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { expect, it } from "vitest";
import { defaults } from "../apps/web/src/data";
import { withTasks } from "../apps/web/src/tasks";
import { Assignments, Calendar, Home, TaskEditor } from "../apps/web/src/views";
import { statusOf } from "../packages/domain/src";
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
function workspace(item = task) {
  const prefs = { ...defaults, tasks: [item] };
  const data = withTasks(canvas, prefs.tasks, prefs.zone);
  return { data, prefs, now, open() {}, updatePrefs() {} };
}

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
