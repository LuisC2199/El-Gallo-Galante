import { schemaCtx } from "@milkdown/kit/core";
import { $node, $prose, $remark } from "@milkdown/kit/utils";
import { ParserState, type MarkdownNode } from "@milkdown/kit/transformer";
import { footnoteDefinitionSchema } from "@milkdown/kit/preset/gfm";
import type { Node, Schema } from "@milkdown/kit/prose/model";
import { Plugin, Selection, TextSelection, type EditorState } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";
import { closeHistory } from "@milkdown/kit/prose/history";
import { gfmFootnote } from "micromark-extension-gfm-footnote";
import { gfmFootnoteFromMarkdown, gfmFootnoteToMarkdown } from "mdast-util-gfm-footnote";
import { SKIP, visit } from "unist-util-visit";
import { editorialPrefix } from "../../lib/remark-align-public.mjs";

export type NoteKind = "footnote" | "editorialNote";

// Enable only footnotes. Do not change the interpretation of tables, URLs,
// strikethrough, or task lists in existing CommonMark documents.
const syntax = $remark(
  "articleNotes",
  () =>
    function () {
      const data = this.data();
      (data.micromarkExtensions ??= []).push(gfmFootnote());
      (data.fromMarkdownExtensions ??= []).push(gfmFootnoteFromMarkdown());
      (data.toMarkdownExtensions ??= []).push(gfmFootnoteToMarkdown());
      return (tree) => {
        visit(tree, "paragraph", (paragraph) => {
          const first = paragraph.children[0];
          if (first?.type !== "text" || !first.value.startsWith(editorialPrefix)) return;
          first.value = first.value.slice(editorialPrefix.length);
          if (!first.value) paragraph.children.shift();
          Object.assign(paragraph, { type: "editorialNote" });
        });
      };
    },
);

// Keep a note and its reference together as a single editing unit. Deleting,
// moving, copying or undoing a reference then also moves its definition.
// Only the serialized Markdown has a separate list at the end.
const noteDoc = $node("doc", () => ({
  // Explicitly default to a paragraph when clearing a document. The aligned
  // paragraph plugin puts paragraphs after recursive blockquotes in the schema.
  content: "(paragraph | block)+",
  parseMarkdown: {
    match: (node) => node.type === "root",
    runner(state, root, type) {
      const definitions = new Map<unknown, MarkdownNode>();
      for (const node of root.children ?? []) {
        if (node.type === "footnoteDefinition") definitions.set(node.identifier, node);
      }
      const used = new Set<MarkdownNode>();
      if (definitions.size) {
        visit(root, (ref: MarkdownNode) => {
          // Do not recursively embed a definition inside itself.
          if (ref.type === "footnoteDefinition") return SKIP;
          if (ref.type !== "footnoteReference") return;
          const def = definitions.get(ref.identifier);
          if (!def) return;
          ref.body = def.children;
          used.add(def);
        });
      }
      // Keep unreferenced definitions from hand-authored Markdown intact.
      state.openNode(type).next(root.children?.filter((n) => !used.has(n)));
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === "doc",
    runner(state, doc) {
      state.openNode("root").next(doc.content);
      const emitted = new Set<string>();
      doc.descendants((node) => {
        if (node.type.name !== "footnote") return;
        const label = node.attrs.label;
        if (emitted.has(label)) return;
        emitted.add(label);
        state
          .openNode("footnoteDefinition", undefined, { label, identifier: label })
          .next(noteBody(node).content)
          .closeNode();
      });
    },
  },
}));

export function noteBody(node: Node): Node {
  return node.type.schema.nodeFromJSON(node.attrs.body);
}

function pastedNote(schema: Schema, dom: HTMLElement) {
  try {
    const doc = schema.nodeFromJSON(JSON.parse(dom.dataset.noteBody ?? ""));
    doc.check();
    if (doc.type !== schema.topNodeType) return false;
    let valid = true;
    doc.descendants((n) => {
      if (!["paragraph", "text", "hardbreak"].includes(n.type.name)) valid = false;
      if (n.marks.some((m) => m.type.name === "link" && !/^https?:\/\//i.test(m.attrs.href))) valid = false;
    });
    if (!valid) return false;
    const label = dom.dataset.label ?? "";
    if (dom.dataset.note === "footnote" && !/^[a-z0-9_-]+$/i.test(label)) return false;
    return { body: doc.toJSON(), label };
  } catch {
    return false;
  }
}

function noteNode(kind: NoteKind) {
  const inline = kind === "footnote";
  return $node(kind, (ctx) => ({
    group: inline ? "inline" : "block",
    inline,
    atom: true,
    attrs: { label: { default: "" }, body: {} },
    parseDOM: [
      {
        tag: 'button[data-note="' + kind + '"]',
        getAttrs(dom) {
          return pastedNote(ctx.get(schemaCtx), dom);
        },
      },
    ],
    toDOM(node) {
      const text = noteBody(node).textContent;
      const attrs = {
        type: "button",
        "data-note": kind,
        "data-label": node.attrs.label,
        "data-note-body": JSON.stringify(node.attrs.body),
        title: text,
      };
      return inline ? ["button", attrs] : ["button", attrs, ["strong", "Nota editorial"], ["span", text]];
    },
    parseMarkdown: {
      match: (node) => node.type === (inline ? "footnoteReference" : "editorialNote"),
      runner(state, node, type) {
        const blocks = inline
          ? (node.body as MarkdownNode[])
          : [{ type: "paragraph", children: node.children }];
        const body = new ParserState(state.schema).openNode(state.schema.topNodeType).next(blocks).build();
        state.addNode(type, { label: node.identifier ?? "", body: body.toJSON() });
      },
    },
    toMarkdown: {
      match: (node) => node.type.name === kind,
      runner(state, node) {
        if (inline) {
          const label = node.attrs.label;
          state.addNode("footnoteReference", undefined, undefined, { label, identifier: label });
        } else {
          state
            .openNode("paragraph")
            .addNode("text", undefined, editorialPrefix)
            .next(noteBody(node).firstChild!.content)
            .closeNode();
        }
      },
    },
  }));
}

function numbers(doc: Node) {
  const labels = new Map<string, number>();
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "footnote") return;
    const label = node.attrs.label;
    if (!labels.has(label)) labels.set(label, labels.size + 1);
    const number = String(labels.get(label));
    decorations.push(
      Decoration.node(pos, pos + node.nodeSize, {
        "data-number": number,
        "aria-label": "Editar nota al pie " + number,
      }),
    );
  });
  return DecorationSet.create(doc, decorations);
}

const numbering = $prose(
  () =>
    new Plugin<DecorationSet>({
      state: {
        init: (_, state) => numbers(state.doc),
        apply: (tr, previous) => (tr.docChanged ? numbers(tr.doc) : previous),
      },
      props: {
        decorations(state) {
          return this.getState(state);
        },
      },
    }),
);

export const notePlugins = [
  syntax,
  noteDoc,
  noteNode("footnote"),
  noteNode("editorialNote"),
  footnoteDefinitionSchema,
  numbering,
].flat();

// The modal blocks changes in the parent. Commit its entire edit in one undo step.
export function changeNote(
  state: EditorState,
  kind: NoteKind,
  pos: number,
  existing: Node | null,
  body: Node | null,
) {
  const tr = closeHistory(state.tr);
  if (existing) {
    if (!body) return tr.delete(pos, pos + existing.nodeSize);
    // A source file can cite the same definition more than once.
    state.doc.descendants((node, at) => {
      if (
        at === pos ||
        (kind === "footnote" && node.type.name === kind && node.attrs.label === existing.attrs.label)
      ) {
        tr.setNodeMarkup(at, undefined, { ...node.attrs, body: body.toJSON() });
      }
    });
    return tr.setSelection(Selection.near(tr.doc.resolve(pos + existing.nodeSize)));
  }
  if (!body) return tr;
  const label = kind === "footnote" ? "nota-" + crypto.randomUUID() : "";
  const note = state.schema.nodes[kind].create({ label, body: body.toJSON() });
  tr.insert(pos, note);
  if (kind === "footnote") tr.setSelection(TextSelection.create(tr.doc, pos + note.nodeSize));
  return tr;
}
