import { defineCollection, reference } from "astro:content";
import { authorSchema, contactSchema, issueSchema, postSchema, preambleSchema } from "../lib/content-schema";

export const collections = {
  posts: defineCollection({ type: "content", schema: postSchema(reference("authors")) }),
  authors: defineCollection({ type: "content", schema: authorSchema }),
  issues: defineCollection({ type: "content", schema: issueSchema }),
  preamble: defineCollection({ type: "content", schema: preambleSchema }),
  contact: defineCollection({ type: "content", schema: contactSchema }),
};
