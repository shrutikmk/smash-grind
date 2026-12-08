import { Extension, InputRule } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

const ARROW = "→";
const SOURCE = "-->";
const MORPH_MS = 320;

const arrowMorphKey = new PluginKey<DecorationSet>("arrowMorph");

type MorphAdd = { pos: number; id: number; fromW: number; toW: number };
type MorphMeta = { add?: MorphAdd; clear?: number };

let morphSeq = 0;

function textWidth(view: EditorView, pos: number, sample: string): number {
  const dom = view.domAtPos(Math.max(pos, 1));
  const el = (dom.node.nodeType === Node.ELEMENT_NODE ? dom.node : dom.node.parentElement) as HTMLElement | null;
  if (!el) return 0;
  const source = getComputedStyle(el);
  const probe = document.createElement("span");
  probe.textContent = sample;
  probe.style.cssText = "position:absolute;left:-9999px;top:0;visibility:hidden;white-space:pre;pointer-events:none";
  probe.style.font = source.font;
  probe.style.fontFamily = source.fontFamily;
  probe.style.fontSize = source.fontSize;
  probe.style.fontWeight = source.fontWeight;
  probe.style.fontStyle = source.fontStyle;
  probe.style.letterSpacing = source.letterSpacing;
  document.body.appendChild(probe);
  const width = probe.getBoundingClientRect().width;
  probe.remove();
  return width;
}

/** Typing --> replaces those characters with →, easing the width across. */
export const ArrowType = Extension.create({
  name: "arrowType",

  addInputRules() {
    return [
      new InputRule({
        find: /-->$/,
        handler: ({ state, range }) => {
          const fromW = textWidth(this.editor.view, range.from, SOURCE);
          const toW = textWidth(this.editor.view, range.from, ARROW);
          const id = (morphSeq += 1);
          state.tr.insertText(ARROW, range.from, range.to);
          state.tr.setMeta(arrowMorphKey, { add: { pos: range.from, id, fromW, toW } } satisfies MorphMeta);
          const editor = this.editor;
          window.setTimeout(() => {
            if (editor.isDestroyed) return;
            editor.view.dispatch(
              editor.view.state.tr.setMeta(arrowMorphKey, { clear: id } satisfies MorphMeta).setMeta("addToHistory", false),
            );
          }, MORPH_MS);
        },
      }),
    ];
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: arrowMorphKey,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, set) {
            set = set.map(tr.mapping, tr.doc);
            const meta = tr.getMeta(arrowMorphKey) as MorphMeta | undefined;
            if (meta?.add) {
              const pos = tr.mapping.map(meta.add.pos, -1);
              const next = pos + ARROW.length;
              if (next <= tr.doc.content.size && tr.doc.textBetween(pos, next) === ARROW) {
                const fromW = Math.max(meta.add.fromW, meta.add.toW, 1);
                const toW = Math.max(meta.add.toW, 1);
                set = set.add(tr.doc, [
                  Decoration.inline(
                    pos,
                    next,
                    {
                      class: "note-arrow-morph",
                      style: `--arrow-from:${fromW.toFixed(2)}px;--arrow-to:${toW.toFixed(2)}px`,
                    },
                    { id: meta.add.id },
                  ),
                ]);
              }
            }
            if (meta?.clear != null) {
              set = set.remove(set.find(0, tr.doc.content.size, (spec) => spec.id === meta.clear));
            }
            return set;
          },
        },
        props: {
          decorations(state) {
            return arrowMorphKey.getState(state) ?? DecorationSet.empty;
          },
        },
      }),
    ];
  },
});
