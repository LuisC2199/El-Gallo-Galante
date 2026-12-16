import { z } from "astro/zod";

// The build and the admin check the same fields. Only the build has Astro's
// reference lookup, so the admin supplies slugs and checks them against GitHub.
const requiredText = z.string().regex(/\S/, "Required");
export const slugSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Invalid slug");

export const issueSchema = z.object({
  title: requiredText,
  status: z.enum(["draft", "published"]).default("published"),
  date: z.date(),
  endDate: z.date().optional(),
  number: z.string().optional(),
  coverImage: z.string().optional(),
  description: z.string().optional(),
  featuredPostSlugs: z.array(slugSchema).optional(),
});

export const authorSchema = z.object({
  name: requiredText,
  birthYear: requiredText,
  birthPlace: requiredText,
  photo: z.string().optional(),
  gender: z.boolean().optional(),
  social: z
    .object({
      website: z.string().optional(),
      instagram: z.string().optional(),
      x: z.string().optional(),
      facebook: z.string().optional(),
      tiktok: z.string().optional(),
    })
    .optional(),
});

export function postSchema<T extends z.ZodTypeAny>(author: T) {
  return z.object({
    title: requiredText,
    date: z.date(),
    category: z.enum(["Poesía", "Narrativa", "Crítica", "Ensayo", "Epistolario"]),
    status: z.enum(["draft", "review", "published"]).default("published"),
    issue: slugSchema.optional(),
    author,
    traductor: author.optional(),
    excerpt: z.string().optional(),
    presentacion: z
      .object({
        dropCapMode: z.enum(["auto", "none", "manual"]).default("auto"),
        dedicatoria: z.string().optional(),
        epigrafe: z.string().optional(),
        epigrafeAutor: z.string().optional(),
        metaEpistolar: z.string().optional(),
        firma: z.string().optional(),
      })
      .default({}),
    coverImage: z.string().optional(),
    featuredImage: z.string().optional(),
    imagePosition: z.enum(["top", "center", "bottom"]).optional(),
  }).refine((post) => post.status === "draft" || post.issue !== undefined, {
    path: ["issue"],
    message: "Select an issue before submitting for review or publishing",
  });
}

export const preambleSchema = z.object({ title: requiredText });

export const contactSchema = z.object({
  title: requiredText,
  description: z.string().optional(),
  heading: requiredText,
  intro: requiredText,
  bases: z.array(z.object({ title: z.string().optional(), text: requiredText })).min(1),
  conditionsHeading: requiredText,
  conditions: z.array(requiredText).min(1),
  note: z.string().optional(),
  notice: z.object({ title: z.string().optional(), text: z.string().optional() }).optional(),
});
