import { Lock } from "lucide-react";

// Ner Media turns the upgraded version on per organization (Plan on the owner page, give.nermediagroup.com/platform).
export const isUpgraded = (org) => org?.plan === "pro";
export const UPGRADE_PHONE = "732-503-2116";

// Shown at the top of an admin tab that only the upgraded version can use. The tab stays visible underneath.
export function UpgradeNote({ feature }) {
  return (
    <div className="rounded-xl border border-gold/40 bg-white p-4 md:p-5 flex gap-3 items-start shadow-sm">
      <Lock className="w-5 h-5 mt-0.5 shrink-0 text-gold" />
      <div className="text-brand">
        <p className="font-semibold">{feature} come with the upgraded version.</p>
        <p className="text-sm text-brand/75 mt-1">
          $200 for a campaign under $50,000, or $500 for a larger campaign. Call Ner Media at{" "}
          <a href={`tel:+1${UPGRADE_PHONE.replace(/-/g, "")}`} className="underline font-medium">{UPGRADE_PHONE}</a> to upgrade.
        </p>
      </div>
    </div>
  );
}

// Wraps a tab's content: upgraded sites use it as usual; free sites see it greyed out and can't click into it.
export function UpgradeGate({ org, feature, children }) {
  if (isUpgraded(org)) return children;
  return (
    <div className="space-y-4">
      <UpgradeNote feature={feature} />
      <div inert="" aria-disabled="true" className="pointer-events-none select-none opacity-50">{children}</div>
    </div>
  );
}
