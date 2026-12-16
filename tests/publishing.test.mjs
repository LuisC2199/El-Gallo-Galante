import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createServer } from "vite";
import matter from "gray-matter";

// Exercise the actual route handlers against a local, in-memory Contents API.
test("publication preflight and drafts", async (t) => {
  const server = await createServer({
    configFile: false, envFile: false, server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => server.close());
  const files = new Map();
  const originals = ["posts/colibri", "posts/recuerdo-del-hueco", "issues/ano-1-numero-0",
    "issues/ano-1-numero-1", "authors/maritza-gonzalez-huitron", "authors/aleisa-tepetla-rodriguez"];
  for (const key of originals) files.set(key, await readFile(`src/content/${key}.md`, "utf8"));

  let writes = 0;
  const env = { GITHUB_TOKEN: "mock", GITHUB_OWNER: "local", GITHUB_REPO: "fixture" };
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const path = new URL(url).pathname.split("/contents/")[1];
    const key = path.slice("src/content/".length).replace(/\.md$/, "");
    if (options.method === "PUT") {
      writes++;
      files.set(key, Buffer.from(JSON.parse(options.body).content, "base64").toString());
      return Response.json({ content: { path, sha: "saved" } });
    }
    if (files.has(key)) return Response.json({ content: Buffer.from(files.get(key)).toString("base64") });
    return Response.json([...files.keys()].filter(k => k.startsWith(key + "/")).map(k => ({
      name: k.split("/")[1] + ".md", type: "file", path: `src/content/${k}.md`,
    })));
  });
  const call = async (route, data, expected, slug) => {
    const mod = await server.ssrLoadModule(`/src/pages/api/admin/${route}.ts`);
    const method = slug ? "PUT" : "POST";
    const previous = writes;
    const res = await mod[method]({
      locals: { runtime: { env } }, params: { slug },
      request: new Request("http://localhost/" + route, { method, body: JSON.stringify(data) }),
    });
    const result = await res.json();
    assert.equal(res.status, expected, route + " " + JSON.stringify(result));
    assert.equal(writes - previous, expected < 300 ? 1 : 0, route);
    return result;
  };

  for (const slug of ["colibri", "recuerdo-del-hueco"]) {
    const copy = await call("posts/duplicate", { slug }, 201);
    const source = matter(files.get("posts/" + slug));
    const duplicate = matter(files.get("posts/" + copy.slug));
    assert.equal(duplicate.data.status, "draft");
    assert.equal(duplicate.data.author, source.data.author);
    assert.equal(duplicate.content.trim(), source.content.trim());
  }

  const date = "2031-01-01T00:00:00.000Z";
  const endDate = "2031-04-01T00:00:00.000Z";
  const excerpt = '  Crónica: "primera"\n\n  ---\n  Segunda línea  \n';
  const post = { title: "Prueba de borrador", date, category: "Poesía", author: "maritza-gonzalez-huitron", excerpt };
  await call("posts/create", { ...post, title: 123 }, 422);
  await call("posts/create", { ...post, traductor: "inexistente" }, 422);
  const draft = await call("posts/create", post, 201);
  const saved = matter(files.get("posts/" + draft.slug)).data;
  assert.equal(saved.status, "draft");
  assert.equal(saved.excerpt, excerpt);
  assert.equal(saved.date.toISOString(), date);
  const save = { path: draft.path, sha: draft.sha, body: "Texto", frontmatter: saved };
  const put = (fm, code) => call("posts/[slug]", { ...save, frontmatter: fm }, code, draft.slug);
  await put({ ...saved, status: "published" }, 422);
  await put({ ...saved, status: "review" }, 422);
  await put({ ...saved, author: "inexistente" }, 422);
  await put({ ...saved, issue: "inexistente" }, 422);
  await put({ ...saved, category: "Otra" }, 422);
  await put({ ...saved, date: "2031-02-30" }, 422);
  await call("posts/[slug]", { ...save, path: "src/content/posts/colibri.md" }, 422, draft.slug);
  await put({ ...saved, excerpt: excerpt + "Tercera línea" }, 200);
  assert.equal(matter(files.get("posts/" + draft.slug)).data.excerpt, excerpt + "Tercera línea");

  await call("authors/create", { name: "Sin datos" }, 422);
  await call("issues/create", { title: "Sin fecha" }, 422);
  const issue = await call("issues/create", { title: "Número de prueba", date, endDate, description: excerpt }, 201);
  const edition = matter(files.get("issues/" + issue.slug)).data;
  assert.equal(edition.status, "draft");
  assert.equal(edition.endDate.toISOString(), endDate);
  assert.equal(edition.description, excerpt);
  const featuredPostSlugs = [draft.slug];
  await put({ ...saved, issue: issue.slug, status: "published" }, 200);
  await call("issues/[slug]", {
    path: issue.path, sha: issue.sha, body: "Editorial",
    frontmatter: { ...edition, status: "published", featuredPostSlugs },
  }, 200, issue.slug);
  const released = matter(files.get("issues/" + issue.slug)).data;
  assert.equal(released.status, "published");
  assert.equal(released.endDate.toISOString(), endDate);
  assert.deepEqual(released.featuredPostSlugs, featuredPostSlugs);
  const copy = await call("issues/duplicate", { slug: "ano-1-numero-1" }, 201);
  assert.equal(matter(files.get("issues/" + copy.slug)).data.status, "draft");

  for (const [collection, slug] of [["posts", "colibri"], ["issues", "ano-1-numero-1"]]) {
    const key = collection + "/" + slug;
    const original = matter(files.get(key));
    const restored = await call("history/restore", { collection, slug, sha: "old", commitSha: "other" }, 200);
    assert.equal(restored.body.trim(), original.content.trim());
    await call(collection + "/[slug]", { ...restored, body: restored.body + "Edición" }, 200, slug);
    const edited = matter(files.get(key));
    assert.deepEqual(edited.data, original.data);
    assert.equal(edited.content.trim(), (restored.body + "Edición").trim());
  }

  files.set("posts/invalid", "---\ntitle: Incompleto\n---\n");
  await call("history/restore", { collection: "posts", slug: "invalid", sha: "old", commitSha: "other" }, 422);
});
