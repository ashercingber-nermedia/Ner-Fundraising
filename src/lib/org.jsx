import React, { createContext, useContext, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";

const OrgContext = createContext(null);
export const useOrg = () => useContext(OrgContext);

export function hexToRgb(hex, fallback) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim());
  if (!m) return fallback;
  const n = parseInt(m[1], 16);
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`;
}

export const PLATFORM_DOMAIN = (import.meta.env.VITE_PLATFORM_DOMAIN || "nermediagroup.com").toLowerCase();
export const PLATFORM_HOME = `https://give.${PLATFORM_DOMAIN}`;
export const NER_MEDIA_SITE = import.meta.env.VITE_NER_MEDIA_SITE || `https://${PLATFORM_DOMAIN}`;
export const orgUrl = (org) => `https://${org.slug}.${PLATFORM_DOMAIN}`;

// The platform's own addresses (signup page, owner page, testing copies)
export function isPlatformHost(host = window.location.hostname) {
  host = host.toLowerCase();
  return host === `give.${PLATFORM_DOMAIN}` || host.endsWith(".workers.dev") || host === "localhost" || host === "127.0.0.1";
}

// Finished campaigns live at archive.nermediagroup.com/<organization's slug> (organizations.archive, set by archive_campaign)
export const ARCHIVE_HOST = `archive.${PLATFORM_DOMAIN}`;
export const onArchive = window.location.hostname.toLowerCase() === ARCHIVE_HOST;
export const archiveSlug = onArchive ? (window.location.pathname.split("/")[1] || "").toLowerCase() : "";
export const archiveUrl = (org) => `https://${ARCHIVE_HOST}/${org.slug}`;

// An address that belongs to one campaign only (organizations.campaign_hosts), e.g. kerenzichronatarachicago.nermediagroup.com
export const hostCampaignId = (org, host = window.location.hostname.toLowerCase()) => org?.campaign_hosts?.[host] || null;
export const campaignHost = (org, id) => Object.entries(org?.campaign_hosts || {}).find(([, c]) => c === id)?.[0] || null;

const bySlug = async (slug) => {
  const { data } = await supabase.from("organizations").select("*").eq("slug", String(slug).toLowerCase()).maybeSingle();
  return data;
};

// Which organization is this site for?
//   kahal-ner-shlomo.nermediagroup.com -> that organization
//   an organization's own domain (e.g. kolleltiferesmoshe.org) -> that organization
//   the platform address (give.nermediagroup.com) -> the signup page, or ?org=slug to look at one organization
async function resolveOrg() {
  const host = window.location.hostname.toLowerCase();
  const fromUrl = new URLSearchParams(window.location.search).get("org");
  if (onArchive) return archiveSlug ? await bySlug(archiveSlug) : null;
  if (isPlatformHost(host)) {
    if (fromUrl) sessionStorage.setItem("org_slug", fromUrl);
    const slug = fromUrl || sessionStorage.getItem("org_slug");
    return slug ? await bySlug(slug) : null;
  }
  if (host.endsWith(`.${PLATFORM_DOMAIN}`)) {
    const found = await bySlug(host.slice(0, -(PLATFORM_DOMAIN.length + 1)));
    if (found) return found;
    // An extra address listed in the organization's domains (e.g. phkollel.nermediagroup.com)
  }
  const { data: byHost } = await supabase.from("organizations").select("*").contains("domains", [host]).limit(1);
  return byHost?.[0] || null;
}

export function OrgProvider({ children }) {
  const [org, setOrg] = useState(undefined); // undefined = loading, null = not found
  const [session, setSession] = useState(undefined);
  const [isAdmin, setIsAdmin] = useState(false);
  const [authChecked, setAuthChecked] = useState(false);
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false);

  const reloadOrg = () => resolveOrg().then(setOrg).catch(() => setOrg(null));
  useEffect(() => { reloadOrg(); }, []);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!org) return;
    const t = org.theme || {};
    const root = document.documentElement.style;
    root.setProperty("--brand-rgb", hexToRgb(t.brand, "15 23 42"));
    // Optional heading font per organization (must be loaded in index.html), e.g. theme.heading_font = "Frank Ruhl Libre"
    if (/^[A-Za-z0-9 ]{2,40}$/.test(t.heading_font || "")) root.setProperty("--org-heading", `'${t.heading_font}', Georgia, serif`);
    else root.removeProperty("--org-heading");
    root.setProperty("--gold-rgb", hexToRgb(t.accent, "197 160 89"));
    root.setProperty("--canvas-rgb", hexToRgb(t.canvas, "248 245 240"));
    // theme.layout = "marble": the quiet white-marble look (src/marble.css)
    document.documentElement.classList.toggle("theme-marble", t.layout === "marble");
    document.title = org.name;
  }, [org]);

  useEffect(() => {
    if (session === undefined || org === undefined) return;
    if (!session) { setIsAdmin(false); setIsPlatformAdmin(false); setAuthChecked(true); return; }
    let cancelled = false;
    (async () => {
      await supabase.rpc("claim_invites"); // pick up any admin invite sent to this email (also switches a new site on)
      const uid = session.user.id;
      const [{ data: m }, { data: p }] = await Promise.all([
        org ? supabase.from("org_members").select("user_id").eq("org_id", org.id).eq("user_id", uid).maybeSingle() : { data: null },
        supabase.from("platform_admins").select("user_id").eq("user_id", uid).maybeSingle(),
      ]);
      if (cancelled) return;
      if (org?.status === "pending" && m) { const fresh = await resolveOrg(); if (!cancelled && fresh) setOrg(fresh); }
      setIsAdmin(!!org && !!(m || p)); setIsPlatformAdmin(!!p); setAuthChecked(true);
    })();
    return () => { cancelled = true; };
  }, [session, org]);

  return (
    <OrgContext.Provider value={{ org, reloadOrg, session, isAdmin, isPlatformAdmin, authChecked, signOut: () => supabase.auth.signOut() }}>
      {children}
    </OrgContext.Provider>
  );
}

// Joined campaigns (theme.combined, see CombinedTotal.jsx) can have one main address: combined.home is a campaign's slug.
// The home page and the joined campaigns' own pages all open there. Team, donate, screen and admin links are not touched.
export function joinedHome(org, listed) {
  const { home, stages = [] } = org?.theme?.combined || {};
  if (!home || hostCampaignId(org)) return null;
  const slugs = stages.map((s) => listed.find((c) => c.id === s.campaign)?.slug);
  return slugs.every(Boolean) && slugs.includes(home) ? { path: `/c/${home}`, slugs } : null;
}

// Campaigns for this organization (the public sees active ones; admins see all).
export function useCampaigns() {
  const { org, isAdmin } = useOrg();
  const q = useQuery({
    queryKey: ["campaigns", org?.id, isAdmin],
    enabled: !!org,
    queryFn: async () => {
      const { data, error } = await supabase.from("campaigns").select("*, membership_tiers(*)").eq("org_id", org.id).order("created_at");
      if (error) throw error;
      return data.map((c) => ({ ...c, membership_tiers: (c.membership_tiers || []).sort((a, b) => a.sort_order - b.sort_order) }));
    },
  });
  // On a campaign's own address, the other campaigns don't exist (even if this one is closed).
  const only = hostCampaignId(org);
  // After archiving: the archive address has only the finished campaigns (giving off), and the main address has the rest,
  // where gifts go to the quiet "General donations" campaign. The admin pages keep seeing everything.
  const archived = org?.archive?.campaigns || [];
  const admin = /^\/admin(\/|$)/.test(window.location.pathname);
  const campaigns = (q.data || [])
    .filter((c) => (onArchive ? archived.includes(c.id) : (!only || c.id === only) && (admin || !archived.includes(c.id))))
    .map((c) => (onArchive ? { ...c, is_closed: true, archived: true } : c));
  const support = !onArchive && !only && archived.length ? campaigns.find((c) => c.id === org.archive.support) : null;
  const listed = support ? [support] : campaigns.filter((c) => c.is_active && (only || !c.is_unlisted)); // what the public main page offers
  return {
    ...q,
    everyone: q.data || [],
    campaigns,
    listed,
    support: support || null,
    onOwnAddress: !!only,
    // The main campaign; a completed campaign (goal reached, giving off) is never the one the Donate buttons go to
    defaultCampaign: listed.find((c) => c.is_default && !c.is_closed) || listed.find((c) => !c.is_closed) || listed[0] || null,
    bySlug: (slug) => campaigns.find((c) => c.slug === String(slug || "").toLowerCase()) || null,
  };
}

// Reads one of the public campaign functions. Some phone filters hold back POST requests, so this asks
// with a plain GET first and only then the usual way. An answer without a real total counts as a failure.
async function readCampaign(fn, campaignId) {
  const args = { p_campaign: campaignId };
  let failure;
  for (const options of [{ get: true }, {}]) {
    const { data, error } = await supabase.rpc(fn, args, options);
    if (!error && data === null) return { raised: 0, donors: 0, members_total: 0, members_paid: 0, donations: [] };
    if (!error && Number.isFinite(data?.raised)) return data;
    failure = error || new Error("The campaign total did not load");
  }
  throw failure;
}

// Live totals and public donor list for one campaign (never includes email, phone or address).
// Until the full list arrives, a small totals-only request fills in the amount (partial: true, no donor list).
export function useFeed(campaignId, refetchMs = 8000) {
  const full = useQuery({
    queryKey: ["feed", campaignId],
    enabled: !!campaignId,
    refetchInterval: refetchMs,
    queryFn: () => readCampaign("campaign_feed", campaignId),
  });
  const totals = useQuery({
    queryKey: ["feed-totals", campaignId],
    enabled: !!campaignId && !full.data,
    refetchInterval: refetchMs,
    queryFn: async () => ({ ...(await readCampaign("campaign_totals", campaignId)), donations: [], partial: true }),
  });
  return { ...full, data: full.data || totals.data };
}

export function Spinner() {
  return (
    <div className="fixed inset-0 flex items-center justify-center bg-canvas">
      <div className="w-8 h-8 border-4 border-brand/20 border-t-brand rounded-full animate-spin" />
    </div>
  );
}
