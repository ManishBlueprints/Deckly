import { useProductMilestone } from "../../../hooks/useProductMilestone";
import { productAnalytics, type FeatureContext } from "../../../services/productAnalytics";
import { useMemo, useState } from "react";
import { motion } from "framer-motion";
import { BarChart3, Clock, Download, Eye, Globe, MapPin, Users, ChevronDown } from "lucide-react";
import { Badge } from "../../ui/badge";
import { VisitorSignal } from "../../../services/interestSignalService";
import { cn } from "@/lib/utils";
import {
  AnalyticsEmptyState,
  AnalyticsLocationColumn,
  AnalyticsMetricRow,
  AnalyticsSectionHeader,
  AnalyticsStatCard,
  AnalyticsTabs,
} from "../../analytics/AnalyticsPrimitives";
import type {
  DataRoomDownloadAnalytics,
  DocumentDownloadSummary,
} from "../../../types";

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

interface RoomLocations {
  countries: CountryStat[];
  cities: CityStat[];
}

interface RoomDocumentStat {
  deckId: string;
  title: string;
  totalViews: number;
  totalTimeSeconds: number;
  uniqueVisitors: number;
}

interface DataRoomAnalyticsPanelProps {
  analyticsContext: FeatureContext;
  analyticsReady: boolean;
  analyticsFailed: boolean;
  totalVisitors: number;
  totalViews: number;
  totalTimeSeconds: number;
  roomLocations: RoomLocations;
  roomDocumentStats: RoomDocumentStat[];
  downloadFailed: boolean;
  onRetryVisits: () => void;
  onRetryDownloads: () => void;
  roomSignals: VisitorSignal[];
  onLoadMoreVisitors?: () => void;
  loadingVisitors?: boolean;
  downloadAnalytics: DataRoomDownloadAnalytics;
  downloadLoading?: boolean;
  isLoadingMoreDownloaders?: boolean;
  onLoadMoreDownloaders?: () => void;
}

type TabKey = "VISITS" | "TIME" | "LOCATION" | "DOWNLOADS";
type RoomVisitorActivity = VisitorSignal & {
  totalDownloads: number;
  latestDownloadAt: string | null;
  downloadedDocuments: DocumentDownloadSummary[];
};

function formatDownloadDate(value: unknown): string {
  if (typeof value !== "string" || !value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString();
}

export function DataRoomAnalyticsPanel({
  analyticsContext, analyticsReady, analyticsFailed,
  totalVisitors,
  totalViews,
  totalTimeSeconds,
  roomLocations,
  roomDocumentStats,
  downloadFailed,
  onRetryVisits,
  onRetryDownloads,
  roomSignals,
  onLoadMoreVisitors,
  loadingVisitors,
  downloadAnalytics,
  downloadLoading = false,
  isLoadingMoreDownloaders = false,
  onLoadMoreDownloaders,
}: DataRoomAnalyticsPanelProps) {
  const [selectedTab, setActiveTab] = useState<TabKey>("VISITS");
  const activeTab = analyticsReady ? selectedTab : "DOWNLOADS";
  const downloadsReady = !downloadLoading && !downloadFailed;
  const [expandedVisitor, setExpandedVisitor] = useState<string | null>(null);

  useProductMilestone("creator_analytics_viewed", analyticsContext.room_id, true, analyticsContext);
  useProductMilestone("creator_analytics_loaded", analyticsContext.room_id, analyticsReady, analyticsContext);
  useProductMilestone("creator_analytics_failed", analyticsContext.room_id, analyticsFailed, { ...analyticsContext, failure_code: "analytics_load_failed" });
  const avgTimePerView = totalViews > 0 ? totalTimeSeconds / totalViews : 0;
  const maxViews = useMemo(
    () => Math.max(...roomDocumentStats.map((s) => s.totalViews), 1),
    [roomDocumentStats],
  );
  const maxTime = useMemo(
    () => Math.max(...roomDocumentStats.map((s) => s.totalTimeSeconds), 1),
    [roomDocumentStats],
  );
  const maxDownloads = useMemo(
    () => Math.max(...downloadAnalytics.documents.map((doc) => doc.total_downloads), 1),
    [downloadAnalytics.documents],
  );
  const roomDocumentLookup = useMemo(
    () => new Map(roomDocumentStats.map((doc) => [doc.deckId, doc.title])),
    [roomDocumentStats],
  );
  const visitorActivity = useMemo<RoomVisitorActivity[]>(() => {
    const visitors = new Map<string, RoomVisitorActivity>();

    for (const visitor of roomSignals) {
      visitors.set(visitor.visitorId, {
        ...visitor,
        totalDownloads: 0,
        latestDownloadAt: null,
        downloadedDocuments: [],
      });
    }

    for (const downloader of downloadsReady ? downloadAnalytics.downloaders : []) {
      const existingVisitor = visitors.get(downloader.visitor_id);
      const downloadedDocuments = downloader.downloaded_documents ?? [];

      if (existingVisitor) {
        visitors.set(downloader.visitor_id, {
          ...existingVisitor,
          viewerEmail: existingVisitor.viewerEmail ?? downloader.viewer_email,
          totalDownloads: downloader.total_downloads,
          latestDownloadAt: downloader.latest_download_at,
          downloadedDocuments,
        });
        continue;
      }

      visitors.set(downloader.visitor_id, {
        visitorId: downloader.visitor_id,
        viewerEmail: downloader.viewer_email,
        totalVisits: 0,
        totalTime: 0,
        distinctDays: 0,
        deepSlides: 0,
        daysBetweenFirstAndLast: null,
        signals: [],
        slideBreakdown: [],
        deckBreakdown: [],
        isEngaged: false,
        totalDownloads: downloader.total_downloads,
        latestDownloadAt: downloader.latest_download_at,
        downloadedDocuments,
      });
    }

    return [...visitors.values()].sort(
      (left, right) =>
        right.totalDownloads - left.totalDownloads ||
        right.totalVisits - left.totalVisits ||
        right.totalTime - left.totalTime,
    );
  }, [downloadAnalytics.downloaders, downloadsReady, roomSignals]);

  const sortedDocs = useMemo(() => {
    const docs = [...roomDocumentStats];
    return docs.sort((a, b) => {
      if (activeTab === "TIME") {
        return b.totalTimeSeconds - a.totalTimeSeconds || b.totalViews - a.totalViews;
      }
      return b.totalViews - a.totalViews || b.totalTimeSeconds - a.totalTimeSeconds;
    });
  }, [activeTab, roomDocumentStats]);

  return (
    <div className="max-w-5xl mx-auto px-4 md:px-6 py-8 md:py-16 space-y-8 md:space-y-16">
      {!analyticsReady && (analyticsFailed ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-ui-border bg-ui-surface p-4 text-sm text-ui-text">
          Could not load visit and visitor analytics.
          <button type="button" className="font-semibold underline" onClick={onRetryVisits}>Retry visits</button>
        </div>
      ) : <p role="status">Loading visit analytics…</p>)}
      {downloadFailed && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-ui-border bg-ui-surface p-4 text-sm text-ui-text">
          Could not load download analytics.
          <button type="button" className="font-semibold underline" onClick={onRetryDownloads}>Retry downloads</button>
        </div>
      )}
      {/* Top stat row */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        {analyticsReady && <>
          <AnalyticsStatCard icon={<Eye size={16} />} label="Total Views" value={totalViews.toLocaleString()} />
          <AnalyticsStatCard icon={<Clock size={16} />} label="Total Time" value={`${Math.round(totalTimeSeconds)}s`} />
          <AnalyticsStatCard icon={<Users size={16} />} label="Unique Visitors" value={totalVisitors.toLocaleString()} />
          <AnalyticsStatCard icon={<BarChart3 size={16} />} label="Avg Session" value={`${avgTimePerView.toFixed(1)}s`} />
        </>}
        <AnalyticsStatCard icon={<Download size={16} />} label="Downloads" value={downloadsReady ? downloadAnalytics.total_downloads.toLocaleString() : "—"} />
      </div>

      {/* Document engagement */}
      {(analyticsReady || downloadsReady) && <div className="bg-surface-card rounded-lg p-4 md:p-8 shadow-sm">
        <div className="flex flex-col space-y-8">
          <AnalyticsSectionHeader
            icon={<BarChart3 size={16} className="text-primary" />}
            title={analyticsReady ? "Engagement per Document" : "Downloads per Document"}
            tabs={analyticsReady && (
              <AnalyticsTabs
                value={activeTab}
                onValueChange={(v) => { productAnalytics.capture("creator_analytics_tab_selected", { ...analyticsContext, tab: v }); setActiveTab(v as TabKey); }}
                className="w-full md:w-auto"
                tabs={[
                  { value: "VISITS", label: "Visits" },
                  { value: "TIME", label: "Duration" },
                  { value: "LOCATION", label: "Location" },
                  { value: "DOWNLOADS", label: "Downloads" },
                ]}
              />
            )}
          />

          <div className="space-y-6 max-w-4xl mx-auto w-full pt-8">
            {activeTab === "LOCATION" ? (
              !roomLocations ||
              (roomLocations.countries.length === 0 &&
                roomLocations.cities.length === 0) ? (
                <AnalyticsEmptyState
                  icon={<Globe size={32} />}
                  text="No location data captured yet."
                />
              ) : (
                <div className="grid md:grid-cols-2 gap-12">
                  <AnalyticsLocationColumn
                    icon={<Globe size={14} className="text-primary" />}
                    title="Top Countries"
                    items={roomLocations.countries}
                    max={roomLocations.countries[0]?.count || 1}
                    renderLabel={(item) => item.name}
                    barClassName="bg-primary"
                  />
                  <AnalyticsLocationColumn
                    icon={<MapPin size={14} className="text-primary" />}
                    title="Top Cities"
                    items={roomLocations.cities}
                    max={roomLocations.cities[0]?.count || 1}
                    renderLabel={(item) => item.name}
                    barClassName="bg-surface-high"
                  />
                </div>
              )
            ) : activeTab === "DOWNLOADS" ? (
              downloadLoading ? (
                <div className="flex items-center justify-center gap-3 py-12 text-sm text-muted-foreground">
                  <div className="h-5 w-5 animate-spin rounded-full border-2 border-primary/20 border-t-primary" />
                  Loading download analytics...
                </div>
              ) : downloadFailed ? (
                <p className="text-sm text-ui-muted">Download data is unavailable.</p>
              ) : downloadAnalytics.documents.length === 0 ? (
                <AnalyticsEmptyState icon={<Download size={32} />} text="No downloads recorded from this data room yet." />
              ) : (
                <div className="space-y-4 md:space-y-5">
                  {downloadAnalytics.documents.map((doc) => (
                    <AnalyticsMetricRow
                      key={doc.deck_id}
                      leftLabel={<span className="min-w-0 text-xs md:text-sm text-muted-foreground truncate" title={doc.title}>{doc.title}</span>}
                      valueLabel={`${doc.total_downloads} Download${doc.total_downloads === 1 ? "" : "s"} · ${doc.unique_downloaders} viewer${doc.unique_downloaders === 1 ? "" : "s"}`}
                      percent={(doc.total_downloads / maxDownloads) * 100}
                      barClassName="bg-primary"
                      valueClassName="text-primary-foreground"
                      title={doc.latest_download_at ? `Last downloaded ${new Date(doc.latest_download_at).toLocaleString()}` : doc.title}
                    />
                  ))}
                </div>
              )
            ) : roomDocumentStats.length === 0 ? (
              <AnalyticsEmptyState
                icon={<BarChart3 size={32} />}
                text="No document activity recorded yet."
              />
            ) : (
              <div className="space-y-4 md:space-y-5">
                {sortedDocs.map((doc) => {
                  const value =
                    activeTab === "TIME" ? doc.totalTimeSeconds : doc.totalViews;
                  const percent =
                    activeTab === "TIME"
                      ? (value / maxTime) * 100
                      : (value / maxViews) * 100;
                  const suffix = activeTab === "TIME" ? "s" : " Visits";
                  const barColor =
                    activeTab === "TIME" ? "bg-[#334155]" : "bg-primary";

                  return (
                    <AnalyticsMetricRow
                      key={doc.deckId}
                      leftLabel={
                        <span
                          className="min-w-0 text-xs md:text-sm text-muted-foreground truncate"
                          title={doc.title}
                        >
                          {doc.title}
                        </span>
                      }
                      valueLabel={
                        activeTab === "TIME"
                          ? `${Math.round(doc.totalTimeSeconds)}${suffix}`
                          : `${doc.totalViews}${suffix}`
                      }
                      percent={percent}
                      barClassName={barColor}
                      valueClassName={cn(
                        activeTab === "TIME"
                          ? "text-foreground"
                          : "text-primary-foreground",
                      )}
                      title={doc.title}
                    />
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>}

      {!downloadFailed && <div className="bg-surface-card rounded-lg p-4 md:p-8 shadow-sm">
        <div className="flex items-center gap-4 mb-6">
          <div className="w-10 h-10 rounded-md bg-surface-lowest flex items-center justify-center text-primary"><Download size={20} /></div>
          <div>
            <h3 className="text-sm font-semibold text-foreground tracking-tight">Downloaders</h3>
            <p className="text-xs text-muted-foreground mt-0.5">People who downloaded files through this room</p>
          </div>
          {downloadsReady && <Badge className="ml-auto bg-primary text-primary-foreground">{downloadAnalytics.unique_downloaders} viewer{downloadAnalytics.unique_downloaders === 1 ? "" : "s"}</Badge>}
        </div>
        {downloadLoading ? (
          <div className="flex items-center justify-center gap-3 py-12 text-sm text-muted-foreground">
            <div className="h-5 w-5 animate-spin rounded-full border-2 border-primary/20 border-t-primary" />
            Loading downloaders...
          </div>
        ) : downloadAnalytics.downloaders.length === 0 ? (
          <AnalyticsEmptyState icon={<Download size={32} />} text="No download activity recorded yet." />
        ) : (
          <div className="space-y-3">
            {downloadAnalytics.downloaders.map((downloader, index) => (
              <div key={downloader.visitor_id} className="flex items-center justify-between gap-4 rounded-md bg-surface-low px-4 py-3">
                <div className="min-w-0"><p className="text-sm font-semibold text-foreground truncate">{downloader.viewer_email?.toLowerCase() || `Anonymous Viewer ${index + 1}`}</p><p className="text-xs text-muted-foreground mt-1">Last download {formatDownloadDate(downloader.latest_download_at)}</p></div>
                <span className="text-xs font-semibold text-primary whitespace-nowrap">{downloader.total_downloads} download{downloader.total_downloads === 1 ? "" : "s"}</span>
              </div>
            ))}
          </div>
        )}
        {!downloadLoading && downloadAnalytics.downloaders_truncated && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
            <p>
              Showing {downloadAnalytics.downloaders.length} of {downloadAnalytics.unique_downloaders} downloaders.
            </p>
            {onLoadMoreDownloaders && (
              <button
                type="button"
                onClick={onLoadMoreDownloaders}
                disabled={isLoadingMoreDownloaders}
                className="font-semibold text-primary transition-colors hover:text-primary/80 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isLoadingMoreDownloaders ? "Loading..." : "Load more"}
              </button>
            )}
          </div>
        )}
      </div>}

      {/* Visitor signals */}
      {analyticsReady && <div className="bg-surface-card rounded-lg p-4 md:p-8 shadow-sm">
        <div className="space-y-8 relative z-10">
          <div className="flex items-center gap-4">
            <div className="w-10 h-10 rounded-md bg-surface-lowest flex items-center justify-center text-primary">
              <Users size={20} />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-foreground tracking-tight">
                Individual Visitors
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Visitor activity and downloads by deck
              </p>
            </div>
            {visitorActivity.length > 0 && (
              <Badge className="ml-auto bg-primary text-primary-foreground font-medium text-xs px-3 py-1 rounded w-fit">
                {visitorActivity.length} Viewer{visitorActivity.length !== 1 ? "s" : ""}
                {onLoadMoreVisitors || onLoadMoreDownloaders ? " loaded" : ""}
              </Badge>
            )}
          </div>

          {downloadLoading ? (
            <div className="py-20 flex flex-col items-center gap-4 text-muted-foreground">
              <div className="w-12 h-12 border-4 border-border border-t-primary rounded-full animate-spin" />
              <p className="text-[10px] font-bold uppercase tracking-widest">
                Loading visitor activity...
              </p>
            </div>
          ) : visitorActivity.length === 0 ? (
            <AnalyticsEmptyState
              icon={<Users size={32} />}
              text={downloadFailed ? "No visits recorded yet." : "No visitor activity recorded yet."}
            />
          ) : (
            <div className="space-y-4">
              {visitorActivity.map((visitor, idx) => {
                const isOpen = expandedVisitor === visitor.visitorId;
                const deckBreakdown = visitor.deckBreakdown ?? [];
                const documentCount = new Set([
                  ...deckBreakdown.map((deck) => deck.deckId),
                  ...visitor.downloadedDocuments.map((document) => document.deck_id),
                ]).size;

                return (
                  <motion.div
                    key={visitor.visitorId}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: idx * 0.05 }}
                    className={cn(
                      "rounded-md overflow-hidden",
                      isOpen ? "bg-surface-highest" : "bg-surface-low",
                    )}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedVisitor(isOpen ? null : visitor.visitorId)
                      }
                      className={cn(
                        "w-full text-left p-4 md:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4 transition-colors",
                        isOpen ? "bg-surface-highest" : "hover:bg-surface-high/40",
                      )}
                    >
                      <div className="flex items-center gap-4 min-w-0">
                        <div className="w-10 h-10 md:w-12 md:h-12 rounded-lg bg-surface-card flex items-center justify-center shrink-0">
                          <span className="text-sm font-semibold text-primary">
                            V{idx + 1}
                          </span>
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-foreground truncate max-w-[180px] md:max-w-xs">
                            {visitor.viewerEmail?.toLowerCase() ||
                              "Anonymous Viewer"}
                          </p>
                          <div className="flex flex-wrap items-center gap-2 mt-1">
                            <span className="text-xs text-muted-foreground font-medium">
                              {visitor.totalVisits} Views
                            </span>
                            <span className="w-1 h-1 rounded-full bg-border" />
                            <span className="text-xs text-muted-foreground font-medium">
                              {visitor.totalTime}s Spend
                            </span>
                            <span className="w-1 h-1 rounded-full bg-border" />
                            <span className="text-xs text-muted-foreground font-medium">
                              {visitor.distinctDays} Day
                              {visitor.distinctDays !== 1 ? "s" : ""}
                            </span>
                            {visitor.totalDownloads > 0 && (
                              <>
                                <span className="w-1 h-1 rounded-full bg-border" />
                                <span className="text-xs text-muted-foreground font-medium">
                                  {visitor.totalDownloads} Download{visitor.totalDownloads !== 1 ? "s" : ""}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between md:justify-end gap-4 w-full md:w-auto">
                        <div className="text-right hidden md:block">
                          <p className="text-[9px] font-bold uppercase tracking-widest text-muted-foreground">
                            Decks
                          </p>
                          <p className="text-xs font-semibold text-foreground mt-1">
                            {documentCount} active
                          </p>
                        </div>
                        <div className={cn(
                          "w-10 h-10 rounded-xl bg-surface-card flex items-center justify-center transition-all",
                          isOpen && "bg-primary text-primary-foreground",
                        )}>
                          <ChevronDown
                            size={18}
                            className={cn(
                              "transition-transform duration-300",
                              isOpen && "rotate-180",
                            )}
                          />
                        </div>
                      </div>
                    </button>

                    {isOpen && (
                      <div className="border-t border-border/60 bg-[#0e0e0e] p-4 md:p-6 space-y-4">
                        {deckBreakdown.length > 0 && (
                          <div className="space-y-3">
                            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-widest">
                              Visited Decks
                            </p>
                          <div className="space-y-3">
                            {deckBreakdown.map((deck) => (
                              <div
                                key={deck.deckId}
                                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-md bg-surface-lowest px-4 py-3"
                              >
                                <div className="min-w-0">
                                  <p className="text-sm font-semibold text-foreground truncate">
                                    {roomDocumentLookup.get(deck.deckId) ??
                                      "Untitled Deck"}
                                  </p>
                                  <p className="text-xs text-muted-foreground mt-0.5">
                                    {deck.deckId}
                                  </p>
                                </div>
                                <div className="flex items-center gap-4 text-xs font-medium text-muted-foreground">
                                  <span>{deck.totalVisits} visits</span>
                                  <span>{deck.totalTime}s total</span>
                                </div>
                              </div>
                            ))}
                          </div>
                          </div>
                        )}

                        {visitor.downloadedDocuments.length > 0 && (
                          <div className="space-y-3">
                            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-widest">
                              Downloaded Files
                            </p>
                            <div className="space-y-3">
                              {visitor.downloadedDocuments.map((document) => (
                                <div
                                  key={document.deck_id}
                                  className="flex flex-col gap-3 rounded-md bg-surface-lowest px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                                >
                                  <div className="min-w-0">
                                    <p className="truncate text-sm font-semibold text-foreground">
                                      {document.title}
                                    </p>
                                    <p className="mt-0.5 text-xs text-muted-foreground">
                                      Last downloaded {document.latest_download_at ? new Date(document.latest_download_at).toLocaleString() : "—"}
                                    </p>
                                  </div>
                                  <span className="text-xs font-medium text-primary">
                                    {document.total_downloads} download{document.total_downloads === 1 ? "" : "s"}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </motion.div>
                );
              })}
              {onLoadMoreVisitors && (
                <button
                  type="button"
                  onClick={onLoadMoreVisitors}
                  disabled={loadingVisitors}
                  className="w-full py-3 font-semibold text-primary hover:text-primary/80 disabled:opacity-50"
                >
                  {loadingVisitors ? "Loading..." : "Load more viewers"}
                </button>
              )}
            </div>
          )}
        </div>
      </div>}
    </div>
  );
}
