import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test, { after } from "node:test";
import { createMarkdownProcessor } from "@astrojs/markdown-remark";
import { noteLabels, remarkAlignPublic } from "../src/lib/remark-align-public.mjs";
import matter from "gray-matter";
import {
  Editor,
  schema,
  parser,
  serializer,
  parserCtx,
  serializerCtx,
  init,
  config,
} from "@milkdown/kit/core";
import { schema as commonmark, plugins } from "@milkdown/kit/preset/commonmark";
import { createServer } from "vite";
import { EditorState } from "@milkdown/kit/prose/state";
import { history, undo, redo } from "@milkdown/kit/prose/history";
// Milkdown timers normally use the browser event target. Initialize just the
// schema and transforms, with no DOM, live document or remote API.
const events = new EventTarget();
for (const key of ["addEventListener", "removeEventListener", "dispatchEvent"])
  globalThis[key] = events[key].bind(events);
const server = await createServer({
  configFile: false,
  envFile: false,
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
after(() => server.close());
const { notePlugins, changeNote } = await server.ssrLoadModule("/src/components/admin/note-plugin.ts");
const { textAlignPlugins } = await server.ssrLoadModule("/src/components/admin/text-align-plugin.ts");
const { inlineSizePlugins } = await server.ssrLoadModule("/src/components/admin/inline-size-plugin.ts");
const { renderPreview } = await server.ssrLoadModule("/src/lib/render-preview.ts");
async function editor(withNotes) {
  const instance = Editor.make();
  const { ctx } = instance;
  const handlers = [
    schema,
    parser,
    serializer,
    init(instance),
    config(() => {}),
    ...commonmark,
    ...plugins,
    ...textAlignPlugins,
    ...(withNotes ? notePlugins : []),
    ...inlineSizePlugins,
  ].map((plugin) => plugin(ctx));
  await Promise.all(handlers.map((handler) => handler()));
  return { read: ctx.get(parserCtx), write: ctx.get(serializerCtx) };
}
const legacy = await editor(false);
const current = await editor(true);
const { read, write } = current;
const publicSite = await createMarkdownProcessor({
  remarkPlugins: [remarkAlignPublic],
  remarkRehype: noteLabels,
});

test("enabling notes preserves CommonMark serialization of the existing magazine", async () => {
  for (const group of ["posts", "issues", "preamble"]) {
    for (const file of await readdir("src/content/" + group)) {
      if (!file.endsWith(".md")) continue;
      const body = matter(await readFile("src/content/" + group + "/" + file, "utf8")).content;
      if (!body.trim() || body.includes("[^") || body.includes(":::nota-editorial:::")) continue;
      assert.equal(write(read(body)), legacy.write(legacy.read(body)), file);
    }
  }
});

test("preview and publication agree on verse, editorial notes, ordered references and return links", async () => {
  const input = [
    ":::align-center:::Un verso[^b]\\\nOtro verso[^a] y otro[^b].",
    ":::nota-editorial:::Una **aclaración** de la revista.",
    "> :::align-right:::Un pasaje.",
    "[^a]: Segunda nota.",
    "[^b]: *Diarios*, [p. 32](https://example.org/).",
  ].join("\n\n");
  const md = write(read(input));
  assert.equal(write(read(md)), md);
  const html = renderPreview(md);
  assert.equal(html, (await publicSite.render(md)).code);
  assert.match(html, /text-align: center/);
  assert.match(html, /<br>/);
  assert.match(html, /<aside class="article-editorial-note".*<strong>aclaración<\/strong>/);
  assert.match(html, /text-align: right/);
  assert.doesNotMatch(html, /:::/);
  assert.deepEqual(
    Array.from(html.matchAll(/aria-describedby="footnote-label">(\d+)/g), (m) => m[1]),
    ["1", "2", "1"],
  );
  assert.ok(html.indexOf("<em>Diarios</em>") < html.indexOf("Segunda nota."));
  assert.match(html, /href="https:\/\/example.org\/"/);
  assert.match(html, /Volver a la referencia 1 \(2\)/);
  assert.match(html, /id="footnote-label">Notas</);
});

test("one change per note, including editing, renumbering, deleting, undo and redo", () => {
  let state = EditorState.create({ doc: read("Uno.\n\nDos."), plugins: [history()] });
  const dispatch = (tr) => {
    state = state.apply(tr);
  };
  const add = (pos, text) => dispatch(changeNote(state, "footnote", pos, null, read(text)));
  add(11, "Segunda.");
  add(5, "Primera.");
  const first = state.doc.nodeAt(5);
  assert.equal(first.type.name, "footnote");
  const md = write(state.doc);
  assert.ok(md.includes("Primera.") && md.indexOf("Primera.") < md.indexOf("Segunda."));
  dispatch(changeNote(state, "footnote", 5, first, read("Corregida.")));
  const edited = write(state.doc);
  assert.ok(edited.includes("Corregida."));
  dispatch(changeNote(state, "footnote", 5, state.doc.nodeAt(5), null));
  const remaining = write(state.doc);
  assert.doesNotMatch(remaining, /Corregida/);
  assert.match(renderPreview(remaining), /aria-describedby="footnote-label">1</);
  assert.ok(undo(state, dispatch));
  assert.equal(write(state.doc), edited);
  assert.ok(redo(state, dispatch));
  assert.equal(write(state.doc), remaining);
});

test("editorial notes are independent of automatic numbering", () => {
  let state = EditorState.create({ doc: read("Una frase.[^x]\n\n[^x]: Fuente.") });
  const at = state.doc.content.size;
  state = state.apply(changeNote(state, "editorialNote", at, null, read("Texto de *prueba*.")));
  const md = write(state.doc);
  assert.equal(write(read(md)), md);
  assert.match(renderPreview(md), /<aside .*Texto de <em>prueba<\/em>\.<\/aside>/);
  state = state.apply(changeNote(state, "editorialNote", at, state.doc.nodeAt(at), null));
  assert.equal(write(state.doc).trim(), "Una frase.[^x]\n\n[^x]: Fuente.");
});

test("a repeated reference keeps its definition until the last occurrence is removed", () => {
  let state = EditorState.create({ doc: read("A[^x] B[^x]\n\n[^x]: Fuente.") });
  const update = (body) => {
    const pos = 2;
    state = state.apply(changeNote(state, "footnote", pos, state.doc.nodeAt(pos), body));
  };
  update(read("Nueva fuente."));
  assert.equal(write(state.doc).trim(), "A[^x] B[^x]\n\n[^x]: Nueva fuente.");
  update(null);
  assert.equal(write(state.doc).trim(), "A B[^x]\n\n[^x]: Nueva fuente.");
  state = state.apply(changeNote(state, "footnote", 4, state.doc.nodeAt(4), null));
  assert.equal(write(state.doc).trim(), "A B");
});
