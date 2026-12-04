/** A cement grade is sold two ways — россыпью (навал) and в мешках — and each way is its own
 * product with its own stock and price («М400» and «М400 в мешках 50 кг»). */

const LATIN_TO_CYRILLIC: Record<string, string> = { M: "М", A: "А", B: "В", C: "С", E: "Е", H: "Н", K: "К", O: "О", P: "Р", T: "Т", X: "Х" };

export const isBagProduct = (name: string) => /мешк|\d\s*кг/i.test(name);

/** «М400 в мешках 50 кг» → «М400»; a Latin «M500» and a Cyrillic «М500» are one grade. */
export function gradeOf(name: string): string {
  return name
    .replace(/\s*(в\s+)?мешк.*$/i, "")
    .replace(/\s*(навал\S*|россып\S*)/gi, "")
    .replace(/[A-Za-z]/g, (ch) => LATIN_TO_CYRILLIC[ch] ?? ch)
    .trim();
}

/** Products grouped by grade, россыпь before мешки, grades in name order. */
export function byGrade<T extends { name: string }>(products: T[]): { grade: string; items: { product: T; bag: boolean }[] }[] {
  const groups = new Map<string, { product: T; bag: boolean }[]>();
  for (const product of products) {
    const grade = gradeOf(product.name);
    groups.set(grade, [...(groups.get(grade) ?? []), { product, bag: isBagProduct(product.name) }]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b, "ru"))
    .map(([grade, items]) => ({ grade, items: items.sort((x, y) => Number(x.bag) - Number(y.bag)) }));
}
