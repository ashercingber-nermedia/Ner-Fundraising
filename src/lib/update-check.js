import { toast } from "sonner";

// When a new version of the site goes live, an open tab keeps running the old one.
// Check now and then, and offer a Refresh button so people aren't left on old code.
const current = () => document.querySelector('script[type="module"][src*="/assets/index-"]')?.getAttribute("src");

export function watchForUpdates() {
  const mine = current();
  if (!mine) return;
  let shown = false;
  const check = async () => {
    if (shown || document.visibilityState !== "visible") return;
    try {
      const html = await (await fetch("/", { cache: "no-store" })).text();
      const live = html.match(/\/assets\/index-[\w-]+\.js/)?.[0];
      if (live && !mine.endsWith(live)) {
        shown = true;
        toast("A newer version of this page is ready.", { duration: Infinity, action: { label: "Refresh", onClick: () => window.location.reload() } });
      }
    } catch { /* offline, try later */ }
  };
  setInterval(check, 5 * 60 * 1000);
  document.addEventListener("visibilitychange", check);
}
