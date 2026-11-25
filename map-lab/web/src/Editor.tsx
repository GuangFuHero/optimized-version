import { json } from "@codemirror/lang-json";
import { linter } from "@codemirror/lint";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { basicSetup } from "codemirror";
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import type { TextEdit } from "./layers.ts";
import { supportHints } from "./support.ts";

export interface EditorHandle {
  /** Replaces the whole text. */
  setText(text: string): void;
  /** Applies edits as one transaction, so a single undo reverts them. */
  applyEdits(edits: TextEdit[]): void;
  goToLine(line: number): void;
}

const supportLinter = linter(
  (view) =>
    supportHints(view.state.doc.toString()).map((hint) => ({ ...hint, severity: "warning" as const })),
  { delay: 300 },
);

export const Editor = forwardRef<EditorHandle, { onChange(text: string): void }>(function Editor({ onChange }, ref) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    const editor = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        extensions: [
          basicSetup,
          json(),
          supportLinter,
          EditorView.updateListener.of((update) => {
            if (update.docChanged) onChangeRef.current(update.state.doc.toString());
          }),
        ],
      }),
    });
    view.current = editor;
    return () => editor.destroy();
  }, []);

  useImperativeHandle(ref, () => ({
    setText(text) {
      const editor = view.current!;
      editor.dispatch({
        changes: { from: 0, to: editor.state.doc.length, insert: text },
        selection: { anchor: 0 },
        scrollIntoView: true,
      });
    },
    applyEdits(edits) {
      view.current!.dispatch({ changes: edits });
    },
    goToLine(line) {
      const editor = view.current!;
      const { from } = editor.state.doc.line(Math.min(line, editor.state.doc.lines));
      editor.dispatch({ selection: { anchor: from }, scrollIntoView: true });
      editor.focus();
    },
  }));

  return <div ref={host} className="editor" />;
});
