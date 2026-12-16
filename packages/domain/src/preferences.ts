import { z } from "zod";

const id = z
  .string()
  .regex(/^[0-9]+$/)
  .max(40);
const assignment = z
  .string()
  .regex(/^[0-9]+:[0-9]+$/)
  .max(81);
const optionalDate = z.union([z.literal(""), z.iso.date()]);
const bell = z
  .strictObject({
    period: z.int().min(0).max(30),
    start: z.int().min(0).max(1439),
    end: z.int().min(1).max(1439),
  })
  .refine((row) => row.start < row.end);

// The complete allowlist for a personal workspace. Device trust, credentials,
// Canvas snapshots and StudentVUE responses have no place in this document.
export const preferenceSchema = z.strictObject({
  tasks: z
    .array(
      z
        .strictObject({
          id: z
            .string()
            .regex(/^task-[\w-]+$/)
            .max(80),
          name: z
            .string()
            .max(250)
            .refine((name) => !!name.trim()),
          courseId: z.union([id, z.literal("")]),
          date: optionalDate,
          time: z.iso.time({ precision: -1 }).optional(),
          endTime: z.iso.time({ precision: -1 }).optional(),
          done: z.boolean(),
        })
        .refine((t) => !t.endTime || (!!t.time && t.time < t.endTime)),
    )
    .max(2000)
    .refine((rows) => new Set(rows.map((t) => t.id)).size === rows.length),
  hidden: z.array(id).max(1000),
  hiddenAssignments: z.array(assignment).max(10000),
  submittedInPerson: z.array(assignment).max(10000),
  nicknames: z.record(id, z.string().max(80)),
  colors: z.record(id, z.string().regex(/^#[a-f0-9]{6}$/i)),
  zone: z.enum([
    "America/New_York",
    "America/Chicago",
    "America/Denver",
    "America/Los_Angeles",
    "UTC",
  ]),
  theme: z.enum(["light", "dark", "system"]),
  courseView: z.enum(["list", "gallery"]),
  coursePeriods: z.record(id, z.int().min(-1).max(10)),
  canvasTokenExpiry: z.iso.date(),
  gradebookView: z.enum(["card", "table"]),
  bells: z.strictObject({
    school: z.string().max(100),
    date: optionalDate,
    day: z.string().max(100),
    grade: z.union([z.literal(6), z.literal(7), z.literal(8)]).optional(),
    custom: z
      .array(bell)
      .max(30)
      .refine((rows) => new Set(rows.map((b) => b.period)).size === rows.length),
  }),
});

export type SharedPreferences = z.infer<typeof preferenceSchema>;
export type PreferenceVersion = { revision: number; preferences: SharedPreferences };
// A response with no document acknowledges a write or an unchanged poll.
export type PreferenceReply = { revision: number; preferences?: SharedPreferences };
