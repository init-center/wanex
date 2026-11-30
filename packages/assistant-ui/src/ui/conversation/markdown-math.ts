import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import type { ComponentProps } from "react";
import type Markdown from "react-markdown";

export type RemarkPluginList = NonNullable<ComponentProps<typeof Markdown>["remarkPlugins"]>;
export type RehypePluginList = NonNullable<ComponentProps<typeof Markdown>["rehypePlugins"]>;

export const mathRemarkPlugin: RemarkPluginList[number] = remarkMath;
export const mathRehypePlugin: RehypePluginList[number] = [
  rehypeKatex,
  {
    output: "mathml",
    trust: false,
    maxExpand: 1000,
    maxSize: 10,
    throwOnError: false,
    strict: "ignore",
  },
];
