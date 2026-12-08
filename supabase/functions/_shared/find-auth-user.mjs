// Find a Supabase auth user by email across every page of users.
// listUsers returns at most `perPage` users per call, so checking only the
// first page misses accounts once a project has more users than that.
export async function findAuthUserByEmail(admin, email, perPage = 1000) {
  const target = String(email || "").trim().toLowerCase();
  if (!target) return null;
  for (let page = 1; ; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage });
    if (error) throw error;
    const users = data?.users || [];
    const match = users.find((user) => user.email?.toLowerCase() === target);
    if (match) return match;
    if (users.length < perPage) return null;
  }
}
