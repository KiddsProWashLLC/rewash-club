// Marks a phone or browser where someone from a company has signed in to
// ReWash Club. When they open one of their own estimate or invoice links on
// that device, even signed out, it doesn't count as the customer opening it
// and nobody gets an "opened" alert.
const KEY = "rewash:staff-device";

export function staffDeviceOrgs(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || "[]");
    return Array.isArray(list) ? list.filter((x) => typeof x === "string").slice(-10) : [];
  } catch {
    return [];
  }
}

export function markStaffDevice(organizationId?: string | null) {
  if (!organizationId) return;
  try {
    const list = staffDeviceOrgs().filter((id) => id !== organizationId);
    localStorage.setItem(KEY, JSON.stringify([...list, organizationId].slice(-10)));
  } catch {
    // private mode or storage off: the signed-in check still works
  }
}
