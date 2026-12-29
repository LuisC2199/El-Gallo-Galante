// ---------------------------------------------------------------------------
// Admin – Milkdown Markdown editor wrapper
// ---------------------------------------------------------------------------
//
// Accepts a Markdown string and emits changes via onChange.
// Handles editor lifecycle when the parent remounts (post switching is
// handled by the parent keying this component on the slug).
// ---------------------------------------------------------------------------

import { useRef, useCallback, Component, type ReactNode } from "react";
import { Editor, defaultValueCtx, editorViewOptionsCtx, rootCtx, serializerCtx, type KeymapItem } from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { history } from "@milkdown/kit/plugin/history";
import { indent } from "@milkdown/kit/plugin/indent";
import { trailing } from "@milkdown/kit/plugin/trailing";
import { Plugin } from "@milkdown/prose/state";
import { $prose, $shortcut, markdownToSlice } from "@milkdown/kit/utils";
import { Milkdown, MilkdownProvider, useEditor } from "@milkdown/react";
import "@milkdown/kit/prose/view/style/prosemirror.css";
import "./milkdown.css";
import FormattingToolbar from "./FormattingToolbar";
import ImageInsertButton from "./ImageInsertButton";
import { textAlignPlugins } from "./text-align-plugin";
import { inlineSizePlugins } from "./inline-size-plugin";
import { notePlugins } from "./note-plugin";
import NoteTools from "./NoteTools";
import type { MediaUploadTarget } from "../../lib/admin/types";

// ---------------------------------------------------------------------------
// Heading-Enter → paragraph plugin
// ---------------------------------------------------------------------------
//
// ProseMirror's default `splitBlock` command honours `defining: true` on
// heading nodes: when the cursor is not at the very end of the heading it
// splits into **two headings** instead of a heading + paragraph.
//
// We register an Enter handler at priority 100 (above the base-keymap's 50)
// so it fires first and always forces the right-hand side of the split to be
// a plain paragraph.  Code blocks and list items are explicitly excluded so
// their own keymaps continue to handle Enter normally.
// ---------------------------------------------------------------------------
const enterAsParagraph = $shortcut(
  (_ctx) =>
    ({
      Enter: {
        key: "Enter",
        priority: 100, // runs before base-keymap (priority 50)
        onRun: (_ctx) => (state, dispatch) => {
          const { $from } = state.selection;
          const parent = $from.parent;

          // code blocks – newlineInCode handles these
          if (parent.type.spec.code === true) return false;

          // Only override for heading nodes; paragraphs, blockquotes,
          // list paragraphs, etc. all fall through to the base keymap.
          if (parent.type.name !== "heading") return false;

          const paragraphType = state.schema.nodes.paragraph;
          if (!paragraphType) return false;

          // When dispatch is absent ProseMirror is only probing whether the
          // command is applicable – confirm yes.
          if (!dispatch) return true;

          const tr = state.tr;
          // Remove any selected content first
          if (!state.selection.empty) tr.deleteSelection();
          const splitPos = tr.mapping.map($from.pos);
          // depth=1 → split the heading itself; typesAfter forces the new
          // right-side node to be a paragraph with default attrs.
          tr.split(splitPos, 1, [{ type: paragraphType }]);
          dispatch(tr.scrollIntoView());
          return true;
        },
      } as KeymapItem,
    } as Record<string, KeymapItem>),
);

// ---------------------------------------------------------------------------
// Poetry paste cleanup
// ---------------------------------------------------------------------------
//
// Word often puts each poem verse on its own clipboard line.  If Milkdown
// treats those as independent paragraphs, stanza rhythm becomes impossible to
// control.  For poem-like paste text, convert single newlines to Markdown hard
// breaks and preserve blank lines as stanza breaks.
// ---------------------------------------------------------------------------

function normalizeClipboardText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+$/gm, "")
    .trim();
}

function looksLikePoemPaste(text: string): boolean {
  const normalized = normalizeClipboardText(text);
  if (!normalized.includes("\n")) return false;

  const lines = normalized.split("\n");
  const nonEmpty = lines.map((line) => line.trim()).filter(Boolean);
  if (nonEmpty.length < 3) return false;

  const markdownish = /(^|\n)\s*(```|#{1,6}\s|[-*+]\s+|\d+\.\s+|\|)/.test(normalized);
  if (markdownish) return false;

  const shortLines = nonEmpty.filter((line) => line.length <= 80).length;
  const averageLength = nonEmpty.reduce((sum, line) => sum + line.length, 0) / nonEmpty.length;
  return averageLength <= 65 && shortLines / nonEmpty.length >= 0.75;
}

function poemTextToMarkdown(text: string): string {
  const normalized = normalizeClipboardText(text);
  const stanzas = normalized
    .split(/\n{2,}/)
    .map((stanza) => stanza.split("\n").map((line) => line.trim()).filter(Boolean))
    .filter((lines) => lines.length > 0);

  return stanzas
    .map((lines) => lines.map((line, index) => (index < lines.length - 1 ? `${line}\\` : line)).join("\n"))
    .join("\n\n");
}

function sanitizeEditorMarkdown(markdown: string): string {
  return markdown
    // Shift+Enter creates a Markdown hard-break marker (`\`). That marker is
    // valid only when another text line follows it inside the same paragraph.
    // If it sits before a blank line or EOF, Markdown renders it as a visible
    // backslash, so remove that invalid paragraph-terminal form on save.
    .replace(/[ \t]*\\(?=\n[ \t]*\n|$)/g, "")
    .replace(/(?:^|\n)```[ \t]*\n```(?=\n|$)/g, "\n")
    .replace(/\n{3,}/g, "\n\n");
}

const poetryPasteCleanup = $prose((ctx) => new Plugin({
  props: {
    handlePaste(view, event) {
      // Keep rich clipboard data when moving annotated verses within the editor.
      if (event.clipboardData?.getData("text/html").includes("data-note-body=")) return false;
      const text = event.clipboardData?.getData("text/plain") ?? "";
      if (!looksLikePoemPaste(text)) return false;

      const markdown = poemTextToMarkdown(text);
      if (!markdown) return false;

      event.preventDefault();
      const slice = markdownToSlice(markdown)(ctx);
      view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView());
      return true;
    },
  },
}));

// ---------------------------------------------------------------------------
// Inner component – must be inside MilkdownProvider
// ---------------------------------------------------------------------------

interface InnerProps {
  initialValue: string;
  onChange: (markdown: string) => void;
}

function MilkdownInner({ initialValue, onChange }: InnerProps) {
  // Keep a stable ref so the listener closure always calls the latest onChange.
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEditor(
    (root) =>
      Editor.make()
        .config((ctx) => {
          ctx.set(rootCtx, root);
          // Keep a keyboard-driven caret below the two-row sticky toolbar.
          ctx.update(editorViewOptionsCtx, (options) => ({
            ...options,
            scrollThreshold: { top: 76, bottom: 8, left: 0, right: 0 },
            scrollMargin: { top: 84, bottom: 16, left: 0, right: 0 },
          }));
          // Empty/whitespace-only Markdown (e.g. a brand-new post with no body)
          // produces an empty remark AST, which Milkdown converts to a ProseMirror
          // doc with zero block nodes. Zero blocks = no valid cursor positions =
          // the user cannot click to type. Use the JSON doc format to bypass
          // remark-parse and seed the editor with a proper empty paragraph instead.
          if (initialValue.trim()) {
            ctx.set(defaultValueCtx, initialValue);
          } else {
            ctx.set(defaultValueCtx, {
              type: "json",
              value: { type: "doc", content: [{ type: "paragraph" }] },
            });
          }
        })
        .use(commonmark)
        .use(textAlignPlugins)
        .use(notePlugins)
        .use(inlineSizePlugins)
        // Milkdown's markdownUpdated listener waits 200 ms. A save or restore
        // can happen during that delay, so sync changes with the document view.
        .use($prose((ctx) => new Plugin({
          view: () => ({
            update(view, previous) {
              const { doc } = view.state;
              if (doc.eq(previous.doc)) return;
              onChangeRef.current(sanitizeEditorMarkdown(ctx.get(serializerCtx)(doc)));
            },
          }),
        })))
        .use(history)
        .use(indent)
        .use(poetryPasteCleanup)
        .use(trailing)
        .use(enterAsParagraph),
    // Parent remounts on document switches and successful restores only.
    [],
  );

  return <Milkdown />;
}

// ---------------------------------------------------------------------------
// Error boundary – catches Milkdown initialization / render failures
// ---------------------------------------------------------------------------

interface EBProps { children: ReactNode; }
interface EBState { error: string | null; }

class EditorErrorBoundary extends Component<EBProps, EBState> {
  state: EBState = { error: null };
  static getDerivedStateFromError(err: unknown) {
    return { error: err instanceof Error ? err.message : "Editor failed to load" };
  }
  render() {
    if (this.state.error) {
      return (
        <div className="p-4 text-sm text-red-600 bg-red-50 rounded border border-red-200">
          Editor error: {this.state.error}
          <button
            onClick={() => this.setState({ error: null })}
            className="ml-3 text-xs underline text-red-500 hover:text-red-700"
          >
            Retry
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

// ---------------------------------------------------------------------------
// Toolbar – needs to be inside MilkdownProvider
// ---------------------------------------------------------------------------

interface ToolbarProps {
  imageTarget: MediaUploadTarget;
}

function Toolbar({ imageTarget }: ToolbarProps) {
  return (
    <div className="sticky top-0 z-10 flex flex-wrap items-center gap-1 px-3 py-1.5 rounded-t-lg bg-stone-50 border-b border-stone-200 text-[11px]">
      <FormattingToolbar />
      <span className="mx-1 h-4 w-px bg-stone-200 shrink-0" />
      <ImageInsertButton target={imageTarget} />
      <NoteTools />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Public component
// ---------------------------------------------------------------------------

interface MilkdownEditorProps {
  /** Initial Markdown content to load into the editor. */
  value: string | null | undefined;
  /** Called whenever the Markdown content changes. */
  onChange: (markdown: string) => void;
  /** Media folder used by the toolbar's inline image upload. */
  imageTarget?: MediaUploadTarget;
}

export default function MilkdownEditor({
  value,
  onChange,
  imageTarget = "posts",
}: MilkdownEditorProps) {
  // onChangeStable avoids re-rendering the provider when the parent
  // re-renders with a new onChange reference.
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const stableOnChange = useCallback((md: string) => {
    onChangeRef.current(md);
  }, []);

  // Any null, undefined, or whitespace-only value (e.g. "\n\n" returned by
  // gray-matter for a brand-new file with no body) produces an empty ProseMirror
  // document with no block nodes, leaving the editor in a broken textarea-like
  // state. Normalizing to a single newline lets the trailing plugin and
  // ProseMirror's schema fill in a proper empty paragraph on initialization.
  const normalizedValue = value == null || !value.trim() ? "\n" : value;

  return (
    <EditorErrorBoundary>
      <div className="milkdown-wrapper rounded-lg border border-stone-200 bg-white">
        <MilkdownProvider>
          <Toolbar imageTarget={imageTarget} />
          <MilkdownInner initialValue={normalizedValue} onChange={stableOnChange} />
        </MilkdownProvider>
      </div>
    </EditorErrorBoundary>
  );
}
