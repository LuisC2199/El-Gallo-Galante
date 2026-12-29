// ---------------------------------------------------------------------------
// remark-align-public – server-side companion to the admin block-style plugin
// ---------------------------------------------------------------------------
//
// PURPOSE
// ───────
// The Milkdown editor saves textAlign and lineSpacing using an inline prefix
// at the very start of a paragraph or heading's text content:
//
//   :::align-right:::*italic text*
//   :::align-center ls-relaxed:::Centered + relaxed spacing
//   :::ls-compact:::Compact-spaced, default alignment
//
// Grammar:  :::[TOKEN[ TOKEN]]:::
//   align tokens:   align-left | align-center | align-right | align-justify
//   spacing tokens: ls-compact | ls-normal  | ls-relaxed  | ls-loose
//
// When Astro's content pipeline renders post markdown for the public site
// those prefix strings appear verbatim in the output HTML without this plugin.
// This plugin strips them and attaches inline CSS (via data.hProperties.style)
// so rehype produces the correct element attributes.
//
// SCOPE
// ─────
// Only paragraphs and headings are processed (the only block types the editor
// schema carries block-style attrs on).
//
// LEGACY HTML
// ───────────
// Old-format `<p style="text-align:...">` blocks written by the v1 serializer
// are raw `html` mdast nodes passed through rehype-raw – no action needed.
//
// ROUND-TRIP GUARANTEE
// ─────────────────────
// Read-only from the file system.  Modifies the in-memory mdast only.
// Runs at Astro build time (SSG) and at runtime (SSR) for dynamic pages.
//
// FORMAT CONTRACT (must stay in sync with text-align-plugin.ts)
// ──────────────────────────────────────
//   BLOCK_PREFIX_RE = /^:::([^:]+):::/
//   Align token:     align-(left|center|right|justify)
//   Spacing token:   ls-(compact|normal|relaxed|loose)
//   Font-size token: fs-(9|10|11|14|16|18|24|30)
//   Indent token:    indent-(1|2|3|4)
//   "left", "normal", "12", and "0" are never serialized (default values).
// ---------------------------------------------------------------------------

const BLOCK_PREFIX_RE = /^:::([^:]+):::/;
const VALID_ALIGNS    = new Set(["left", "center", "right", "justify"]);

// Maps line-spacing token name → CSS line-height value.
// "normal" maps to "" (default) and is never serialized, but handle it
// gracefully if somehow encountered.
const LINE_SPACING_CSS = {
  compact: "1.2",
  normal:  "",
  relaxed: "1.75",
  loose:   "2.0",
};

// Maps fs-NNN token value → CSS font-size in rem.
// "12" (body default) is never serialized; this map covers only non-default sizes.
const FONT_SIZE_CSS = {
  "9":  "0.75rem",
  "10": "0.833rem",
  "11": "0.917rem",
  "14": "1.167rem",
  "16": "1.333rem",
  "18": "1.5rem",
  "24": "2rem",
  "30": "2.5rem",
};

const TEXT_INDENT_CSS = {
  "1": "2rem",
  "2": "4rem",
  "3": "6rem",
  "4": "8rem",
};

function stripTerminalHardBreakMarker(node) {
  const children = node.children;
  if (!children || children.length === 0) return;

  const last = children[children.length - 1];
  if (last?.type !== "text" || typeof last.value !== "string") return;

  // Backslash hard-break syntax only works when text continues on the next
  // line. Before a blank line or EOF it renders as a literal backslash, which
  // can happen when Shift+Enter is used at the end of a paragraph.
  const nextValue = last.value.replace(/[ \t]*\\$/, "");
  if (nextValue) {
    children[children.length - 1] = { ...last, value: nextValue };
  } else {
    children.pop();
  }
}

export const editorialPrefix = ":::nota-editorial:::";

export const noteLabels = {
  footnoteLabel: "Notas",
  footnoteBackLabel: (/** @type {number} */ index, /** @type {number} */ occurrence) =>
    `Volver a la referencia ${index + 1}${occurrence > 1 ? " (" + occurrence + ")" : ""}`,
};

export function remarkAlignPublic() {
  return function formatBlocks(tree) {
    if (!tree.children) return;

    for (const node of tree.children) {
      // Only paragraphs and headings carry block-style attrs.
      if (node.type !== "paragraph" && node.type !== "heading") {
        if (node.children) formatBlocks(node);
        continue;
      }

      const children = node.children;
      if (!children || children.length === 0) continue;

      let align = null;
      let ls    = null;
      let fs    = null;
      let indent = null;

      const first = children[0];
      if (node.type === "paragraph" && first.type === "text" && first.value.startsWith(editorialPrefix)) {
        first.value = first.value.slice(editorialPrefix.length);
        node.data = { ...node.data, hName: "aside", hProperties: {
          className: ["article-editorial-note"], ariaLabel: "Nota editorial",
        }};
        continue;
      }
      // The prefix is always a plain text node; a block starting with
      // emphasis/strong/link has no alignment prefix.
      if (first.type === "text") {
        const match = BLOCK_PREFIX_RE.exec(first.value);

        if (match) {
          // Parse space-separated tokens inside ::: :::
          const tokens = match[1].trim().split(/\s+/);

          for (const token of tokens) {
            if (token.startsWith("align-") && VALID_ALIGNS.has(token.slice(6))) {
              align = token.slice(6);
            } else if (token.startsWith("ls-") && token.slice(3) in LINE_SPACING_CSS) {
              ls = token.slice(3);
            } else if (token.startsWith("fs-") && token.slice(3) in FONT_SIZE_CSS) {
              fs = token.slice(3);
            } else if (token.startsWith("indent-") && token.slice(7) in TEXT_INDENT_CSS) {
              indent = token.slice(7);
            }
          }

          // Strip the prefix from the first text child.
          const remaining = first.value.slice(match[0].length);
          if (remaining === "") {
            children.splice(0, 1);
          } else {
            children[0] = { ...first, value: remaining };
          }
        }
      }

      stripTerminalHardBreakMarker(node);

      // Build CSS style string and attach via data.hProperties so rehype
      // adds it as an HTML attribute.  Inline style wins over any class-level
      // leading on the outer prose wrapper.
      const styles = [];
      if (align && align !== "left")                          styles.push(`text-align: ${align}`);
      if (ls && ls !== "normal" && LINE_SPACING_CSS[ls])      styles.push(`line-height: ${LINE_SPACING_CSS[ls]}`);
      if (fs && FONT_SIZE_CSS[fs])                            styles.push(`font-size: ${FONT_SIZE_CSS[fs]}`);
      if (indent && TEXT_INDENT_CSS[indent])                  styles.push(`margin-left: ${TEXT_INDENT_CSS[indent]}`);

      if (styles.length > 0) {
        node.data = node.data ?? {};
        node.data.hProperties = {
          ...(node.data.hProperties ?? {}),
          style: styles.join("; "),
        };
      }
    }
  };
}

