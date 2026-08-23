import Image from "@tiptap/extension-image";
import { ReactNodeViewRenderer } from "@tiptap/react";
import ImageBlockView from "./ImageBlockView";
import { parseOptionalBlockWidth } from "./blockWidth";

export const ResizableImage = Image.extend({
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      ...this.parent?.(),
      width: {
        default: null,
        parseHTML: (element) => parseOptionalBlockWidth(element.getAttribute("data-width")),
        renderHTML: (attributes) => {
          const width = parseOptionalBlockWidth(attributes.width);
          return width == null ? {} : { "data-width": String(width) };
        },
      },
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(ImageBlockView);
  },
});
