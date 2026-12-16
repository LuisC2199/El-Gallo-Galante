// ---------------------------------------------------------------------------
// /api/admin/posts/[slug]
//   GET    – read a single post file
//   PUT    – update a single post file
//   DELETE – delete a single post file
// ---------------------------------------------------------------------------
export const prerender = false;

import type { APIRoute } from "astro";
import { validateDocument } from "../../../../lib/admin/validate-document";
import { getGitHubConfig, getFileContent, decodeContent, updateFile, deleteFile } from "../../../../lib/admin/github";
import { serializePost } from "../../../../lib/admin/serialize";
import type { FilePayload, SavePostRequest, SavePostResponse } from "../../../../lib/admin/types";
import { parseMarkdown } from "../../../../lib/admin/frontmatter";

const POSTS_DIR = "src/content/posts";
const JSON_HEADERS = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store, max-age=0",
};

// ---------------------------------------------------------------------------
// GET
// ---------------------------------------------------------------------------
export const GET: APIRoute = async ({ params, locals }) => {
  const slug = params.slug;
  if (!slug) {
    return new Response(JSON.stringify({ error: "Missing slug parameter" }), {
      status: 400,
      headers: JSON_HEADERS,
    });
  }

  try {
    const env = (locals as any).runtime?.env ?? import.meta.env;
    const cfg = getGitHubConfig(env);

    const filePath = `${POSTS_DIR}/${slug}.md`;
    const raw = await getFileContent(cfg, filePath);
    const decoded = decodeContent(raw.content);
    const { data, content } = parseMarkdown(decoded);

    const payload: FilePayload = {
      path: raw.path,
      sha: raw.sha,
      frontmatter: data as Record<string, unknown>,
      body: content,
    };

    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: JSON_HEADERS,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Unknown error";
    const status = message.includes("404") ? 404 : 500;
    return new Response(JSON.stringify({ error: message }), {
      status,
      headers: JSON_HEADERS,
    });
  }
};

// ---------------------------------------------------------------------------
// PUT
// ---------------------------------------------------------------------------
export const PUT: APIRoute = async ({ params, request, locals }) => {
  const slug = params.slug;
  if (!slug) {
    return new Response(JSON.stringify({ error: "Missing slug parameter" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  let body: SavePostRequest;
  try {
    body = await request.json() as SavePostRequest;
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  // --- Server-side validation ---
  const errors: string[] = [];
  if (!body.frontmatter?.title) errors.push("title is required");
  if (!body.frontmatter?.date) errors.push("date is required");
  if (!body.frontmatter?.category) errors.push("category is required");
  if (!body.sha) errors.push("sha is required");
  if (body.path !== `${POSTS_DIR}/${slug}.md`) errors.push("Invalid document path");
  if (typeof body.body !== "string") errors.push("body must be a string");

  if (errors.length > 0) {
    return new Response(JSON.stringify({ error: errors.join("; ") }), {
      status: 422,
      headers: { "Content-Type": "application/json" },
    });
  }

  try {
    const env = (locals as any).runtime?.env ?? import.meta.env;
    const cfg = getGitHubConfig(env);

    const fileContent = serializePost(body.frontmatter, body.body);
    const error = await validateDocument(cfg, body.path, fileContent);
    if (error) return error;
    const commitMessage = `admin: update ${slug}`;

    const result = await updateFile(
      cfg,
      body.path,
      fileContent,
      body.sha,
      commitMessage,
    );

    const response: SavePostResponse = {
      sha: result.content.sha,
      path: result.content.path,
    };

    return new Response(JSON.stringify(response), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Unknown error";
    const status = message.includes("409") ? 409 : 500;
    return new Response(JSON.stringify({ error: message }), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }
};

// ---------------------------------------------------------------------------
// DELETE
// ---------------------------------------------------------------------------
export const DELETE: APIRoute = async ({ params, request, locals }) => {
  const slug = params.slug;
  if (!slug) {
    return new Response(JSON.stringify({ error: "Missing slug parameter" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  let body: { sha: string };
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  if (!body.sha) {
    return new Response(JSON.stringify({ error: "sha is required" }), {
      status: 422,
      headers: { "Content-Type": "application/json" },
    });
  }

  try {
    const env = (locals as any).runtime?.env ?? import.meta.env;
    const cfg = getGitHubConfig(env);
    const filePath = `${POSTS_DIR}/${slug}.md`;

    await deleteFile(cfg, filePath, body.sha, `admin: delete post ${slug}`);

    return new Response(JSON.stringify({ deleted: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Unknown error";
    const status = message.includes("404") ? 404 : message.includes("409") ? 409 : 500;
    return new Response(JSON.stringify({ error: message }), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }
};
