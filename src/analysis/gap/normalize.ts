export function stripAccents(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "");
}

export function normalizeLabel(value: string): string {
  return stripAccents(value)
    .replace(/&/g, "")
    .replace(/[_./\\]+/g, " ")
    .replace(/[^A-Za-z0-9+ ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function tokensOf(value: string): string[] {
  return normalizeLabel(value)
    .split(" ")
    .filter((token) => token.length >= 3);
}

export function slugify(value: string): string {
  const slug = normalizeLabel(value).replace(/\s+/g, "-").replace(/-+/g, "-");
  return slug.slice(0, 80) || "screen";
}

export function jaccard(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const left = new Set(a);
  const right = new Set(b);
  let inter = 0;
  for (const token of left) if (right.has(token)) inter += 1;
  return inter / new Set([...left, ...right]).size;
}
