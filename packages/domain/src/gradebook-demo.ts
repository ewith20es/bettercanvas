import { emptySubmission, type Assignment, type Snapshot } from "./index";
import {
  letterFromPercent,
  type Gradebook,
  type GradeCourse,
  type TodaySchedule,
} from "./gradebook";

// Fixed to the same fictional quarter as the gradebook preview.
export function demoGradebookCanvas(): Snapshot {
  const course = { id: "sample-english", name: "English 9", code: "", url: "" };
  const assignment = (id: string, name: string, due: string, score: number, points: number): Assignment => ({
    id, courseId: course.id, name, url: "", dueAt: due, unlockAt: null, lockAt: null,
    points, types: [], locked: false, group: "Practice / Preparation",
    submission: { ...emptySubmission, state: "graded", score },
  });
  return { demo: true, account: { id: "demo", name: "Sample", origin: "" }, courses: [course],
    assignments: [assignment("one", "PP: Reading notes", "2026-09-16T03:59:00Z", 85, 100),
      assignment("two", "Discussion questions", "2026-09-19T03:59:00Z", 8, 10)],
    sync: [], fetchedAt: null, error: null };
}

// A stand-in bell schedule so the class countdown is visible in the preview.
// Blocks are anchored to the viewer's current hour so one class is always in
// session; real connections use StudentVUE's own schedule instead.
export function demoSchedule(nowMinutes: number): TodaySchedule {
  const rows: [number, string, string][] = [
    [1, "English 9", "101"],
    [2, "Spanish 1", "102"],
    [3, "Art", "103"],
    [4, "Algebra 1", "104"],
    [6, "Biology", "105"],
    [7, "Physical Education", "106"],
    [8, "Computer Science", "107"],
    [9, "U.S. History", "108"],
  ];
  // Put the current moment partway through the fourth block.
  const first = nowMinutes - 3 * 50 - 20;
  return {
    fetchedAt: new Date().toISOString(),
    meetings: rows.map(([period, name, room], i) => ({
      name,
      period,
      room,
      teacher: "",
      start: first + i * 50,
      end: first + i * 50 + 50,
    })),
  };
}

export function demoGradebook(periodIndex = 0): Gradebook {
  const periods = [
    { index: 0, name: "Quarter 1", start: "2026-08-25", end: "2026-10-30" },
    { index: 1, name: "Quarter 2", start: "2026-11-02", end: "2027-01-22" },
  ];
  const rows: [number, string, string, string, number, string][] = [
    [1, "English 9", "Alex Smith", "101", 94.5, "A"],
    [2, "Spanish 1", "Jordan Garcia", "102", 88, "B"],
    [3, "Art", "Taylor Lee", "103", 97, "A"],
    [4, "Algebra 1", "Morgan Brown", "104", 76.47, "C"],
    [6, "Biology", "Casey Wilson", "105", 92, "A"],
    [7, "Physical Education", "Jamie Davis", "106", 96, "A"],
    [8, "Computer Science", "Riley Chen", "107", 98, "A"],
    [9, "U.S. History", "Sam Johnson", "108", 86.5, "B"],
  ];
  const courses: GradeCourse[] =
    periodIndex === 1
      ? rows.map(([period, name, teacher, room, percent]) => {
          const score = Math.round(percent - 3 + period % 4);
          return {
            id: `sample-${period}`, name, teacher, room, period,
            marks: [{
              name: "Quarter grade", percent: score, letter: letterFromPercent(score),
              categories: [], assignments: [],
            }],
          };
        })
      : rows.map(([period, name, teacher, room, percent, letter]) => ({
          id: `sample-${period}`,
          name,
          teacher,
          room,
          period,
          marks: [
            {
              name: "Quarter grade",
              // Include the pre-interim shapes returned by StudentVUE so the
              // preview exercises calculated letters as well as posted ones.
              letter:
                period === 1 ? String(percent) : period === 4 ? "" : letter,
              percent,
              categories: [
                {
                  name: "All Tasks / Assessments",
                  weight: 90,
                  earned: percent - 0.5,
                  possible: 100,
                  reportedGrade: letterFromPercent(percent - 0.5),
                },
                {
                  name: "Practice / Preparation",
                  weight: 10,
                  earned: percent + 4.5,
                  possible: 100,
                  reportedGrade: letterFromPercent(percent + 4.5),
                },
              ],
              assignments: [
                {
                  id: "1",
                  name:
                    period === 9
                      ? "Lessons 1–5: multiple-choice assessment"
                      : "Unit 1 assessment",
                  category: "All Tasks / Assessments",
                  due: "2026-09-18",
                  assigned: "2026-09-14",
                  earned: (percent - 0.5) / 2,
                  possible: 50,
                  score: `${percent - 0.5}%`,
                  notes: "",
                  excluded: false,
                  missing: false,
                },
                {
                  id: "2",
                  name:
                    period === 9
                      ? "Comparing colonial regions"
                      : "Classwork and application",
                  category: "All Tasks / Assessments",
                  due: "2026-09-16",
                  assigned: "2026-09-15",
                  earned: (percent - 0.5) / 2,
                  possible: 50,
                  score: `${percent - 0.5}%`,
                  notes: "",
                  excluded: false,
                  missing: false,
                },
                {
                  id: "3",
                  name: "Reading notes",
                  category: "Practice / Preparation",
                  due: "2026-09-15",
                  assigned: "2026-09-14",
                  earned: percent + 4.5,
                  possible: 100,
                  score: `${percent + 4.5}%`,
                  notes: "",
                  excluded: false,
                  missing: false,
                },
                {
                  id: "4",
                  name: "Next lesson preparation",
                  category: "Practice / Preparation",
                  due: "2026-09-21",
                  assigned: "2026-09-18",
                  earned: null,
                  possible: 10,
                  score: "Not Graded",
                  notes: "Awaiting a score from your teacher.",
                  excluded: false,
                  missing: false,
                },
                ...(period === 4
                  ? [
                      {
                        id: "5",
                        name: "Problem set reflection",
                        category: "Practice / Preparation",
                        due: "2026-09-17",
                        assigned: "2026-09-15",
                        earned: null,
                        possible: 5,
                        score: "Missing",
                        notes: "Missing",
                        excluded: false,
                        missing: true,
                      },
                    ]
                  : []),
              ],
            },
          ],
        }));
  return {
    source: "synergy",
    demo: true,
    fetchedAt: new Date().toISOString(),
    period: periods[periodIndex] ?? periods[0],
    periods,
    courses,
  };
}
