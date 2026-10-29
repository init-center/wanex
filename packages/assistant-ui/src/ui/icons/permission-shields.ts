import Shield01Icon from "@hugeicons/core-free-icons/Shield01Icon";

// Wanex adaptations of the MIT Hugeicons Shield01 outline. All three permission
// modes share one silhouette with a centered symbol, approved at 15–16px.
// The eye uses one round pupil; the pencil has a short cap division for clarity.
export const shieldEyeShape = [
  ...Shield01Icon,
  ["path", { d: "M6.5 11.5C7.9 9.3 9.6 8.2 12 8.2C14.4 8.2 16.1 9.3 17.5 11.5C16.1 13.7 14.4 14.8 12 14.8C9.6 14.8 7.9 13.7 6.5 11.5Z", stroke: "currentColor", strokeLinecap: "round", strokeLinejoin: "round", key: "eye" }],
  ["path", { d: "M12 11.5h.01", stroke: "currentColor", strokeLinecap: "round", key: "pupil" }],
] as const;

export const shieldPencilShape = [
  ...Shield01Icon,
  ["path", { d: "M8 15.5L8.6 12.5L13.8 7.3C14.4 6.7 15.2 6.7 15.8 7.3L16.2 7.7C16.8 8.3 16.8 9.1 16.2 9.7L11 14.9L8 15.5ZM13 8.1L15.4 10.5", stroke: "currentColor", strokeLinecap: "round", strokeLinejoin: "round", key: "pencil" }],
] as const;

export const shieldAlertShape = [
  ...Shield01Icon,
  ["path", { d: "M12 7.5V11.9M12 15.1h.01", stroke: "currentColor", strokeLinecap: "round", strokeLinejoin: "round", key: "alert" }],
] as const;
