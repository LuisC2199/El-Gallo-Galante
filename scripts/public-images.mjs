import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import rehypeRaw from "rehype-raw";
import { visit } from "unist-util-visit";

async function variants(sharp, file, widths, files) {
  const input = await readFile(file);
  const hash = createHash("sha256").update(input).digest("hex").slice(0, 20);
  const meta = await sharp(input).metadata();
  if (meta.pages > 1) return;
  const { width, height } = meta.autoOrient;
  const srcset = [];
  for (const w of new Set(widths.map(w => Math.min(w, width)))) {
    const key = `${hash}-${w}.webp`;
    if (!files.has(key)) {
      const data = await sharp(input).rotate().resize(w).webp({ quality: 84 }).toBuffer();
      if (data.length >= input.length) continue;
      files.set(key, data);
    }
    srcset.push(`/_images/${key} ${w}w`);
  }
  if (srcset.length) return { width, height, srcset: srcset.join(", ") };
}

// Parse the editor's HTML figures as well as Markdown image nodes.
function responsiveImages(images) {
  return () => (tree) => {
    visit(tree, { type: "element", tagName: "img" }, ({ properties }) => {
      const image = images[properties.src];
      if (!image || properties.srcSet) return;
      properties.srcSet = image.srcset;
      properties.sizes ??= "(min-width: 720px) 672px, calc(100vw - 48px)";
      properties.width ??= image.width;
      properties.height ??= image.height;
      properties.loading ??= "lazy";
    });
  };
}

// Public URLs come from the editor, so they aren't Astro image imports. Keep
// each original as the fallback and share derivatives across identical uploads.
export function publicImages() {
  const files = new Map();
  const images = {};
  return {
    name: "public-images",
    hooks: {
      "astro:config:setup": async ({ command, config, updateConfig, logger }) => {
        if (command !== "build") {
          updateConfig({ vite: { define: { __PUBLIC_IMAGES__: "{}" } } });
          return;
        }

        const { default: sharp } = await import("sharp");
        for (const folder of ["posts", "authors", "covers"]) {
          const dir = new URL(folder + "/", config.publicDir);
          const widths = folder === "authors" ? [400] : [720, 1200, 1800];
          for (const name of await readdir(dir)) {
            if (!/\.(jpg|jpeg|png|webp)$/i.test(name)) continue;
            const file = new URL(encodeURIComponent(name), dir);
            if ((await stat(file)).size < 96 * 1024) continue;
            const src = `/${folder}/${name}`;
            try {
              const image = await variants(sharp, file, widths, files);
              if (image) images[src] = image;
            } catch (error) {
              // An unsupported editor upload should not block publication.
              logger.warn(`Serving original ${src}: ${error.message}`);
            }
          }
        }

        updateConfig({
          vite: { define: { __PUBLIC_IMAGES__: JSON.stringify(images) } },
          markdown: { rehypePlugins: [rehypeRaw, responsiveImages(images)] },
        });
      },
      "astro:build:done": async ({ dir }) => {
        const out = new URL("_images/", dir);
        await mkdir(out, { recursive: true });
        for (const [name, data] of files) await writeFile(new URL(name, out), data);
      },
    },
  };
}
