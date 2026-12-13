import { productAnalytics } from "../services/productAnalytics";
import { useProductMilestone } from "../hooks/useProductMilestone";
import { useState, useMemo } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "../components/ui/tabs";
import { rowAction } from "../components/ui/button-variants";
import { toast } from "sonner";
import {
  Eye,
  ArrowLeft,
  Bookmark,
  MessageSquare,
  AlertCircle,
  Clock,
  BarChart3,
  FileText,
  Loader2,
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
import { Button } from "../components/ui/button";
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
import { duration } from "../components/analytics/duration";
import { MetricBar, muted, panel, SectionTitle, SlideChart, VisitorActivity } from "../components/analytics/DeckInsights";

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
  const [showDownloads, setShowDownloads] = useState(false);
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
  const deckErrorDetails = deckError as { code?: string; status?: number } | null;
  const isAuthOrNotFoundError = deckError && (
    deckErrorDetails?.code === "PGRST116" ||
    deckErrorDetails?.code === "42501" ||
    deckErrorDetails?.status === 401 ||
    deckErrorDetails?.status === 403 ||
    deckErrorDetails?.status === 404 ||
    errorMsg.includes("not authenticated") ||
    errorMsg.includes("unauthorized") ||
    errorMsg.includes("forbidden") ||
    errorMsg.includes("access denied") ||
    errorMsg.includes("permission denied") ||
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
  useProductMilestone("creator_analytics_loaded", deckId, canViewAnalytics && linksReady && !loading, analyticsContext);
  useProductMilestone("creator_analytics_failed", deckId, !deck && Boolean(hasLoadingError), { ...analyticsContext, failure_code: "deck_load_failed" });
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
  const tabs = [
    { id: "VISITS", label: "Visits" },
    ...(canUsePageAnalytics ? [
      { id: "TIME", label: "Duration", shortLabel: "Time" },
      { id: "DROPOFF", label: "Drop-off" },
    ] : []),
    { id: "SAVES", label: "Saves", shortLabel: "Saved" },
    ...(canUsePageAnalytics ? [{ id: "LOCATION", label: "Locations" }] : []),
    { id: "LINKS", label: "Links" },
  ];

  if (loading) {
    return (
      <WorkspaceShell title="Deck Analytics">
        <div className="flex-1 flex flex-col items-center justify-center py-40 gap-4 text-ui-muted">
          <div className="w-10 h-10 border-2 border-ui-primary/20 border-t-ui-primary rounded-full animate-spin" />
          <p className="text-sm font-medium">
            Loading analytics…
          </p>
        </div>
      </WorkspaceShell>
    );
  }

  if (hasLoadingError) {
    return (
      <WorkspaceShell title="Deck Analytics">
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-ui-surface border border-ui-border rounded-card p-12 text-center shadow-sm">
            <div className="w-20 h-20 bg-ui-destructive/10 rounded-full flex items-center justify-center text-ui-destructive mx-auto mb-8">
              <AlertCircle size={40} />
            </div>
            <h2 className="text-3xl font-bold text-ui-text tracking-tight mb-4">
              Loading Error
            </h2>
            <p className="text-ui-muted font-medium leading-relaxed mb-10">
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
          <div className="max-w-md w-full bg-ui-surface border border-ui-border rounded-card p-12 text-center shadow-sm">
            <div className="w-20 h-20 bg-ui-destructive/10 rounded-full flex items-center justify-center text-ui-destructive mx-auto mb-8">
              <AlertCircle size={40} />
            </div>
            <h2 className="text-3xl font-bold text-ui-text tracking-tight mb-4">
              Access Restricted
            </h2>
            <p className="text-ui-muted font-medium leading-relaxed mb-10">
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

  const engaged = visitorSignals.filter(visitor => visitor.isEngaged).length;
  const current = tabs.some(tab => tab.id === activeTab) ? activeTab : "VISITS";
  const summary = [
    { label: "Unique visitors", value: uniqueVisitors.toLocaleString(), icon: Eye },
    { label: "Avg. time per visitor", value: canUsePageAnalytics && uniqueVisitors ? duration(totalSeconds / uniqueVisitors) : "—", icon: Clock },
    { label: "Saves", value: totalSaves.toLocaleString(), icon: Bookmark },
    { label: "Engaged visitors", value: canUseVisitorSignals ? engaged.toLocaleString() : "—", icon: MessageSquare },
    { label: "Downloads", value: (downloadAnalytics?.total_downloads ?? 0).toLocaleString(), icon: Download },
  ];
  const formatDate = (date: string) => new Date(date).toLocaleString("en-GB", {
    day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
  });
  const locations: { title: string; rows: (CountryStat | CityStat)[] }[] = [
    { title: "Countries", rows: locationData?.countries ?? [] },
    { title: "Cities", rows: locationData?.cities ?? [] },
  ];

  return (
    <WorkspaceShell title={`${deck?.title || "Deck"} Analytics`}>
      <div className="mx-auto w-full max-w-[1200px] min-w-0 space-y-5 px-4 py-6 text-ui-text md:px-6 md:py-8">
        <div className="flex items-center justify-between gap-3 [&>div]:min-w-0">
          <div className="flex items-center gap-3">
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
                  {deck?.description || "Document analytics"}
                </p>
              </div>
            </div>
          </div>
          {isRefreshing && <Loader2 size={17} aria-label="Refreshing analytics" className="shrink-0 animate-spin text-ui-muted" />}
        </div>

        <dl className="grid grid-cols-2 gap-3 md:grid-cols-5">
          {summary.map(({ label, value, icon: Icon }) => (
            <div key={label} className={cn(panel, "p-4 last:col-span-2 md:last:col-span-1 lg:p-5")}>
              <dt className="flex items-center gap-2 text-[13px] font-medium text-ui-muted">
                <Icon size={17} className="shrink-0 text-ui-primary" />{label}
              </dt>
              <dd className="mt-2 text-2xl font-semibold tabular-nums tracking-tight">{value}</dd>
            </div>
          ))}
        </dl>
        {!canUsePageAnalytics && !pageAnalytics.isLoading && (
          <FeatureGate analyticsContext={analyticsContext} upgradeSource="document_analytics_gate"
            access={pageAnalytics.access} onUpgrade={() => navigate(buildUpgradeUrl("document_analytics_gate"))} />
        )}
        <Tabs value={current} onValueChange={value => {
          productAnalytics.capture("creator_analytics_tab_selected", { ...analyticsContext, tab: value });
          setActiveTab(value as typeof activeTab);
        }} className={cn(panel, "p-4 sm:p-6")}>
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-ui-border pb-4">
            <h2 className="flex items-center gap-2 text-base font-semibold tracking-tight">
              <BarChart3 size={19} className="text-ui-primary" />Document engagement
            </h2>
            <TabsList aria-label="Engagement metrics" className="grid h-auto w-full grid-cols-3 gap-1 bg-ui-subtle p-1 sm:flex sm:w-auto">
              {tabs.map(tab => (
                <TabsTrigger key={tab.id} value={tab.id}
                  className="px-2 py-2 text-[13px] text-ui-muted hover:text-ui-text data-[state=active]:bg-ui-primary data-[state=active]:text-ui-primary-text sm:px-3">
                  {tab.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
          <TabsContent value={current} key={current} className="mt-5">
            {current === "SAVES" ? (
              !bookmarks.length ? <p className={muted}>No one has saved this deck yet.</p> :
              <div className="max-h-96 divide-y divide-ui-border overflow-y-auto">
                {bookmarks.map((entry: unknown, i: number) => {
                  const saved = entry as BookmarkData;
                  return (
                    <div key={i} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                      <span className="flex min-w-0 items-center gap-2 font-medium">
                        <Bookmark size={16} className="shrink-0 text-ui-primary" />
                        <span className="break-all">{saved.profiles?.full_name || "Anonymous visitor"}</span>
                      </span>
                      <span className={muted}>Saved {formatDate(saved.created_at)}</span>
                    </div>
                  );
                })}
              </div>
            ) : current === "LINKS" ? (
              linksLoading ? (
                <p className={muted}>Loading links…</p>
              ) : linksError ? (
                <div className="flex items-center gap-3 text-sm">Could not load links.
                  <Button variant="outline" size="sm" className="text-ui-text hover:text-ui-text" onClick={() => void refetchLinkStats()}>Retry</Button>
                </div>
              ) : linkStats.length === 0 ? (
                <p className={muted}>No sharing links yet.</p>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-3">
                    <p className={muted}>Conversion is the share of unique link visitors who downloaded the deck.</p>
                    <label className="flex items-center gap-2 text-[13px] text-ui-muted">Sort by
                      <select className="rounded-md border border-ui-border bg-ui-surface px-3 py-2 text-ui-text"
                        value={linkSort} onChange={e => setLinkSort(e.target.value as typeof linkSort)}>
                        <option value="views">Views</option><option value="downloads">Downloads</option><option value="conversion">Conversion</option>
                      </select>
                    </label>
                  </div>
                  {sortedLinkStats.map((link: DeckLinkStats) => {
                    const counts = downloadsByLink.get(link.link_id);
                    const conversion = link.unique_visitors ? ((counts?.unique_downloaders ?? 0) / link.unique_visitors * 100).toFixed(1) + "%" : "—";
                    const shareUrl = getReadyDeckLinkShareUrl(
                      profile?.handle,
                      link.link_alias || deck?.slug,
                    );
                    const avgTime = link.total_views > 0
                      ? duration(link.total_time_seconds / link.total_views)
                      : "—";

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
                      <div key={link.link_id} className="flex min-w-0 flex-col gap-4 border-t border-ui-border py-4 last:pb-0 lg:flex-row lg:items-center">
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                              <span className="truncate">{link.link_name}</span>
                              {link.is_primary && <span className="rounded-md bg-ui-subtle px-2 py-0.5 text-xs font-medium">Primary</span>}
                              <span className="flex items-center gap-1.5 text-xs font-medium text-ui-muted">
                                <span className={cn("size-1.5 rounded-full", link.is_enabled ? "bg-ui-primary" : "bg-ui-muted")} />
                                {link.is_enabled ? "Active" : "Disabled"}
                              </span>
                            </div>
                            <p className={cn(muted, "mt-1 truncate")} title={shareUrl || undefined}>{shareUrl || "Link unavailable"}</p>
                          </div>
                          <button className={rowAction()} onClick={handleCopy} disabled={!shareUrl} aria-label={`Copy ${link.link_name}`} title="Copy link"><Copy /></button>
                          {shareUrl && <a href={shareUrl} target="_blank" rel="noopener noreferrer" className={rowAction()} aria-label={`Open ${link.link_name}`} title="Open in new tab"><ExternalLink /></a>}
                        </div>
                        <dl className="grid grid-cols-3 gap-3 sm:grid-cols-5 lg:w-[56%]">
                          {[["Views", link.total_views], ["Visitors", link.unique_visitors], ["Avg. per view", avgTime], ["Downloads", counts?.total_downloads ?? 0], ["Conversion", conversion]].map(([key, value]) => (
                            <div key={key}><dt className="text-xs text-ui-muted">{key}</dt><dd className="mt-1 text-sm font-semibold tabular-nums">{value}</dd></div>
                          ))}
                        </dl>
                      </div>
                    );
                  })}
                </>
              )
            ) : current === "LOCATION" ? (
              <div className="grid gap-6 md:grid-cols-2">
                {locations.map(({ title, rows }) => (
                  <div key={title} className="min-w-0">
                    <h3 className="mb-2 text-sm font-semibold">{title} by slide views</h3>
                    {!rows.length && <p className={muted}>No location data yet.</p>}
                    <div className="max-h-80 overflow-y-auto">
                      {rows.map(row => (
                        <MetricBar key={JSON.stringify(row)} label={"country" in row ? row.name + ", " + row.country : row.name}
                          fraction={row.count / Math.max(1, rows[0].count)} value={row.count.toLocaleString()} />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ) : canUsePageAnalytics ? (
              <SlideChart stats={stats} mode={current} />
            ) : <p className={muted}>Slide views require page analytics.</p>}
          </TabsContent>
        </Tabs>
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]">
          {canUseVisitorSignals ? (
            <VisitorActivity visitors={visitorSignals} loading={signalsLoading} key={deckId} />
          ) : !visitorSignalsFeature.isLoading && (
            <FeatureGate analyticsContext={analyticsContext} upgradeSource="document_analytics_gate"
              access={visitorSignalsFeature.access} onUpgrade={() => navigate(buildUpgradeUrl("document_analytics_gate"))} />
          )}
          <section className={panel}>
            <div className="p-4 sm:p-5">
              <SectionTitle icon={<Download size={18} />} title="Download activity"
                detail={`${downloadAnalytics?.total_downloads ?? 0} downloads · ${downloadAnalytics?.unique_downloaders ?? 0} unique downloaders`} />
            </div>
            {downloaders.length === 0 ? (
              <p className={cn(muted, "px-5 pb-5")}>No downloads yet.</p>
            ) : (
              <div className="divide-y divide-ui-border border-t border-ui-border">
                {downloaders.map((downloader, index) => (
                  <div key={downloader.visitor_id} className={cn("flex items-center gap-3 px-4 py-3.5 sm:px-5", !showDownloads && index >= 8 && "hidden")}>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium" title={downloader.viewer_email || undefined}>{downloader.viewer_email || `Anonymous visitor ${index + 1}`}</p>
                      <p className="mt-1 text-xs text-ui-muted">Last download {formatDate(downloader.latest_download_at)}</p>
                    </div>
                    <span className="flex shrink-0 items-center gap-1.5 rounded-md bg-ui-subtle px-2 py-1 text-sm font-semibold tabular-nums" aria-label={`${downloader.total_downloads} downloads`}>
                      <Download size={14} className="text-ui-muted" />{downloader.total_downloads}
                    </span>
                  </div>
                ))}
              </div>
            )}
            {downloaders.length > 8 && <div className="border-t border-ui-border p-4 text-right">
              <Button variant="outline" size="sm" className="text-ui-text hover:text-ui-text" onClick={() => setShowDownloads(!showDownloads)}>{showDownloads ? "Show fewer" : `Show ${downloaders.length - 8} more`}</Button>
            </div>}
            {downloadAnalytics?.downloaders_truncated && <p className={cn(muted, "px-5 pb-4")}>Only the most recent downloaders are listed.</p>}
            {!!downloadAnalytics?.data_room_downloads && <p className={cn(muted, "px-5 pb-4")}>Data room downloads ({downloadAnalytics.data_room_downloads}) are excluded from link totals.</p>}
          </section>
        </div>
      </div>
    </WorkspaceShell>
  );
}
