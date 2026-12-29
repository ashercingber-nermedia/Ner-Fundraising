// What we pass to Stripe when creating an organization's account, so its onboarding form starts filled in.
// The owner can still change any of it on Stripe's page.

// Reads "12 Main St, Lakewood, NJ 08701" (suite and country optional). Anything unclear is left for the owner to type.
export function parseUsAddress(value: unknown) {
  const parts = String(value ?? "").split(/[,\n]/).map((p) => p.trim()).filter(Boolean);
  if (/^(usa|us|united states)$/i.test(parts.at(-1) || "")) parts.pop();
  const end = /^([A-Za-z]{2})\s+(\d{5}(?:-\d{4})?)$/.exec(parts.pop() || "");
  const city = parts.pop();
  if (!end || !city || !parts.length) return undefined;
  const [line1, ...rest] = parts;
  return { line1, ...(rest.length ? { line2: rest.join(", ") } : {}), city, state: end[1].toUpperCase(), postal_code: end[2], country: "US" };
}

export function companyPrefill(org: { name?: string; legal_name?: string; address?: string; tax_id?: string }) {
  const address = parseUsAddress(org.address);
  const ein = String(org.tax_id ?? "").replace(/\D/g, "");
  return {
    name: org.legal_name || org.name,
    ...(address ? { address } : {}),
    ...(ein.length === 9 ? { tax_id: ein } : {}),
  };
}
