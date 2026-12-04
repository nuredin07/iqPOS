// Menu option parsing shared by the QR API and the staff order check (same format as src/store.ts groupsOf):
//   "Size*: Small 0, Large 40\nMilk: Oat 30"   (* = required, + = several can be picked)

export type OptionGroup = { name: string; required: boolean; multi: boolean; opts: { name: string; price: number }[] };

export function groupsOf(mods: string | null | undefined): OptionGroup[] {
  return (mods || "").split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
    const [head, rest = ""] = l.split(":");
    return {
      name: head.replace(/[*+]/g, "").trim(),
      required: head.includes("*"),
      multi: head.includes("+"),
      opts: rest.split(",").map((o) => o.trim()).filter(Boolean).map((o) => {
        const m = o.match(/^(.*?)\s+(-?\d+)$/);
        return m ? { name: m[1], price: +m[2] } : { name: o, price: 0 };
      }),
    };
  }).filter((g) => g.name && g.opts.length);
}

/**
 * Unit price of a product with the chosen options, looked up by option name ("Large, Oat").
 * Options that no longer exist on the product add nothing.
 */
export function unitPrice(basePrice: number, mods: string | null | undefined, chosen: string | null | undefined) {
  const groups = groupsOf(mods);
  const names = (chosen || "").split(",").map((s) => s.trim()).filter(Boolean);
  let extra = 0;
  for (const n of names) {
    for (const g of groups) {
      const o = g.opts.find((x) => x.name === n);
      if (o) { extra += o.price; break; }
    }
  }
  return Math.round((basePrice + extra) * 100) / 100;
}
