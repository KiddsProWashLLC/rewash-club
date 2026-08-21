export const BUILT_IN_MEMBER_REWARDS = [
  "15% off during your birthday month",
  "20% off Christmas light services",
];

export function memberRewards(custom: unknown) {
  const items = Array.isArray(custom)
    ? custom.map((item) => String(item).trim()).filter(Boolean)
    : [];
  return [...new Set([...BUILT_IN_MEMBER_REWARDS, ...items])];
}
