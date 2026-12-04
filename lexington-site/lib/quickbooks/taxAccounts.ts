// The tax the company keeps back and owes from the switch-over (Niko, 3 Dec 2026: "let's build them"), as the books
// hold it until it's paid: a supplier's withholding tax, the workers' tax and SSNIT kept back from their pay (with the
// company's own 13% SSNIT on it), and VAT. lib/quickbooks/feed.ts books to these accounts, found by name among the
// books' liability accounts or made the first time one is needed; a line on one isn't a cost (lib/quickbooks/history.ts).

export const TAX_KINDS = ["wht", "paye", "ssnit", "vat"] as const;
export type TaxKind = (typeof TAX_KINDS)[number];

/** QuickBooks takes an account's description up to this long (found on the practice company, 3 Dec 2026). */
export const MAX_ACCOUNT_DESCRIPTION = 100;

export const TAX_ACCOUNTS: Record<TaxKind, { name: string; also: readonly string[]; description: string }> = {
  wht: {
    name: "Withholding tax payable",
    also: ["wht payable", "withholding tax", "withholding taxes payable"],
    description: "Tax kept back from suppliers' payments, owed to GRA (from the site app).",
  },
  paye: {
    name: "PAYE payable",
    also: ["paye", "paye tax payable"],
    description: "Workers' tax kept back from their pay, owed to GRA (from the site app).",
  },
  ssnit: {
    name: "SSNIT payable",
    also: ["ssnit", "ssnit contributions payable"],
    description: "SSNIT kept back from pay, and the company's 13%, owed to SSNIT (from the site app).",
  },
  vat: {
    name: "VAT payable",
    also: [],
    description: "VAT, NHIL and GETFund paid to GRA (from the site app).",
  },
};

/** The books' account type for tax owed (and the only one looked at when finding one). */
export const TAX_ACCOUNT_TYPE = "Other Current Liability";

/** The books' account for a kind of tax owed: by its name (or a usual other name), among the liability accounts. */
export function findTaxAccount<T extends { name: string; type: string }>(kind: TaxKind, accounts: readonly T[]): T | null {
  const liabilities = accounts.filter((a) => a.type === TAX_ACCOUNT_TYPE);
  for (const wanted of [TAX_ACCOUNTS[kind].name, ...TAX_ACCOUNTS[kind].also].map((n) => n.toLowerCase())) {
    const hit = liabilities.find((a) => {
      const name = a.name.toLowerCase();
      return name === wanted || name.endsWith(`:${wanted}`);
    });
    if (hit) return hit;
  }
  return null;
}
