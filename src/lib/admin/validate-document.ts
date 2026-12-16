import { authorSchema, contactSchema, issueSchema, postSchema, preambleSchema, slugSchema } from "../content-schema";
import { parseMarkdown } from "./frontmatter";
import { listFiles } from "./github";
import type { GitHubConfig } from "./types";

const schemas = {
  posts: postSchema(slugSchema),
  authors: authorSchema,
  issues: issueSchema,
  preamble: preambleSchema,
  contact: contactSchema,
};

function invalid(error: string) {
  return Response.json({ error }, { status: 422 });
}

// Check the actual bytes to be committed, including restored versions. The
// editor's GitHub branch can contain references newer than this Worker build.
export async function validateDocument(cfg: GitHubConfig, path: string, markdown: string) {
  const match = /^src\/content\/(posts|authors|issues|preamble|contact)\/[a-z0-9-]+\.md$/.exec(path);
  if (!match) return invalid("Invalid content path");
  const collection = match[1] as keyof typeof schemas;
  let data;
  try {
    data = parseMarkdown(markdown).data;
  } catch {
    return invalid("Invalid YAML frontmatter");
  }
  const result = schemas[collection].safeParse(data);
  if (!result.success) {
    return invalid(result.error.issues.map(i => `${i.path.join(".")}: ${i.message}`).join("; "));
  }
  if (collection === "posts") {
    const authors = await listFiles(cfg, "src/content/authors");
    for (const key of ["author", "traductor"]) {
      if (data[key] && !authors.some(file => file.name === `${data[key]}.md`)) {
        return invalid(`${key}: unknown author`);
      }
    }
    if (data.issue) {
      const issues = await listFiles(cfg, "src/content/issues");
      if (!issues.some(file => file.name === `${data.issue}.md`)) return invalid("issue: unknown issue");
    }
  }
}
