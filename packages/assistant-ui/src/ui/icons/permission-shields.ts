const shieldOutline = [["path", { d: "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z", key: "shield" }]] as const;

// Approved Lunar shield silhouette. All three permission
// modes share one silhouette with a centered symbol, approved at 15–16px.
// The eye uses one round pupil; the pencil has a short cap division for clarity.
export const shieldEyeShape = [
  ...shieldOutline,
  ["path", { d: "M7.7 11.6c1.2-1.9 2.6-2.8 4.3-2.8s3.1.9 4.3 2.8c-1.2 1.9-2.6 2.8-4.3 2.8s-3.1-.9-4.3-2.8z", key: "eye" }],
  ["path", { d: "M12 11.6h.01", key: "pupil" }],
] as const;

export const shieldPencilShape = [
  ...shieldOutline,
  ["path", { d: "M9 15.2l.5-2.7 4.3-4.3a1.25 1.25 0 0 1 1.8 0l.3.3a1.25 1.25 0 0 1 0 1.8l-4.3 4.3z", key: "pencil" }],
  ["path", { d: "M13.1 8.9l2.1 2.1", key: "cap" }],
] as const;

export const shieldAlertShape = [
  ...shieldOutline,
  ["path", { d: "M12 7.8v4.4", key: "alert" }],
  ["path", { d: "M12 15.4h.01", key: "dot" }],
] as const;
