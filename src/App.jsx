import { BrowserRouter, Navigate, Route, Routes, useLocation, useParams } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";
import { queryClientInstance } from "@/lib/query-client";
import { useEffect } from "react";
import { OrgProvider, PLATFORM_HOME, archiveSlug, onArchive, Spinner, campaignHost, hostCampaignId, isPlatformHost, joinedHome, orgUrl, useCampaigns, useOrg } from "@/lib/org";
import CampaignPage, { OrgHome, ProjectorPage } from "@/pages/OrgPages";
import { AllDonationsPage, CenterMessage, DefaultDonate, DonatePage, KioskPage, TeamLink, LegacyRedirect, LoginPage, ThankYouPage } from "@/pages/PublicPages";
import { PlatformPage, StartPage } from "@/pages/PlatformPages";
import SupportPage from "@/pages/SupportPage";
import SetupRecurring from "@/pages/SetupRecurring";
import { AdminLayout, Dashboard, Donations } from "@/pages/admin/Admin";
import { Campaigns, Members, Settings } from "@/pages/admin/Manage";
import Setup from "@/pages/admin/Setup";
import CreatePoster from "@/pages/admin/CreatePoster";
import Teams from "@/pages/admin/Teams";
import Texts from "@/pages/admin/Texts";
import Activity from "@/pages/admin/Activity";
import Inbox from "@/pages/admin/Inbox";
import { UpgradeGate } from "@/components/Upgrade";
import ClassicHome from "@/pages/ClassicHome";

function Message({ title, children }) {
  return <CenterMessage title={title}>{children}</CenterMessage>;
}

// The platform itself: signup page and the Ner Media owner page.
function PlatformSite() {
  return (
    <Routes>
      <Route path="/" element={<StartPage />} />
      <Route path="/start" element={<StartPage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/platform" element={<PlatformPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

// A campaign with its own address is shown only there; the admin pages stay on the organization's main address.
function useRightAddress(org) {
  const { pathname, search, hash } = useLocation();
  const { campaigns } = useCampaigns();
  const only = hostCampaignId(org);
  const slug = /^\/c\/([^/]+)/.exec(pathname)?.[1];
  let to = null;
  if (onArchive) to = org && !org.archive ? orgUrl(org) : null; // not archived (or brought back): the usual address
  else if (only && /^\/(admin|login|platform)(\/|$)/.test(pathname)) to = orgUrl(org);
  else if (org && !only && !isPlatformHost() && slug) {
    const host = campaignHost(org, campaigns.find((c) => c.slug === slug.toLowerCase())?.id);
    if (host) to = `https://${host}`;
  }
  const page = to && !onArchive && !only && pathname.toLowerCase().replace(/\/$/, "") === `/c/${slug.toLowerCase()}` ? "/" : pathname;
  const url = to && to + page + search + hash;
  useEffect(() => { if (url) window.location.replace(url); }, [url]);
  return !url;
}

// Links to a completed campaign that were already shared: opening one goes to the campaigns list on the main page
// (a team's link keeps its team). Clicking the completed campaign's card inside the site still shows its page.
function SharedLink({ children, donate = false }) {
  const { slug } = useParams();
  const { key, search } = useLocation(); // key is "default" only when the visitor arrived straight on this address
  const { bySlug, listed, onOwnAddress, isLoading } = useCampaigns();
  const { org } = useOrg();
  if (key !== "default" || (!donate && joinedHome(org, listed))) return children; // joined campaigns: MainAddress decides
  if (isLoading) return <Spinner />;
  const c = bySlug(slug);
  if (!c?.is_closed || c.is_unlisted || onOwnAddress || !listed.some((x) => !x.is_closed)) return children;
  const params = new URLSearchParams(search);
  const team = params.get("team");
  params.delete("team");
  const rest = params.toString();
  return <Navigate to={team ? `/team/${encodeURIComponent(team)}${rest ? `?${rest}` : ""}` : "/#campaigns"} replace />;
}

// Joined campaigns with one main address: the home page and both campaign pages open there
function MainAddress({ children }) {
  const { slug } = useParams();
  const { search } = useLocation();
  const { org } = useOrg();
  const { listed, isLoading } = useCampaigns();
  if (org?.theme?.combined?.home && isLoading) return <Spinner />;
  const main = joinedHome(org, listed);
  const here = slug?.toLowerCase();
  if (main && `/c/${here}` !== main.path && (!here || main.slugs.includes(here))) return <Navigate to={main.path + search} replace />;
  return children;
}

// The archive address: the finished campaign's pages, to look at only
function ArchiveSite() {
  const { listed, isLoading } = useCampaigns();
  const { org } = useOrg();
  if (isLoading) return <Spinner />;
  return (
    <Routes>
      <Route path="/" element={listed.length > 1 && !org.theme?.combined ? <OrgHome /> : <CampaignPage />} />
      <Route path="/c/:slug" element={<CurrentSlug><CampaignPage /></CurrentSlug>} />
      <Route path="/c/:slug/all" element={<CurrentSlug><AllDonationsPage /></CurrentSlug>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

function ToSmallPage() {
  const { ref } = useParams();
  const { search } = useLocation();
  const team = ref || new URLSearchParams(search).get("team"); // a team's link keeps its team
  return <Navigate to={team ? `/?team=${encodeURIComponent(team)}` : "/"} replace />;
}

// The main address after archiving: old links open the one small page. Campaigns that were not archived
// (kept off the main page) still work.
function StillOpen({ children }) {
  const { slug } = useParams();
  const { bySlug, support, isLoading } = useCampaigns();
  if (isLoading) return <Spinner />;
  const c = bySlug(slug);
  return c?.is_active && c.id !== support?.id ? children : <ToSmallPage />;
}
const quiet = (
  <>
    <Route path="/" element={<SupportPage />} />
    <Route path="/c/:slug" element={<CurrentSlug><StillOpen><CampaignPage /></StillOpen></CurrentSlug>} />
    <Route path="/c/:slug/all" element={<CurrentSlug><StillOpen><AllDonationsPage /></StillOpen></CurrentSlug>} />
    <Route path="/c/:slug/donate" element={<CurrentSlug><StillOpen><DonatePage /></StillOpen></CurrentSlug>} />
    {["/screen", "/c/:slug/screen", "/team/:ref", "/donate", "/all"].map((p) => <Route key={p} path={p} element={<ToSmallPage />} />)}
  </>
);

// A campaign link with an address the campaign had before (campaigns.old_slugs) goes to its current address.
function CurrentSlug({ children }) {
  const { slug } = useParams();
  const { pathname, search } = useLocation();
  const { campaigns, isLoading } = useCampaigns();
  if (isLoading) return <Spinner />;
  const s = String(slug || "").toLowerCase();
  if (campaigns.some((c) => c.slug === s)) return children;
  const moved = campaigns.find((c) => (c.old_slugs || []).includes(s));
  if (!moved) return children;
  return <Navigate to={pathname.replace(/^\/c\/[^/]+/, `/c/${moved.slug}`) + search} replace />;
}

function Site() {
  const { org, isAdmin } = useOrg();
  const here = useRightAddress(org);
  if (org === undefined || !here) return <Spinner />;
  if (!org) {
    if (onArchive) return <Message title="Nothing is archived here" />;
    if (isPlatformHost()) return <PlatformSite />;
    return (
      <Message title="No fundraising site here yet">
        Want this address? <a className="underline" href={`${PLATFORM_HOME}/start`}>Create a free fundraising site</a>.
      </Message>
    );
  }
  // A new site stays private until its owner clicks the link in their email; admins always get through.
  const adminPath = window.location.pathname.startsWith("/admin") || window.location.pathname.startsWith("/login");
  if (org.status === "suspended" && !isAdmin && !adminPath) return <Message title="This site is not available" />;
  if (org.status === "pending" && !isAdmin && !adminPath) {
    return <Message title={`${org.name}`}>This fundraising site is being set up. Please check back soon.</Message>;
  }
  const classic = org.theme?.layout === "classic";
  if (onArchive) return <ArchiveSite />;
  return (
    <Routes>
      {org.archive && !hostCampaignId(org) ? quiet : <>
      <Route path="/" element={<MainAddress>{hostCampaignId(org) ? <CampaignPage /> : classic ? <ClassicHome /> : <OrgHome />}</MainAddress>} />
      <Route path="/screen" element={classic && !hostCampaignId(org) ? <ClassicHome /> : <ProjectorPage />} />
      <Route path="/c/:slug" element={<CurrentSlug><MainAddress><SharedLink><CampaignPage /></SharedLink></MainAddress></CurrentSlug>} />
      <Route path="/c/:slug/screen" element={<CurrentSlug><ProjectorPage /></CurrentSlug>} />
      <Route path="/c/:slug/donate" element={<CurrentSlug><SharedLink donate><DonatePage /></SharedLink></CurrentSlug>} />
      <Route path="/team/:ref" element={<TeamLink />} />
      <Route path="/donate" element={<DefaultDonate />} />
      <Route path="/c/:slug/all" element={<CurrentSlug><AllDonationsPage /></CurrentSlug>} />
      <Route path="/all" element={<AllDonationsPage />} />
      </>}
      <Route path="/thank-you" element={<ThankYouPage />} />
      <Route path="/setup-recurring" element={<SetupRecurring />} />
      <Route path="/kiosk" element={<KioskPage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/platform" element={<PlatformPage />} />
      <Route path="/admin" element={<AdminLayout />}>
        <Route index element={<Dashboard />} />
        <Route path="setup" element={<Setup />} />
        <Route path="donations" element={<Donations />} />
        <Route path="activity" element={<Activity />} />
        <Route path="campaigns" element={<Campaigns />} />
        <Route path="teams" element={<Teams />} />
        <Route path="members" element={<Members />} />
        <Route path="inbox" element={<Upgraded feature="Forwarded gift emails"><Inbox /></Upgraded>} />
        <Route path="texts" element={<Upgraded feature="Group texts"><Texts /></Upgraded>} />
        <Route path="settings" element={<Settings />} />
        <Route path="poster" element={<Upgraded feature="Posters"><CreatePoster /></Upgraded>} />
      </Route>
      <Route path="*" element={<LegacyRedirect />} />
    </Routes>
  );
}

// Admin tabs that only the upgraded version can use (free sites still see them).
function Upgraded({ feature, children }) {
  const { org } = useOrg();
  return <UpgradeGate org={org} feature={feature}>{children}</UpgradeGate>;
}

export default function App() {
  return (
    <QueryClientProvider client={queryClientInstance}>
      <OrgProvider>
        <BrowserRouter basename={archiveSlug ? `/${window.location.pathname.split("/")[1]}` : undefined}>
          <Site />
        </BrowserRouter>
        <Toaster position="top-center" richColors />
      </OrgProvider>
    </QueryClientProvider>
  );
}
