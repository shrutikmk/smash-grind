import { Extension } from "@tiptap/core";
import type { ChainedCommands } from "@tiptap/core";
import { Plugin, TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

type TableCommand = "addRowBefore" | "addRowAfter" | "addColumnBefore" | "addColumnAfter" | "deleteRow" | "deleteColumn";

const EDGES = [
  { side: "top", glyph: "+", label: "Add a row under the title" },
  { side: "right", glyph: "+", label: "Add a column on the right" },
  { side: "bottom", glyph: "−", label: "Remove the bottom row" },
  { side: "left", glyph: "−", label: "Remove the left column" },
] as const;

const INJECT = [
  { side: "top", label: "Insert row above" },
  { side: "right", label: "Insert column right" },
  { side: "bottom", label: "Insert row below" },
  { side: "left", label: "Insert column left" },
] as const;

const MENU_ITEMS = [
  { action: "addRowBefore", label: "Insert row above" },
  { action: "addRowAfter", label: "Insert row below" },
  { action: "addColumnBefore", label: "Insert column left" },
  { action: "addColumnAfter", label: "Insert column right" },
  { action: "deleteRow", label: "Delete row", danger: true, sep: true },
  { action: "deleteColumn", label: "Delete column", danger: true },
] as const;

function cursorInCell(view: EditorView, cell: HTMLTableCellElement): number | null {
  const pos = view.posAtDOM(cell, 0);
  if (pos < 0) return null;
  const next = Math.min(pos + 1, view.state.doc.content.size);
  return TextSelection.near(view.state.doc.resolve(next), 1).from;
}

function applyCommand(chain: ChainedCommands, command: TableCommand) {
  if (command === "addRowBefore") chain.addRowBefore();
  else if (command === "addRowAfter") chain.addRowAfter();
  else if (command === "addColumnBefore") chain.addColumnBefore();
  else if (command === "addColumnAfter") chain.addColumnAfter();
  else if (command === "deleteRow") chain.deleteRow();
  else chain.deleteColumn();
}

function runOnCell(
  editor: { chain: () => ChainedCommands },
  view: EditorView,
  cell: HTMLTableCellElement,
  command: TableCommand,
) {
  const from = cursorInCell(view, cell);
  if (from == null) return;
  const chain = editor.chain().focus().setTextSelection(from);
  applyCommand(chain, command);
  chain.run();
}

function ensureChrome(wrapper: HTMLElement) {
  if (wrapper.querySelector(":scope > .table-edge")) return;
  for (const edge of EDGES) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `table-edge table-edge--${edge.side}`;
    button.dataset.edge = edge.side;
    button.textContent = edge.glyph;
    button.title = edge.label;
    button.setAttribute("aria-label", edge.label);
    button.tabIndex = -1;
    wrapper.appendChild(button);
  }
  const inject = document.createElement("div");
  inject.className = "table-inject";
  inject.contentEditable = "false";
  for (const item of INJECT) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `table-inject__btn table-inject__btn--${item.side}`;
    button.dataset.side = item.side;
    button.textContent = "+";
    button.title = item.label;
    button.setAttribute("aria-label", item.label);
    button.tabIndex = -1;
    inject.appendChild(button);
  }
  wrapper.appendChild(inject);
}

function updateEdges(wrapper: HTMLElement) {
  const table = wrapper.querySelector("table");
  const rows = table?.rows.length ?? 0;
  const cols = table?.rows[0]?.cells.length ?? 0;
  const left = wrapper.querySelector<HTMLButtonElement>(".table-edge--left");
  const bottom = wrapper.querySelector<HTMLButtonElement>(".table-edge--bottom");
  if (left) {
    left.disabled = cols <= 1;
    left.title = cols <= 1 ? "Can't remove the last column" : "Remove the left column";
  }
  if (bottom) {
    bottom.disabled = rows <= 1;
    bottom.title = rows <= 1 ? "Can't remove the last row" : "Remove the bottom row";
  }
}

function placeInject(wrapper: HTMLElement, cell: HTMLTableCellElement) {
  const inject = wrapper.querySelector<HTMLElement>(":scope > .table-inject");
  const table = wrapper.querySelector("table");
  if (!inject || !table) return;
  const wrap = wrapper.getBoundingClientRect();
  const rect = cell.getBoundingClientRect();
  const bounds = table.getBoundingClientRect();
  const pad = 8;
  const left = (rect.left <= bounds.left + 1 ? rect.left + pad : rect.left) - wrap.left;
  const right = (rect.right >= bounds.right - 1 ? rect.right - pad : rect.right) - wrap.left;
  const top = (rect.top <= bounds.top + 1 ? rect.top + pad : rect.top) - wrap.top;
  const bottom = (rect.bottom >= bounds.bottom - 1 ? rect.bottom - pad : rect.bottom) - wrap.top;
  const midX = rect.left + rect.width / 2 - wrap.left;
  const midY = rect.top + rect.height / 2 - wrap.top;
  const spots: Record<string, [number, number]> = {
    top: [midX, top],
    right: [right, midY],
    bottom: [midX, bottom],
    left: [left, midY],
  };
  inject.querySelectorAll<HTMLButtonElement>(".table-inject__btn").forEach((button) => {
    const spot = spots[button.dataset.side ?? ""];
    if (!spot) return;
    button.style.left = `${spot[0]}px`;
    button.style.top = `${spot[1]}px`;
  });
  inject.classList.add("is-on");
}

function hideInject(wrapper: HTMLElement) {
  wrapper.querySelector(":scope > .table-inject")?.classList.remove("is-on");
}

function edgeCell(wrapper: HTMLElement, side: string): HTMLTableCellElement | null {
  const table = wrapper.querySelector("table");
  if (!table || !table.rows.length) return null;
  if (side === "top" || side === "left") return table.rows[0].cells[0] ?? null;
  if (side === "right") return table.rows[0].cells[table.rows[0].cells.length - 1] ?? null;
  return table.rows[table.rows.length - 1].cells[0] ?? null;
}

function edgeCommand(side: string): TableCommand {
  if (side === "top") return "addRowAfter";
  if (side === "right") return "addColumnAfter";
  if (side === "bottom") return "deleteRow";
  return "deleteColumn";
}

function injectCommand(side: string): TableCommand {
  if (side === "top") return "addRowBefore";
  if (side === "bottom") return "addRowAfter";
  if (side === "left") return "addColumnBefore";
  return "addColumnAfter";
}

/** Border bars, hover insert handles, and a cell menu for notes tables. */
export const TableChrome = Extension.create({
  name: "tableChrome",

  addProseMirrorPlugins() {
    const editor = this.editor;
    const hovered = new WeakMap<HTMLElement, HTMLTableCellElement>();
    let pointerX = -1;
    let pointerY = -1;
    let menu: HTMLDivElement | null = null;
    let menuCell: HTMLTableCellElement | null = null;
    let listenOutside = false;
    let outsideTicket = 0;

    const closeMenu = () => {
      outsideTicket += 1;
      menuCell = null;
      if (!menu) return;
      menu.hidden = true;
      if (listenOutside) {
        document.removeEventListener("pointerdown", onDocPointerDown, true);
        document.removeEventListener("keydown", onMenuKey);
        document.removeEventListener("scroll", closeMenu, true);
        listenOutside = false;
      }
    };

    const onDocPointerDown = (event: PointerEvent) => {
      if (menu?.contains(event.target as Node)) return;
      closeMenu();
    };

    const onMenuKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeMenu();
    };

    const openMenu = (cell: HTMLTableCellElement, x: number, y: number) => {
      if (!menu) return;
      menuCell = cell;
      const table = cell.closest("table");
      const rows = table?.rows.length ?? 0;
      const cols = table?.rows[0]?.cells.length ?? 0;
      menu.querySelectorAll<HTMLButtonElement>("button").forEach((button) => {
        const action = button.dataset.action;
        const blocked = (action === "deleteRow" && rows <= 1) || (action === "deleteColumn" && cols <= 1);
        button.disabled = blocked;
        if (action === "deleteRow") button.title = blocked ? "Can't remove the last row" : "Delete row";
        if (action === "deleteColumn") button.title = blocked ? "Can't remove the last column" : "Delete column";
      });
      menu.hidden = false;
      menu.style.left = `${x}px`;
      menu.style.top = `${y}px`;
      const rect = menu.getBoundingClientRect();
      const left = rect.right > window.innerWidth - 8 ? Math.max(8, x - rect.width) : x;
      const top = rect.bottom > window.innerHeight - 8 ? Math.max(8, y - rect.height) : y;
      menu.style.left = `${left}px`;
      menu.style.top = `${top}px`;
      const ticket = ++outsideTicket;
      if (!listenOutside) {
        // The opening click follows contextmenu. Wait so it does not immediately dismiss the menu.
        window.setTimeout(() => {
          if (ticket !== outsideTicket || !menu || menu.hidden || listenOutside) return;
          document.addEventListener("pointerdown", onDocPointerDown, true);
          document.addEventListener("keydown", onMenuKey);
          document.addEventListener("scroll", closeMenu, true);
          listenOutside = true;
        }, 0);
      }
    };

    const ensureMenu = () => {
      if (menu) return menu;
      menu = document.createElement("div");
      menu.className = "table-menu";
      menu.hidden = true;
      menu.contentEditable = "false";
      for (const item of MENU_ITEMS) {
        if ("sep" in item && item.sep) {
          const sep = document.createElement("div");
          sep.className = "table-menu__sep";
          menu.appendChild(sep);
        }
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.action = item.action;
        button.textContent = item.label;
        if ("danger" in item && item.danger) button.classList.add("is-danger");
        menu.appendChild(button);
      }
      menu.addEventListener("mousedown", (event) => event.preventDefault());
      menu.addEventListener("click", (event) => {
        const button = (event.target as HTMLElement).closest("button");
        const cell = menuCell;
        if (!button || button.disabled || !cell) return;
        event.preventDefault();
        const action = button.dataset.action as TableCommand;
        closeMenu();
        runOnCell(editor, editor.view, cell, action);
      });
      document.body.appendChild(menu);
      return menu;
    };

    return [
      new Plugin({
        view(view) {
          ensureMenu();
          let frame = 0;
          const observed = new Set<Element>();
          const observer = new ResizeObserver(() => schedule());

          const sync = () => {
            if ((view as EditorView & { isDestroyed?: boolean }).isDestroyed) return;
            const wrappers = [...view.dom.querySelectorAll<HTMLElement>(".tableWrapper")];
            if (!view.editable) {
              wrappers.forEach((wrapper) => {
                wrapper.querySelectorAll(":scope > .table-edge, :scope > .table-inject").forEach((node) => node.remove());
              });
              closeMenu();
              return;
            }
            wrappers.forEach((wrapper) => {
              ensureChrome(wrapper);
              updateEdges(wrapper);
              if (!observed.has(wrapper)) {
                observer.observe(wrapper);
                observed.add(wrapper);
              }
            });
            refreshHover();
          };

          const refreshHover = () => {
            if (pointerX < 0) return;
            const under = document.elementFromPoint(pointerX, pointerY) as HTMLElement | null;
            if (!under) return;
            const injectHit = under.closest(".table-inject");
            if (injectHit) {
              const wrapper = injectHit.closest<HTMLElement>(".tableWrapper");
              const cell = wrapper ? hovered.get(wrapper) : undefined;
              if (wrapper && cell?.isConnected) placeInject(wrapper, cell);
              return;
            }
            view.dom.querySelectorAll<HTMLElement>(".table-inject.is-on").forEach((node) => {
              const wrapper = node.closest<HTMLElement>(".tableWrapper");
              if (wrapper && !wrapper.contains(under)) node.classList.remove("is-on");
            });
            const cell = under.closest("td, th");
            const wrapper = cell?.closest<HTMLElement>(".tableWrapper");
            if (!cell || !wrapper || !view.dom.contains(wrapper)) return;
            hovered.set(wrapper, cell);
            placeInject(wrapper, cell);
          };

          const schedule = () => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(sync);
          };

          const onPointer = (event: PointerEvent) => {
            pointerX = event.clientX;
            pointerY = event.clientY;
            refreshHover();
          };

          const onLeave = (event: PointerEvent) => {
            const next = event.relatedTarget as Node | null;
            if (next && view.dom.contains(next)) return;
            pointerX = -1;
            pointerY = -1;
            view.dom.querySelectorAll(".table-inject.is-on").forEach((node) => node.classList.remove("is-on"));
          };

          const onMouseDown = (event: MouseEvent) => {
            const target = event.target as HTMLElement;
            if (!target.closest(".table-edge, .table-inject__btn")) return;
            event.preventDefault();
            event.stopPropagation();
          };

          const onClick = (event: MouseEvent) => {
            const target = event.target as HTMLElement;
            const edge = target.closest<HTMLButtonElement>(".table-edge");
            if (edge) {
              event.preventDefault();
              event.stopPropagation();
              if (edge.disabled) return;
              const wrapper = edge.closest<HTMLElement>(".tableWrapper");
              const cell = wrapper ? edgeCell(wrapper, edge.dataset.edge ?? "") : null;
              if (!cell) return;
              runOnCell(editor, view, cell, edgeCommand(edge.dataset.edge ?? ""));
              return;
            }
            const handle = target.closest<HTMLButtonElement>(".table-inject__btn");
            if (handle) {
              event.preventDefault();
              event.stopPropagation();
              const wrapper = handle.closest<HTMLElement>(".tableWrapper");
              const cell = wrapper ? hovered.get(wrapper) : undefined;
              if (!cell?.isConnected) return;
              runOnCell(editor, view, cell, injectCommand(handle.dataset.side ?? ""));
              return;
            }
            if (event.ctrlKey && !event.metaKey && event.button === 0) openFromCell(event);
          };

          const openFromCell = (event: MouseEvent) => {
            if (!view.editable) return;
            const target = event.target as HTMLElement;
            if (target.closest(".table-edge, .table-inject, .table-menu")) return;
            const cell = target.closest("td, th");
            if (!cell || !view.dom.contains(cell)) return;
            event.preventDefault();
            event.stopPropagation();
            openMenu(cell, event.clientX, event.clientY);
          };

          view.dom.addEventListener("pointermove", onPointer);
          view.dom.addEventListener("pointerleave", onLeave);
          view.dom.addEventListener("mousedown", onMouseDown, true);
          view.dom.addEventListener("click", onClick);
          view.dom.addEventListener("contextmenu", openFromCell);
          observer.observe(view.dom);
          sync();
          schedule();

          return {
            update: schedule,
            destroy() {
              cancelAnimationFrame(frame);
              observer.disconnect();
              view.dom.removeEventListener("pointermove", onPointer);
              view.dom.removeEventListener("pointerleave", onLeave);
              view.dom.removeEventListener("mousedown", onMouseDown, true);
              view.dom.removeEventListener("click", onClick);
              view.dom.removeEventListener("contextmenu", openFromCell);
              closeMenu();
              menu?.remove();
              menu = null;
            },
          };
        },
      }),
    ];
  },
});
