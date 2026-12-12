// Pure helpers for global search. No imports, so node --test can load them.

/** Text that is safe inside a PostgREST or() filter: no commas, brackets or wildcards. */
export const cleanTerm = (q: string) => q.replace(/[%_,()*\\"':]/g, " ").replace(/\s+/g, " ").trim();
/** "9195550142" also finds "(919) 555-0142". */
export const digitsPattern = (q: string) => {
  const d = q.replace(/\D/g, "");
  return d.length >= 3 ? `%${d.split("").join("%")}%` : "";
};
