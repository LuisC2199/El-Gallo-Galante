import { unified } from "unified";
import parse from "remark-parse";
import gfm from "remark-gfm";
import smartypants from "remark-smartypants";
import rehype from "remark-rehype";
import raw from "rehype-raw";
import stringify from "rehype-stringify";
import { noteLabels, remarkAlignPublic } from "./remark-align-public.mjs";

// Match Astro's Markdown transforms, without its build-time asset pipeline.
const preview = unified()
  .use(parse)
  .use(gfm)
  .use(smartypants)
  .use(remarkAlignPublic)
  .use(rehype, { allowDangerousHtml: true, ...noteLabels })
  .use(raw)
  .use(stringify);

export function renderPreview(body: string) {
  return String(preview.processSync(body));
}
