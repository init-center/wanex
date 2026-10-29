// Original Wanex geometry approved in the v4 icon prototype: a rounded face,
// two eyes and separate shoulders. Human participants retain the person symbol.
export const assistantShape = [
  ["path", { d: "M12 3.75C5.9 3.75 4 4.85 4 9.4C4 13.95 5.9 15.25 12 15.25C18.1 15.25 20 13.95 20 9.4C20 4.85 18.1 3.75 12 3.75Z", stroke: "currentColor", strokeLinecap: "round", strokeLinejoin: "round", key: "head" }],
  ["path", { d: "M8.75 8.25V10.25M15.25 8.25V10.25", stroke: "currentColor", strokeLinecap: "round", key: "eyes" }],
  ["path", { d: "M5 21C6.4 18.75 8.65 17.75 12 17.75C15.35 17.75 17.6 18.75 19 21", stroke: "currentColor", strokeLinecap: "round", key: "shoulders" }],
] as const;
