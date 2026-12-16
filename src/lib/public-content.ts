import { getCollection } from "astro:content";

// Legacy issues default to published in the collection schema. A draft edition
// can be assembled with finished posts without exposing them on other routes.
export function getPublishedIssues() {
  return getCollection("issues", (issue) => issue.data.status === "published");
}

export async function getPublishedPosts() {
  const issues = await getPublishedIssues();
  const released = new Set(issues.map((issue) => issue.id.replace(/\.md$/, "")));
  return getCollection("posts", (post) =>
    post.data.status === "published" && !!post.data.issue && released.has(post.data.issue)
  );
}
