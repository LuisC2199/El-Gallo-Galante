import { stringify } from "yaml";
import { z } from "astro/zod";

const calendarDate = z.union([z.string().date(), z.string().datetime({ offset: true })]);

const POST_KEY_ORDER = [
  "title",
  "date",
  "category",
  "status",
  "issue",
  "author",
  "traductor",
  "excerpt",
  "presentacion",
  "coverImage",
  "featuredImage",
  "imagePosition",
];

const AUTHOR_KEY_ORDER = [
  "name",
  "birthYear",
  "birthPlace",
  "photo",
  "gender",
  "social",
];

const ISSUE_KEY_ORDER = [
  "title",
  "status",
  "date",
  "endDate",
  "number",
  "coverImage",
  "description",
  "featuredPostSlugs",
];

const CONTACT_KEY_ORDER = [
  "title",
  "description",
  "heading",
  "intro",
  "bases",
  "conditionsHeading",
  "conditions",
  "note",
  "notice",
];

// Keep existing key order and metadata. Astro expects unquoted YAML timestamps.
// Quote multiline strings so whitespace, blank lines and trailing newlines survive.
function serializeMarkdown(
  frontmatter: Record<string, unknown>,
  body: string,
  keyOrder: string[],
): string {
  const fields: Record<string, unknown> = {};
  for (const key of new Set([...keyOrder, ...Object.keys(frontmatter)])) {
    const value = frontmatter[key];
    if (value === undefined || (key !== "status" && (value === null || value === ""))) continue;
    const dateField = key === "date" || key === "endDate";
    fields[key] = dateField && typeof value === "string" && calendarDate.safeParse(value).success
      ? new Date(value)
      : value;
  }
  const yaml = stringify(fields, {
    customTags: ["timestamp"],
    lineWidth: 0,
    blockQuote: false,
    doubleQuotedAsJSON: true,
  });
  const trimmedBody = body.replace(/^(?:\r?\n)+/, "");
  return `---\n${yaml}---\n\n${trimmedBody}${trimmedBody.endsWith("\n") ? "" : "\n"}`;
}

/**
 * Serialize a post frontmatter + body into a complete Markdown file.
 */
export function serializePost(
  frontmatter: Record<string, unknown>,
  body: string,
): string {
  return serializeMarkdown(frontmatter, body, POST_KEY_ORDER);
}

/**
 * Serialize an author frontmatter + body into a complete Markdown file.
 */
export function serializeAuthor(
  frontmatter: Record<string, unknown>,
  body: string,
): string {
  return serializeMarkdown(frontmatter, body, AUTHOR_KEY_ORDER);
}

/**
 * Serialize an issue frontmatter + body into a complete Markdown file.
 */
export function serializeIssue(
  frontmatter: Record<string, unknown>,
  body: string,
): string {
  return serializeMarkdown(frontmatter, body, ISSUE_KEY_ORDER);
}

/**
 * Serialize the preamble (singleton) frontmatter + body into a complete Markdown file.
 */
export function serializePreamble(
  frontmatter: Record<string, unknown>,
  body: string,
): string {
  return serializeMarkdown(frontmatter, body, ["title"]);
}

/**
 * Serialize the contact page singleton frontmatter + body into Markdown.
 */
export function serializeContact(
  frontmatter: Record<string, unknown>,
  body: string,
): string {
  return serializeMarkdown(frontmatter, body, CONTACT_KEY_ORDER);
}
