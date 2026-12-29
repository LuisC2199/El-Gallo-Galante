import { useEffect, useRef, useState } from "react";
import { useInstance } from "@milkdown/react";
import { editorViewCtx } from "@milkdown/kit/core";
import { EditorState, TextSelection } from "@milkdown/kit/prose/state";
import { EditorView } from "@milkdown/kit/prose/view";
import type { Node } from "@milkdown/kit/prose/model";
import { baseKeymap, toggleMark } from "@milkdown/kit/prose/commands";
import { keymap } from "@milkdown/kit/prose/keymap";
import { history, undo, redo } from "@milkdown/kit/prose/history";
import { changeNote, noteBody, type NoteKind } from "./note-plugin";

interface Target {
  view: EditorView;
  kind: NoteKind;
  pos: number;
  existing: Node | null;
  number?: string;
}

export default function NoteTools() {
  const [loading, getEditor] = useInstance();
  const [target, setTarget] = useState<Target | null>(null);

  useEffect(() => {
    if (loading) return;
    const view = getEditor()?.ctx.get(editorViewCtx);
    if (!view) return;
    function edit(event: MouseEvent) {
      const button =
        event.target instanceof Element && event.target.closest<HTMLButtonElement>("button[data-note]");
      if (!button || !view) return;
      event.preventDefault();
      const pos = view.posAtDOM(button, 0, -1);
      const existing = view.state.doc.nodeAt(pos);
      if (!existing || existing.type.name !== button.dataset.note) return;
      if (existing.type.name === "footnote") {
        view.dispatch(
          view.state.tr.setSelection(TextSelection.create(view.state.doc, pos + existing.nodeSize)),
        );
      }
      setTarget({
        view,
        kind: button.dataset.note as NoteKind,
        pos,
        existing,
        number: button.dataset.number,
      });
    }
    view.dom.addEventListener("click", edit);
    return () => view.dom.removeEventListener("click", edit);
  }, [getEditor, loading]);

  function insert(kind: NoteKind) {
    const view = getEditor()?.ctx.get(editorViewCtx);
    if (!view) return;
    const { $to } = view.state.selection;
    if (kind === "footnote" && (!$to.parent.inlineContent || $to.parent.type.spec.code)) {
      view.focus();
      return;
    }
    // Keep selected text intact. An editorial note follows the whole current block.
    const pos = kind === "footnote" ? $to.pos : $to.depth ? $to.after(1) : $to.pos;
    setTarget({ view, kind, pos, existing: null });
  }

  function done(body?: Node | null) {
    if (!target) return;
    const { view, kind, pos, existing } = target;
    if (body !== undefined) {
      view.dispatch(changeNote(view.state, kind, pos, existing, body).scrollIntoView());
    }
    setTarget(null);
    requestAnimationFrame(() => {
      if (!view.isDestroyed) view.focus();
    });
  }

  return (
    <>
      <button type="button" disabled={loading} className="note-tool" onClick={() => insert("footnote")}>
        <span aria-hidden="true">A¹</span> Nota al pie
      </button>
      <button type="button" disabled={loading} className="note-tool" onClick={() => insert("editorialNote")}>
        Nota editorial
      </button>
      {target && <NoteDialog target={target} done={done} />}
    </>
  );
}

function NoteDialog({ target, done }: { target: Target; done: (body?: Node | null) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const mount = useRef<HTMLDivElement>(null);
  const composer = useRef<EditorView | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [active, setActive] = useState<string[]>([]);
  const { view, existing, kind, number } = target;
  const footnote = kind === "footnote";
  const name = footnote ? "nota al pie" : "nota editorial";
  const selected =
    !existing &&
    footnote &&
    view.state.doc.textBetween(view.state.selection.from, view.state.selection.to, " ").trim();

  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    const { schema } = view.state;
    const doc = existing
      ? noteBody(existing)
      : schema.topNodeType.create(null, schema.nodes.paragraph.create());
    // Independent history keeps cancelled changes out of the article.
    const editor = new EditorView(mount.current, {
      state: EditorState.create({
        doc,
        selection: TextSelection.atEnd(doc),
        plugins: [
          history(),
          keymap({
            "Mod-b": toggleMark(schema.marks.strong),
            "Mod-i": toggleMark(schema.marks.emphasis),
            "Mod-z": undo,
            "Mod-y": redo,
            "Mod-Shift-z": redo,
            Enter: (state, dispatch) => {
              dispatch?.(state.tr.replaceSelectionWith(schema.nodes.hardbreak.create()));
              return true;
            },
          }),
          keymap(baseKeymap),
        ],
      }),
      attributes: { role: "textbox", "aria-label": "Texto de la nota", "aria-multiline": "true" },
      handlePaste(editor, event) {
        const text = event.clipboardData?.getData("text/plain");
        if (text) editor.dispatch(editor.state.tr.insertText(text.replace(/\s*\r?\n\s*/g, " ")));
        return true;
      },
      handleDrop: () => true,
      dispatchTransaction(this: EditorView, tr) {
        const state = this.state.apply(tr);
        this.updateState(state);
        const { from, to, $from, empty } = state.selection;
        setActive(
          ["strong", "emphasis", "link"].filter((mark) =>
            empty
              ? schema.marks[mark].isInSet(state.storedMarks ?? $from.marks())
              : state.doc.rangeHasMark(from, to, schema.marks[mark]),
          ),
        );
        setError("");
      },
    });
    composer.current = editor;
    editor.focus();
    return () => {
      editor.destroy();
      modal.close();
    };
  }, [existing, view]);

  function toggle(mark: string) {
    const editor = composer.current!;
    const { state } = editor;
    if (mark === "link" && !active.includes("link")) {
      setLink("");
      return;
    }
    const type = state.schema.marks[mark];
    const { $from, empty } = state.selection;
    if (mark === "link" && empty) {
      const link = type.isInSet($from.marks());
      if (link) editor.dispatch(state.tr.removeMark($from.start(), $from.end(), link));
    } else {
      toggleMark(type)(state, editor.dispatch);
    }
    editor.focus();
  }

  function applyLink() {
    const editor = composer.current!;
    const { state } = editor;
    const href = link?.trim() ?? "";
    if (!/^https?:\/\//i.test(href) || !URL.canParse(href)) {
      setError("Escribe una dirección válida que comience con https:// o http://.");
      return;
    }
    const mark = state.schema.marks.link.create({ href });
    const { from, to, empty } = state.selection;
    editor.dispatch(
      empty
        ? state.tr.replaceSelectionWith(state.schema.text(href, [mark]), false)
        : state.tr.addMark(from, to, mark),
    );
    setLink(null);
    editor.focus();
  }

  function submit() {
    const doc = composer.current!.state.doc;
    if (!doc.textContent.trim()) {
      setError("Escribe el texto de la nota.");
      composer.current!.focus();
      return;
    }
    done(doc);
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="note-title"
      className="note-dialog"
      onCancel={(e) => {
        e.preventDefault();
        done();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && link === null) {
          e.preventDefault();
          submit();
        }
      }}
    >
      <h2 id="note-title" className="text-lg font-semibold text-stone-900">
        {existing ? "Editar" : "Insertar"} {name} {number}
      </h2>
      <p className="mt-1 mb-4 text-sm text-stone-600">
        {footnote
          ? "Se numerará automáticamente y aparecerá al final del texto."
          : "Aparecerá sin número en un bloque independiente" +
            (existing ? "." : ", después del párrafo actual.")}
      </p>
      {selected && <p className="mb-3 truncate text-sm text-stone-600">Referencia: «{selected}»</p>}
      <div className="rounded-lg border border-stone-300 focus-within:ring-2 focus-within:ring-stone-300">
        <div className="flex gap-1 border-b border-stone-200 bg-stone-50 rounded-t-lg p-1">
          {(["strong", "emphasis", "link"] as const).map((mark) => (
            <button
              type="button"
              key={mark}
              disabled={link !== null}
              className="note-tool"
              aria-pressed={active.includes(mark)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => toggle(mark)}
            >
              {mark === "strong" ? (
                <b>Negrita</b>
              ) : mark === "emphasis" ? (
                <i>Cursiva</i>
              ) : active.includes("link") ? (
                "Quitar enlace"
              ) : (
                "Enlace"
              )}
            </button>
          ))}
        </div>
        <div ref={mount} className="note-composer" />
      </div>
      {link !== null && (
        <div className="flex gap-2 items-center mt-3">
          <input
            autoFocus
            type="url"
            aria-label="Dirección del enlace"
            placeholder="https://"
            className="min-w-0 flex-1 px-2 py-1.5 border border-stone-300 rounded"
            value={link}
            onChange={(e) => setLink(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                applyLink();
              }
            }}
          />
          <button className="note-tool" onClick={applyLink}>
            Aplicar
          </button>
          <button
            className="note-tool"
            onClick={() => {
              setLink(null);
              setError("");
              composer.current?.focus();
            }}
          >
            Omitir
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-700">
          {error}
        </p>
      )}
      <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
        {existing && (
          <button type="button" className="mr-auto px-2 py-2 text-red-700" onClick={() => done(null)}>
            Eliminar nota
          </button>
        )}
        <button type="button" className="px-3 py-2 text-stone-600" onClick={() => done()}>
          Cancelar
        </button>
        <button
          type="button"
          disabled={link !== null}
          className="px-4 py-2 font-medium rounded-md bg-stone-800 text-white disabled:opacity-50"
          onClick={submit}
        >
          {existing ? "Guardar cambios" : "Insertar nota"}
        </button>
      </div>
    </dialog>
  );
}
