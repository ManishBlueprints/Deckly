import { productAnalytics } from "../services/productAnalytics";
import { useProductMilestone } from "../hooks/useProductMilestone";
import React, { useState, useMemo } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from "sonner";
import {
  Eye,
  ArrowLeft,
  Bookmark,
  MessageSquare,
  AlertCircle,
  Clock,
  BarChart3,
  Users,
  ChevronDown,
  FileText,
  Loader2,
  MapPin,
  Globe,
  Link2,
  Copy,
  ExternalLink,
  Download,
} from "lucide-react";
import { useAuth } from "../contexts/AuthContext";
import { useTierFeatureAccess } from "../hooks/useTierEntitlements";
import { buildUpgradeUrl } from "../services/upgradeAttribution";
import { FeatureGate } from "../components/billing/FeatureGate";
import { cn } from "@/lib/utils";
import { WorkspaceShell } from "../components/layout/WorkspaceShell";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { InterestSignalBadge } from "../components/dashboard/InterestSignalBadge";
import { useDeck } from "../hooks/useDecks";
import { DeckPageStats, DeckLinkStats } from "../types";
import {
  useDeckStats,
  useDeckBookmarks,
  useVisitorSignals,
  useUniqueVisitorCount,
  useDeckLocations,
  useDeckLinkStats,
  useDeckDownloadAnalytics,
} from "../hooks/useDeckAnalyticsData";
import { getReadyDeckLinkShareUrl } from "../utils/url";
import {
  AnalyticsStatCard,
  AnalyticsTabs,
} from "../components/analytics/AnalyticsPrimitives";

interface BookmarkData {
  created_at: string;
  profiles?: {
    full_name?: string;
  };
}

interface CountryStat {
  name: string;
  count: number;
  code: string;
}

interface CityStat {
  name: string;
  count: number;
  country: string;
}

interface DropOffStat extends DeckPageStats {
  dropOffCount: number;
  dropOffPercent: number;
}

export default function DeckAnalytics() {
  const { deckId } = useParams<{ deckId: string }>();
  const navigate = useNavigate();
  const { session, isPro, profile } = useAuth();
  const ownerUserId = session?.user?.id;
  const pageAnalytics = useTierFeatureAccess(profile?.tier, "page_analytics", Boolean(profile));
  const visitorSignalsFeature = useTierFeatureAccess(profile?.tier, "visitor_signals", Boolean(profile));
  const canUsePageAnalytics = pageAnalytics.access.state === "available";
  const canUseVisitorSignals = visitorSignalsFeature.access.state === "available";
  const [activeTab, setActiveTab] = useState<
    "VISITS" | "TIME" | "DROPOFF" | "SAVES" | "LOCATION" | "LINKS"
  >("VISITS");
  const [expandedVisitor, setExpandedVisitor] = useState<string | null>(null);
  const [linkSort, setLinkSort] = useState<"views" | "downloads" | "conversion">("views");

  // Queries
  const {
    data: deck,
    isLoading: deckLoading,
    error: deckError,
  } = useDeck(deckId, session?.user?.id);
  const canViewAnalytics = Boolean(deck && ownerUserId && deck.user_id === ownerUserId);
  const {
    data: stats = [],
    isLoading: statsLoading,
    isFetching: statsFetching,
  } = useDeckStats(deckId, !!isPro, ownerUserId, canViewAnalytics && canUsePageAnalytics);
  const { data: bookmarks = [], isFetching: bookmarksFetching } =
    useDeckBookmarks(deckId, ownerUserId, canViewAnalytics);
  const {
    data: visitorSignals = [],
    isLoading: signalsLoading,
    isFetching: signalsFetching,
  } = useVisitorSignals(deckId, ownerUserId, canViewAnalytics && canUseVisitorSignals);
  const { data: uniqueVisitors = 0, isFetching: uniqueFetching } =
    useUniqueVisitorCount(deckId, ownerUserId, canViewAnalytics);
  const { data: locationData, isFetching: locationsFetching } = useDeckLocations(
    deckId,
    ownerUserId,
    canViewAnalytics && canUsePageAnalytics,
  );
  const {
    data: linkStats = [],
    isLoading: linksLoading,
    isFetching: linksFetching,
    isError: linksError,
    isSuccess: linksReady,
    refetch: refetchLinkStats,
  } = useDeckLinkStats(deckId, ownerUserId, canViewAnalytics);
  const {
    data: downloadAnalytics,
    isFetching: downloadsFetching,
  } = useDeckDownloadAnalytics(deckId, ownerUserId, canViewAnalytics);

  const errorMsg = deckError?.message?.toLowerCase() || "";
  const isAuthOrNotFoundError = deckError && (
    errorMsg.includes("not authenticated") ||
    errorMsg.includes("unauthorized") ||
    errorMsg.includes("not found") ||
    errorMsg.includes("pgrst116")
  );

  const accessRestricted = !deckLoading && (
    (!deck && !deckError) || 
    isAuthOrNotFoundError || 
    (deck && !canViewAnalytics)
  );

  const hasLoadingError = !deckLoading && deckError && !isAuthOrNotFoundError;

  const loading = deckLoading || (canViewAnalytics && stats.length === 0 && statsLoading);
  const isRefreshing =
    canViewAnalytics && (statsFetching || bookmarksFetching || signalsFetching || uniqueFetching || locationsFetching || linksFetching || downloadsFetching);
  const analyticsContext = { source_surface: "creator_analytics" as const, workspace_id: ownerUserId, plan: profile?.tier, deck_id: deckId, file_type: deck?.file_type };
  useProductMilestone("creator_analytics_viewed", deckId, canViewAnalytics, analyticsContext);
  useProductMilestone("creator_analytics_loaded", deckId, canViewAnalytics && linksReady, analyticsContext);
  useProductMilestone("creator_analytics_failed", deckId, canViewAnalytics && linksError, { ...analyticsContext, failure_code: "analytics_load_failed" });
  const totalSaves = bookmarks.length;
  const downloaders = downloadAnalytics?.downloaders ?? [];
  const downloadsByLink = useMemo(
    () => new Map((downloadAnalytics?.links ?? []).map((link) => [link.link_id, link])),
    [downloadAnalytics],
  );
  const sortedLinkStats = useMemo(() => [...linkStats].sort((a, b) => {
    const aDownloads = downloadsByLink.get(a.link_id)?.total_downloads ?? 0;
    const bDownloads = downloadsByLink.get(b.link_id)?.total_downloads ?? 0;
    if (linkSort === "downloads") return bDownloads - aDownloads || b.total_views - a.total_views;
    if (linkSort === "conversion") {
      const aRate = a.unique_visitors ? (downloadsByLink.get(a.link_id)?.unique_downloaders ?? 0) / a.unique_visitors : 0;
      const bRate = b.unique_visitors ? (downloadsByLink.get(b.link_id)?.unique_downloaders ?? 0) / b.unique_visitors : 0;
      return bRate - aRate || bDownloads - aDownloads;
    }
    return b.total_views - a.total_views || bDownloads - aDownloads;
  }), [downloadsByLink, linkSort, linkStats]);

  // Derived Stats

  const totalSeconds = useMemo(
    () =>
      stats.reduce((acc: number, curr: DeckPageStats) => acc + curr.total_time_seconds, 0),
    [stats],
  );
  const avgTimePerView = useMemo(
    () =>
      uniqueVisitors > 0 ? (totalSeconds / uniqueVisitors).toFixed(1) : "0",
    [uniqueVisitors, totalSeconds],
  );

  const maxViews = useMemo(
    () => Math.max(...stats.map((s: DeckPageStats) => s.total_views), 1),
    [stats],
  );
  const maxTime = useMemo(
    () =>
      Math.max(
        ...stats.map(
          (s: DeckPageStats) => s.total_time_seconds / (s.total_views || 1),
        ),
        1,
      ),
    [stats],
  );

  const dropOffStats = useMemo(() => {
    return stats.map((s: DeckPageStats, idx: number) => {
      const nextSlide = stats[idx + 1];
      const dropOffCount = nextSlide
        ? Math.max(0, s.total_views - nextSlide.total_views)
        : 0;
      const dropOffPercent =
        s.total_views > 0 ? (dropOffCount / s.total_views) * 100 : 0;
      return { ...s, dropOffCount, dropOffPercent };
    });
  }, [stats]);

  const criticalSlide = useMemo(() => {
    if (dropOffStats.length === 0) return null;
    return [...dropOffStats].sort(
      (a, b) => b.dropOffPercent - a.dropOffPercent,
    )[0];
  }, [dropOffStats]);

  const tabs = [
    { id: "VISITS", label: "Visits" },
    ...(canUsePageAnalytics ? [
      { id: "TIME", label: "Duration", shortLabel: "Time" },
      { id: "DROPOFF", label: "Dropoff" },
    ] : []),
    { id: "SAVES", label: "Saves", shortLabel: "Saved" },
    ...(canUsePageAnalytics ? [{ id: "LOCATION", label: "Location" }] : []),
    { id: "LINKS", label: "Links" },
  ];

  if (loading) {
    return (
      <WorkspaceShell title="Deck Analytics">
        <div className="flex-1 flex flex-col items-center justify-center py-40 gap-4 text-slate-400">
          <div className="w-10 h-10 border-2 border-deckly-primary/20 border-t-deckly-primary rounded-full animate-spin" />
          <p className="font-medium font-bold uppercase tracking-widest text-[10px]">
            Gathering Insights...
          </p>
        </div>
      </WorkspaceShell>
    );
  }

  if (hasLoadingError) {
    return (
      <WorkspaceShell title="Deck Analytics">
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-[40px] p-12 text-center shadow-sm">
            <div className="w-20 h-20 bg-amber-500/10 rounded-full flex items-center justify-center text-amber-500 mx-auto mb-8">
              <AlertCircle size={40} />
            </div>
            <h2 className="text-3xl font-bold text-slate-900 tracking-tight mb-4">
              Loading Error
            </h2>
            <p className="text-slate-500 font-medium leading-relaxed mb-10">
              There was a problem communicating with the server: {deckError?.message || "Unknown error"}.
            </p>
            <div className="flex flex-col gap-3">
              <Button
                size="lg"
                className="w-full"
                onClick={() => window.location.reload()}
              >
                Retry
              </Button>
              <Button
                variant="outline"
                size="lg"
                className="w-full"
                onClick={() => navigate("/content")}
              >
                Return to Content
              </Button>
            </div>
          </div>
        </div>
      </WorkspaceShell>
    );
  }

  if (accessRestricted) {
    return (
      <WorkspaceShell title="Deck Analytics">
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-[40px] p-12 text-center shadow-sm">
            <div className="w-20 h-20 bg-red-500/10 rounded-full flex items-center justify-center text-red-500 mx-auto mb-8">
              <AlertCircle size={40} />
            </div>
            <h2 className="text-3xl font-bold text-slate-900 tracking-tight mb-4">
              Access Restricted
            </h2>
            <p className="text-slate-500 font-medium leading-relaxed mb-10">
              The analytics for this deck could not be loaded or you don't have permission to view them.
            </p>
            <Button
              size="lg"
              className="w-full"
              onClick={() => navigate("/content")}
            >
              Return to Content
            </Button>
          </div>
        </div>
      </WorkspaceShell>
    );
  }

  return (
    <WorkspaceShell title={`${deck?.title || "Deck"} Analytics`}>
      <div className="relative min-w-0 flex-1 overflow-x-hidden bg-ui-canvas">
        {/* ═══════════════ HEADER SECTION ═══════════════ */}
        <div className="relative overflow-hidden border-b border-ui-border bg-ui-canvas px-4 pb-6 pt-6 md:px-6 md:pb-8 md:pt-8">
          {/* Background Indicator for Refreshing */}
          <AnimatePresence>
            {isRefreshing && (
              <motion.div
                initial={{ opacity: 0, y: -20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -20 }}
                className="absolute right-4 top-4 z-[var(--ui-layer-sticky)] flex items-center gap-2 rounded-[10px] border border-ui-border bg-ui-elevated px-3 py-1.5 md:right-8 md:top-8"
              >
                <Loader2
                  size={14}
                  className="animate-spin text-ui-primary"
                />
                <span className="text-[11px] font-medium text-ui-muted">
                  Syncing
                </span>
              </motion.div>
            )}
          </AnimatePresence>

          <div className="max-w-6xl mx-auto flex items-center gap-3 md:gap-6 mt-6 md:mt-0">
            <button
              onClick={() => navigate("/content")}
              className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-[12px] border border-ui-border bg-ui-surface text-ui-muted shadow-sm transition-all hover:border-ui-primary/30 hover:bg-ui-subtle hover:text-ui-primary"
              title="Return to Content"
            >
              <ArrowLeft size={18} />
            </button>

            <div className="flex-1 min-w-0 flex items-center gap-3">
              <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center overflow-hidden rounded-[12px] border border-ui-border bg-ui-surface md:h-12 md:w-12">
                {deck?.pages?.[0]?.image_url ? (
                  <img
                    src={deck.pages[0].image_url}
                    alt={deck.title}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <FileText size={20} className="text-ui-muted" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <h1 className="truncate text-lg font-semibold tracking-tight text-ui-text md:text-2xl">
                  {deck?.title}
                </h1>
                <p className="mt-0.5 truncate text-xs text-ui-muted">
                  {deck?.description || "Analytics and viewer engagement"}
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* ═══════════════ STATS ROW ═══════════════ */}
        <div className="relative z-10 overflow-x-auto bg-ui-canvas px-4 py-4 scrollbar-hide md:px-6">
          <div className="max-w-6xl mx-auto min-w-[320px] pb-1 md:pb-0">
            <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
              <StatItem
                icon={<Eye size={16} />}
                label="Total Visits"
                value={uniqueVisitors.toLocaleString()}
              />
              <StatItem
                icon={<Clock size={16} />}
                label="Avg Session"
                value={`${avgTimePerView}s`}
              />
              <StatItem
                icon={<Bookmark size={16} />}
                label="Saves"
                value={totalSaves.toLocaleString()}
              />
              <StatItem
                icon={<MessageSquare size={16} />}
                label="Engaged"
                value={visitorSignals
                  .filter((s) => s.isEngaged)
                  .length.toString()}
              />
              <StatItem
                icon={<Download size={16} />}
                label="Downloads"
                value={(downloadAnalytics?.total_downloads ?? 0).toLocaleString()}
              />
            </div>
          </div>
        </div>

        <div className="max-w-5xl mx-auto px-4 md:px-6 py-8 md:py-16 space-y-8 md:space-y-16">
          {!canUsePageAnalytics && !pageAnalytics.isLoading && (
            <FeatureGate
              analyticsContext={analyticsContext}
              upgradeSource="document_analytics_gate"
              access={pageAnalytics.access}
              onUpgrade={() => navigate(buildUpgradeUrl("document_analytics_gate"))}
            />
          )}
          {/* Detailed Engagement Chart Card */}
          <div className="rounded-[24px] border border-ui-border bg-ui-surface p-4 shadow-[var(--ui-shadow-surface)] md:p-8">
            <div className="flex flex-col space-y-8">
              <div className="flex flex-col md:flex-row md:items-center gap-6">
                <div className="flex items-center gap-3 md:flex-1">
                  <div className="flex h-8 w-8 items-center justify-center rounded-[10px] border border-ui-border bg-ui-subtle">
                    <BarChart3 size={16} className="text-ui-primary" />
                  </div>
                  <h3 className="text-sm font-semibold tracking-tight text-ui-text">
                    {activeTab === "LINKS" ? "Link Performance" : "Engagement per Slide"}
                  </h3>
                </div>

              <div className="flex-1 flex justify-center">
                  <AnalyticsTabs
                    value={activeTab}
                    onValueChange={(v) => {
                      const tab = tabs.find((t) => t.id === v);
                      if (tab) productAnalytics.capture("creator_analytics_tab_selected", { ...analyticsContext, tab: v });
                      if (tab) setActiveTab(v as "VISITS" | "TIME" | "DROPOFF" | "SAVES" | "LOCATION" | "LINKS");
                    }}
                    className="w-full md:w-auto"
                    tabs={tabs.map((tab) => ({
                      value: tab.id,
                      label: tab.label,
                      shortLabel: tab.shortLabel,
                    }))}
                    tabsListClassName="bg-ui-subtle border border-ui-border"
                    triggerClassName="text-ui-muted data-[state=active]:bg-ui-primary data-[state=active]:text-ui-primary-text"
                  />
                </div>
                <div className="hidden md:block md:flex-1" /> {/* Spacer for symmetry */}
              </div>

              {/* Chart Content */}
              <div className="space-y-6 max-w-4xl mx-auto w-full pt-8">
                {activeTab === "SAVES" ? (
                  bookmarks.length === 0 ? (
                    <div className="py-20 text-center space-y-6">
                      <div className="w-20 h-20 bg-white/5 border border-white/10 rounded-[2rem] flex items-center justify-center mx-auto text-slate-700">
                        <Bookmark size={32} />
                      </div>
                      <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-slate-500">
                        No one has saved this deck yet.
                      </p>
                    </div>
                  ) : (
                    <div className="grid gap-4">
                      {bookmarks.map((b: unknown, i: number) => {
                        const bm = b as BookmarkData;
                        return (
                        <div
                          key={i}
                          className="flex flex-col sm:flex-row sm:items-center justify-between p-4 bg-surface-low rounded-md group/item hover:bg-[#2a2a2a] transition-all duration-200 gap-4 sm:gap-0"
                        >
                          <div className="flex items-center gap-4">
                            <div className="w-10 h-10 rounded-md bg-[#111] border border-[#333] flex items-center justify-center text-deckly-primary font-bold text-sm shrink-0">
                              {bm.profiles?.full_name?.[0] || "?"}
                            </div>
                            <div>
                              <p className="text-sm font-bold text-white tracking-wider">
                                {bm.profiles?.full_name?.toLowerCase() ||
                                  "Anonymous Investor"}
                              </p>
                              <p className="text-[9px] text-slate-500 font-bold uppercase tracking-widest mt-1">
                                Saved on{" "}
                                {new Date(bm.created_at).toLocaleDateString()}
                              </p>
                            </div>
                          </div>
                          <div className="text-right hidden sm:block">
                            <Badge
                              variant="outline"
                              className="bg-deckly-primary/10 text-deckly-primary border-deckly-primary/20 text-[9px] font-bold uppercase tracking-widest px-3 py-1"
                            >
                              Live in Library
                            </Badge>
                          </div>
                        </div>
                        );
                      })}
                    </div>
                  )
                ) : activeTab === "LINKS" ? (
                  linksLoading ? (
                    <div className="py-20 text-center space-y-4">
                      <Loader2 className="mx-auto h-8 w-8 animate-spin text-deckly-primary" />
                      <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-slate-500">
                        Loading link analytics...
                      </p>
                    </div>
                  ) : linksError ? (
                    <div className="py-20 text-center space-y-4">
                      <AlertCircle className="mx-auto h-8 w-8 text-rose-400" />
                      <p className="text-sm text-slate-400">
                        We couldn&apos;t load link analytics. Please try again.
                      </p>
                      <Button variant="outline" onClick={() => void refetchLinkStats()}>
                        Retry
                      </Button>
                    </div>
                  ) : linkStats.length === 0 ? (
                    <div className="py-20 text-center space-y-6">
                      <div className="w-20 h-20 bg-white/5 border border-white/10 rounded-[2rem] flex items-center justify-center mx-auto text-slate-700">
                        <Link2 size={32} />
                      </div>
                      <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-slate-500">
                        No links created for this deck yet.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div className="flex flex-wrap justify-end gap-2">
                        {(["views", "downloads", "conversion"] as const).map((sort) => (
                          <Button key={sort} size="sm" variant={linkSort === sort ? "default" : "outline"} onClick={() => setLinkSort(sort)}>
                            {sort === "views" ? "Views" : sort === "downloads" ? "Downloads" : "Conversion"}
                          </Button>
                        ))}
                      </div>
                      <div className="grid gap-4">
                      {sortedLinkStats.map((link: DeckLinkStats) => {
                        const linkDownloads = downloadsByLink.get(link.link_id);
                        const downloads = linkDownloads?.total_downloads ?? 0;
                        const uniqueDownloaders = linkDownloads?.unique_downloaders ?? 0;
                        const conversion = link.unique_visitors > 0
                          ? ((uniqueDownloaders / link.unique_visitors) * 100).toFixed(1)
                          : "0.0";
                        const shareUrl = getReadyDeckLinkShareUrl(
                          profile?.handle,
                          link.link_alias || deck?.slug,
                        );
                        const avgTime = link.total_views > 0
                          ? (link.total_time_seconds / link.total_views).toFixed(1)
                          : "0";

                        const handleCopy = async () => {
                          if (!shareUrl) {
                            toast.error("The share link is still loading. Please try again.");
                            return;
                          }
                          try {
                            await navigator.clipboard.writeText(shareUrl);
                            toast.success(`Copied link "${link.link_name}" to clipboard`);
                          } catch {
                            toast.error("Failed to copy link");
                          }
                        };

                        return (
                          <div
                            key={link.link_id}
                            className="flex flex-col md:flex-row md:items-center justify-between p-6 bg-surface-low rounded-md border border-[#222] hover:border-[#333] hover:bg-[#2a2a2a] transition-all duration-200 gap-6"
                          >
                            <div className="flex-1 min-w-0 space-y-2">
                              <div className="flex items-center gap-3 flex-wrap">
                                <h4 className="text-sm font-bold text-white tracking-wider truncate max-w-[200px]">
                                  {link.link_name}
                                </h4>
                                <div className="flex items-center gap-1.5">
                                  {link.is_primary && (
                                    <Badge className="bg-deckly-primary/10 text-deckly-primary border border-deckly-primary/20 text-[9px] font-bold uppercase tracking-widest px-2 py-0.5">
                                      Primary
                                    </Badge>
                                  )}
                                  {link.is_enabled ? (
                                    <Badge className="bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-[9px] font-bold uppercase tracking-widest px-2 py-0.5">
                                      Active
                                    </Badge>
                                  ) : (
                                    <Badge className="bg-red-500/10 text-red-400 border border-red-500/20 text-[9px] font-bold uppercase tracking-widest px-2 py-0.5">
                                      Disabled
                                    </Badge>
                                  )}
                                </div>
                              </div>
                              <p className="text-xs text-slate-400 font-mono truncate max-w-md">
                                {shareUrl || "Share link is unavailable while details load."}
                              </p>
                            </div>

                            <div className="flex items-center gap-8 md:gap-12 flex-wrap shrink-0">
                              <div className="space-y-1">
                                <p className="text-[9px] font-bold uppercase tracking-widest text-slate-500">Total Views</p>
                                <p className="text-sm font-bold text-white">{link.total_views.toLocaleString()}</p>
                              </div>
                              <div className="space-y-1">
                                <p className="text-[9px] font-bold uppercase tracking-widest text-slate-500">Visitors</p>
                                <p className="text-sm font-bold text-white">{link.unique_visitors.toLocaleString()}</p>
                              </div>
                              <div className="space-y-1">
                                <p className="text-[9px] font-bold uppercase tracking-widest text-slate-500">Avg Duration</p>
                                <p className="text-sm font-bold text-white">{avgTime}s</p>
                              </div>
                              <div className="space-y-1">
                                <p className="text-[9px] font-bold uppercase tracking-widest text-slate-500">Downloads</p>
                                <p className="text-sm font-bold text-white">{downloads.toLocaleString()}</p>
                              </div>
                              <div className="space-y-1">
                                <p className="text-[9px] font-bold uppercase tracking-widest text-slate-500">Conversion</p>
                                <p className="text-sm font-bold text-white">{conversion}%</p>
                              </div>

                              <div className="flex items-center gap-2">
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="w-9 h-9 bg-[#111] border border-[#333] text-slate-400 hover:text-deckly-primary hover:bg-[#1a1a1a]"
                                  onClick={handleCopy}
                                  disabled={!shareUrl}
                                  title="Copy URL"
                                >
                                  <Copy size={14} />
                                </Button>
                                {shareUrl ? (
                                  <a
                                    href={shareUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center justify-center w-9 h-9 bg-[#111] border border-[#333] rounded-md text-slate-400 hover:text-deckly-primary hover:bg-[#1a1a1a] transition-all"
                                    title="Open in new tab"
                                  >
                                    <ExternalLink size={14} />
                                  </a>
                                ) : (
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    disabled
                                    className="w-9 h-9 bg-[#111] border border-[#333] text-slate-500"
                                    title="Share URL unavailable"
                                  >
                                    <ExternalLink size={14} />
                                  </Button>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                      </div>
                    </div>
                  )
                ) : activeTab === "LOCATION" ? (
                  !locationData || (locationData.countries.length === 0 && locationData.cities.length === 0) ? (
                    <div className="py-20 text-center space-y-6">
                      <div className="w-20 h-20 bg-white/5 border border-white/10 rounded-[2rem] flex items-center justify-center mx-auto text-slate-700">
                        <Globe size={32} />
                      </div>
                      <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-slate-500">
                        No location data captured yet.
                      </p>
                    </div>
                  ) : (
                    <div className="grid md:grid-cols-2 gap-12">
                      {/* Countries */}
                      <div className="space-y-6">
                        <div className="flex items-center gap-2 mb-4">
                          <Globe size={14} className="text-deckly-primary" />
                          <h4 className="text-xs font-bold uppercase tracking-widest text-slate-400">Top Countries</h4>
                        </div>
                        <div className="space-y-4">
                          {locationData.countries.map((c: CountryStat, i: number) => (
                            <div key={i} className="space-y-2">
                              <div className="flex justify-between text-[11px] font-medium">
                                <span className="text-white flex items-center gap-2">
                                  <span className="text-slate-500">#{i + 1}</span>
                                  {c.name}
                                </span>
                              </div>
                              <div className="h-1.5 bg-surface-container rounded-full overflow-hidden">
                                <motion.div
                                  initial={{ width: 0 }}
                                  animate={{ width: `${(c.count / (locationData.countries[0]?.count || 1)) * 100}%` }}
                                  className="h-full bg-deckly-primary"
                                />
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* Cities */}
                      <div className="space-y-6">
                        <div className="flex items-center gap-2 mb-4">
                          <MapPin size={14} className="text-deckly-primary" />
                          <h4 className="text-xs font-bold uppercase tracking-widest text-slate-400">Top Cities</h4>
                        </div>
                        <div className="space-y-4">
                          {locationData.cities.map((c: CityStat, i: number) => (
                            <div key={i} className="space-y-2">
                              <div className="flex justify-between text-[11px] font-medium">
                                <span className="text-white flex items-center gap-2">
                                  <span className="text-slate-500">#{i + 1}</span>
                                  {c.name}
                                </span>
                              </div>
                              <div className="h-1.5 bg-surface-container rounded-full overflow-hidden">
                                <motion.div
                                  initial={{ width: 0 }}
                                  animate={{ width: `${(c.count / (locationData.cities[0]?.count || 1)) * 100}%` }}
                                  className="h-full bg-slate-700"
                                />
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  )
                ) : stats.length === 0 ? (
                  <div className="py-20 text-center space-y-6">
                    <div className="w-20 h-20 bg-white/5 border border-white/10 rounded-[2rem] flex items-center justify-center mx-auto text-slate-700">
                      <BarChart3 size={32} />
                    </div>
                    <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-slate-500">
                      No activity recorded for this deck yet.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-8">
                    {activeTab === "DROPOFF" &&
                      criticalSlide &&
                      criticalSlide.dropOffPercent > 20 && (
                        <div className="p-4 rounded-md bg-red-500/10 border border-red-500/20 flex items-center gap-4">
                          <div className="w-10 h-10 rounded-md bg-red-500/20 text-red-400 flex items-center justify-center shrink-0 border border-red-500/30">
                            <AlertCircle size={20} />
                          </div>
                          <div>
                            <p className="text-xs font-semibold text-red-400 mb-0.5">
                              Critical Drop-off
                            </p>
                            <p className="text-sm text-slate-400 font-medium">
                              Slide{" "}
                              <span className="text-white font-bold">
                                {criticalSlide.page_number}
                              </span>{" "}
                              has a churn rate of{" "}
                              <span className="text-white font-bold">
                                {criticalSlide.dropOffPercent.toFixed(0)}%
                              </span>
                              .
                            </p>
                          </div>
                        </div>
                      )}

                    <div className="space-y-4">
                      {(activeTab === "DROPOFF" ? (dropOffStats as DropOffStat[]) : (stats as DeckPageStats[])).map(
                        (s: DeckPageStats | DropOffStat) => {
                          const avgTime =
                            s.total_views > 0
                              ? s.total_time_seconds / s.total_views
                              : 0;
                          const viewPercent = (s.total_views / maxViews) * 100;
                          const timePercent = (avgTime / maxTime) * 100;
                          const retentionPercent = (s as DropOffStat).dropOffPercent || 0;

                          const percentage =
                            activeTab === "VISITS"
                              ? viewPercent
                              : activeTab === "TIME"
                                ? timePercent
                                : retentionPercent;
                          const value =
                            activeTab === "VISITS"
                              ? s.total_views
                              : activeTab === "TIME"
                                ? `${avgTime.toFixed(1)}s`
                                : `${retentionPercent.toFixed(0)}%`;

                          const labelText =
                            activeTab === "VISITS"
                              ? s.total_views === 1
                                ? "Visit"
                                : "Visits"
                              : activeTab === "TIME"
                                ? "Duration"
                                : "Dropoff";

                          return (
                            <div
                              key={s.page_number}
                              className="flex items-center gap-4 group/row cursor-pointer"
                              tabIndex={0}
                            >
                              <span className="text-xs font-medium text-slate-500 w-10 shrink-0">
                                Pg {s.page_number}
                              </span>
                              <div className="flex-1 h-8 bg-surface-container rounded overflow-hidden border border-[#222]">
                                <motion.div
                                  initial={{ width: 0 }}
                                  animate={{
                                    width: `${Math.max(percentage, 2)}%`,
                                  }}
                                  transition={{
                                    duration: 1.2,
                                    ease: [0.16, 1, 0.3, 1],
                                  }}
                                  className={cn(
                                    "h-full flex items-center justify-end px-3 relative",
                                    activeTab === "VISITS"
                                      ? "bg-deckly-primary"
                                      : activeTab === "TIME"
                                        ? "bg-slate-700"
                                        : percentage > 30
                                          ? "bg-red-500"
                                          : "bg-deckly-primary/60",
                                  )}
                                  title={`${value} ${labelText}`}
                                >
                                  <span
                                    className={cn(
                                      "text-xs font-medium relative z-10 whitespace-nowrap",
                                      activeTab === "VISITS" || percentage > 30
                                        ? "text-slate-950"
                                        : "text-white",
                                    )}
                                  >
                                    {value}
                                    <span
                                      className={cn(
                                        "ml-1",
                                        percentage < 25
                                          ? "hidden md:group-hover/row:inline group-focus/row:inline group-active/row:inline"
                                          : "inline",
                                      )}
                                    >
                                      {labelText}
                                    </span>
                                  </span>
                                </motion.div>
                              </div>
                            </div>
                          );
                        },
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Download activity */}
          <div className="bg-surface-card rounded-lg p-4 md:p-8 shadow-sm">
            <div className="space-y-6">
              <div className="flex items-center gap-4">
                <div className="w-10 h-10 rounded-md bg-[#1a1a1a] border border-[#333] flex items-center justify-center text-deckly-primary">
                  <Download size={20} />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-white tracking-tight">Download Activity</h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {downloadAnalytics?.unique_downloaders ?? 0} unique downloader{(downloadAnalytics?.unique_downloaders ?? 0) === 1 ? "" : "s"}
                  </p>
                </div>
                <Badge className="ml-auto bg-deckly-primary text-slate-950 font-medium text-xs px-3 py-1 rounded">
                  {downloadAnalytics?.total_downloads ?? 0} downloads
                </Badge>
              </div>
              {downloaders.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500">No downloads recorded yet.</p>
              ) : (
                <div className="space-y-3">
                  {downloaders.map((downloader, index) => (
                    <div key={downloader.visitor_id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-md bg-surface-low px-4 py-3">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-white truncate">
                          {downloader.viewer_email?.toLowerCase() || `Anonymous Viewer ${index + 1}`}
                        </p>
                        <p className="text-xs text-slate-500 mt-1">
                          Last download {new Date(downloader.latest_download_at).toLocaleString()}
                        </p>
                      </div>
                      <Badge variant="outline" className="w-fit border-deckly-primary/30 text-deckly-primary">
                        {downloader.total_downloads} download{downloader.total_downloads === 1 ? "" : "s"}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
              {(downloadAnalytics?.data_room_downloads ?? 0) > 0 && (
                <p className="text-xs text-slate-500">
                  {downloadAnalytics!.data_room_downloads} download{downloadAnalytics!.data_room_downloads === 1 ? "" : "s"} came through data rooms; they are excluded from direct-link totals.
                </p>
              )}
            </div>
          </div>

          {/* Visitor Engagement Signals Section */}
          <div className="bg-surface-card rounded-lg p-4 md:p-8 shadow-sm">
            <div className="space-y-10 relative z-10">
              <div className="flex items-center gap-4">
                <div className="w-10 h-10 rounded-md bg-[#1a1a1a] border border-[#333] flex items-center justify-center text-deckly-primary">
                  <Users size={20} />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-white tracking-tight">
                    Visitor Signals
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Behavior-based interest discovery
                  </p>
                </div>
                {visitorSignals.length > 0 && (
                  <Badge className="md:ml-auto mt-2 md:mt-0 bg-deckly-primary text-slate-950 font-medium text-xs px-3 py-1 rounded w-fit">
                    {visitorSignals.length} Viewer
                    {visitorSignals.length !== 1 ? "s" : ""}
                  </Badge>
                )}
              </div>

              {signalsLoading ? (
                <div className="py-20 flex flex-col items-center gap-4 text-slate-700">
                  <div className="w-12 h-12 border-4 border-white/5 border-t-deckly-primary rounded-full animate-spin shadow-2xl shadow-deckly-primary/10" />
                  <p className="text-[10px] font-bold uppercase tracking-widest">
                    Analyzing deep signals...
                  </p>
                </div>
              ) : visitorSignals.length === 0 ? (
                <div className="py-20 text-center space-y-6">
                  <div className="w-24 h-24 bg-white/5 border border-white/10 rounded-[2.5rem] flex items-center justify-center mx-auto text-slate-700 relative">
                    <div className="absolute inset-0 bg-deckly-primary/5 blur-2xl rounded-full" />
                    <Users size={40} className="relative z-10" />
                  </div>
                  <div className="space-y-2">
                    <p className="text-sm font-bold text-slate-500 uppercase tracking-widest">
                      No signals identified yet
                    </p>
                    <p className="text-[10px] text-slate-700 max-w-xs mx-auto font-bold uppercase tracking-widest leading-loose">
                      Insights appear when visitors show deep interaction —
                      revisits, extended viewing, or specific bookmarks.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  {visitorSignals.map((visitor, idx) => (
                    <motion.div
                      key={visitor.visitorId}
                      initial={{ opacity: 0, scale: 0.98 }}
                      animate={{ opacity: 1, scale: 1 }}
                      transition={{ delay: idx * 0.05 }}
                      className={cn(
                        "rounded-md transition-all duration-200 overflow-hidden cursor-pointer",
                        expandedVisitor === visitor.visitorId
                          ? "bg-[#2a2a2a]"
                          : "bg-surface-low hover:bg-[#2a2a2a]",
                      )}
                      onClick={() =>
                        setExpandedVisitor(
                          expandedVisitor === visitor.visitorId
                            ? null
                            : visitor.visitorId,
                        )
                      }
                    >
                      <div className="p-4 md:p-6">
                        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-4">
                          <div className="flex items-center gap-4">
                            <div className="w-10 h-10 md:w-12 md:h-12 rounded-lg bg-background flex items-center justify-center shrink-0">
                              <span className="text-sm font-semibold text-deckly-primary">
                                V{idx + 1}
                              </span>
                            </div>
                            <div>
                              <p className="text-sm font-semibold text-white truncate max-w-[180px] md:max-w-xs">
                                {visitor.viewerEmail?.toLowerCase() ||
                                  `Anonymous Viewer`}
                              </p>
                              <div className="flex flex-wrap items-center gap-2 mt-1">
                                <span className="text-xs text-slate-500 font-medium">
                                  {visitor.totalVisits} Slides
                                </span>
                                <span className="w-1 h-1 rounded-full bg-[#333]" />
                                <span className="text-xs text-slate-500 font-medium">
                                  {visitor.totalTime}s Spend
                                </span>
                                <span className="w-1 h-1 rounded-full bg-[#333]" />
                                <span className="text-xs text-slate-500 font-medium">
                                  {visitor.distinctDays} Day
                                  {visitor.distinctDays > 1 ? "s" : ""}
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center justify-between md:justify-end gap-6 w-full md:w-auto">
                            <div className="text-right hidden md:block">
                              <p className="text-[9px] font-bold uppercase tracking-widest text-slate-600">
                                Intensity
                              </p>
                              <div className="flex gap-0.5 mt-1.5">
                                {[1, 2, 3, 4, 5].map((i) => (
                                  <div
                                    key={i}
                                    className={cn(
                                      "w-3 h-1 rounded-full",
                                      i <= visitor.signals.length
                                        ? "bg-deckly-primary"
                                        : "bg-[#222]",
                                    )}
                                  />
                                ))}
                              </div>
                            </div>
                            <div
                              className={cn(
                                "w-10 h-10 rounded-xl bg-white/5 flex items-center justify-center transition-all",
                                expandedVisitor === visitor.visitorId &&
                                  "bg-deckly-primary text-slate-950",
                              )}
                            >
                              <ChevronDown
                                size={18}
                                className={cn(
                                  "transition-transform duration-500",
                                  expandedVisitor === visitor.visitorId &&
                                    "rotate-180",
                                )}
                              />
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-2.5">
                          {visitor.signals.map((signal) => (
                            <InterestSignalBadge key={signal} signal={signal} />
                          ))}
                        </div>
                      </div>

                      <AnimatePresence>
                        {expandedVisitor === visitor.visitorId &&
                          visitor.slideBreakdown.length > 0 && (
                            <motion.div
                              initial={{ height: 0, opacity: 0 }}
                              animate={{ height: "auto", opacity: 1 }}
                              exit={{ height: 0, opacity: 0 }}
                              transition={{
                                duration: 0.5,
                                ease: [0.16, 1, 0.3, 1],
                              }}
                              className="bg-black/20 border-t border-white/5"
                            >
                              <div className="p-6">
                                <p className="text-xs font-semibold text-slate-400 mb-6">
                                  Deep Interaction Timeline
                                </p>
                                <div className="flex items-end gap-1.5 h-[200px] overflow-x-auto pb-8 scrollbar-hide relative group/chart">
                                  {(() => {
                                    const maxT = Math.max(
                                      ...visitor.slideBreakdown.map(
                                        (s) => s.time,
                                      ),
                                      1,
                                    );
                                    return visitor.slideBreakdown.map(
                                      (slide) => {
                                        const percent =
                                          (slide.time / maxT) * 100;
                                        const mins = Math.floor(
                                          slide.time / 60,
                                        );
                                        const secs = slide.time % 60;
                                        const tLabel =
                                          mins > 0
                                            ? `${mins}m ${secs}s`
                                            : `${secs}s`;
                                        return (
                                          <div
                                            key={slide.page}
                                            className="flex flex-col items-center flex-1 min-w-[32px] group/bar relative h-full justify-end"
                                          >
                                            <div className="absolute -top-6 opacity-0 group-hover/bar:opacity-100 transition-opacity whitespace-nowrap">
                                              <span className="text-[9px] font-bold text-deckly-primary bg-deckly-primary/10 px-2 py-1 rounded border border-deckly-primary/20">
                                                {tLabel}
                                              </span>
                                            </div>
                                            <motion.div
                                              initial={{ height: 0 }}
                                              animate={{
                                                height: `${Math.max(percent, 4)}%`,
                                              }}
                                              transition={{
                                                duration: 0.8,
                                                delay: slide.page * 0.02,
                                              }}
                                              className={cn(
                                                "w-full rounded-t-lg transition-all duration-300 relative overflow-hidden",
                                                percent > 70
                                                  ? "bg-deckly-primary"
                                                  : percent > 30
                                                    ? "bg-emerald-500"
                                                    : "bg-emerald-800",
                                              )}
                                            ></motion.div>
                                            <span className="text-[9px] font-bold text-slate-700 mt-2 absolute -bottom-5">
                                              P{slide.page}
                                            </span>
                                          </div>
                                        );
                                      },
                                    );
                                  })()}
                                </div>
                              </div>
                            </motion.div>
                          )}
                      </AnimatePresence>
                    </motion.div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </WorkspaceShell>
  );
}

function StatItem({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
}) {
  return <AnalyticsStatCard icon={icon} label={label} value={value} />;
}
