import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowRight,
  ChevronDown,
  FileText,
  Loader2,
  Lock,
  Send,
  ShieldAlert,
  Sparkles,
  X,
} from "lucide-react";
import { Button } from "../ui/button";
import { cn } from "../../lib/utils";
import { useEffect, useRef, type ReactNode } from "react";

export type AiSummarySidebarNoticeTone = "default" | "success" | "warning";

export interface AiSummarySidebarMetaItem {
  label: string;
  value: string;
}

export interface AiSummarySidebarChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
}

export interface AiSummarySidebarProps {
  isOpen: boolean;
  onClose: () => void;
  onRequireAuth: () => void;
  title?: string;
  privacyLabel?: string;
  description?: string;
  documentTitle?: string;
  roomDocked?: boolean;
  summaryAction?: ReactNode;
  summary: string | null;
  isSummaryLoading?: boolean;
  summaryEmptyMessage?: string;
  summaryMeta?: AiSummarySidebarMetaItem[];
  summaryNotice?: string | null;
  summaryNoticeTone?: AiSummarySidebarNoticeTone;
  chatMessages?: AiSummarySidebarChatMessage[];
  chatInputValue?: string;
  onChatInputChange?: (value: string) => void;
  onChatSubmit?: () => void;
  onChatFocus?: () => void;
  isChatLoading?: boolean;
  isChatLocked?: boolean;
  chatPlaceholder?: string;
  chatEmptyMessage?: string;
  chatLockTitle?: string;
  chatLockDescription?: string;
  chatCtaLabel?: string;
}

const noticeToneClasses: Record<AiSummarySidebarNoticeTone, string> = {
  default: "border-ui-border bg-ui-subtle text-ui-muted",
  success: "border-emerald-500/20 bg-emerald-500/10 text-ui-primary",
  warning: "border-amber-500/20 bg-amber-500/10 text-ui-warning",
};

type AiFormattedBlock =
  | { type: "heading"; content: string }
  | { type: "bullet"; content: string }
  | { type: "paragraph"; content: string };

interface AiSummaryScoreItem {
  label: string;
  score: number;
  detail: string | null;
}

interface AiScorecardSchemaEntry {
  label: string;
  keys: string[];
}

function SummarySkeleton() {
  return (
    <div className="space-y-3 motion-safe:animate-pulse" aria-hidden="true">
      <div className="h-3 w-full rounded-full bg-ui-border/60" />
      <div className="h-3 w-[92%] rounded-full bg-ui-border/60" />
      <div className="h-3 w-[76%] rounded-full bg-ui-border/60" />
    </div>
  );
}

const normalizeAiContent = (value: string): string =>
  value
    .replace(/\r\n?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

const AI_SCORECARD_LABELS = [
  "Market",
  "Team",
  "Execution / stage",
  "Traction",
  "Go-to-market",
  "Business model",
  "Startup potential",
  "Investor readiness / evidence quality",
] as const;

const AI_SCORECARD_SCHEMA: AiScorecardSchemaEntry[] = [
  { label: "Market", keys: ["market"] },
  { label: "Team", keys: ["team"] },
  { label: "Execution / stage", keys: ["execution_stage", "execution", "stage"] },
  { label: "Traction", keys: ["traction"] },
  { label: "Go-to-market", keys: ["go_to_market", "gtm"] },
  { label: "Business model", keys: ["business_model"] },
  { label: "Startup potential", keys: ["startup_potential"] },
  {
    label: "Investor readiness / evidence quality",
    keys: ["investor_readiness", "evidence_quality", "investor_readiness_evidence_quality"],
  },
] as const;

const normalizeHeadingLabel = (value: string): string =>
  value
    .replace(/^#+\s*/, "")
    .replace(/^\*\*|\*\*$/g, "")
    .replace(/^\d+\.\s*/, "")
    .trim()
    .toLowerCase();

const matchScorecardLine = (line: string) =>
  line.match(
    /^[-•]?\s*(?:\*\*)?(Market|Team|Execution\s*\/\s*stage|Traction|Go-to-market|Business model|Startup potential|Investor readiness\s*\/\s*evidence quality)(?:\*\*)?\s*:\s*(\d{1,3})\s*%?\s*(?:[–—-]\s*(.+)|\((.+)\))?$/i,
  );

const parseStructuredScorecard = (value: string): {
  scorecard: AiSummaryScoreItem[];
  contentWithoutBlock: string;
} => {
  const match = value.match(/<scorecard_json>\s*([\s\S]*?)\s*<\/scorecard_json>/i);
  if (!match) {
    return {
      scorecard: [],
      contentWithoutBlock: value,
    };
  }

  const contentWithoutBlock = normalizeAiContent(value.replace(match[0], ""));
  const rawJson = match[1]?.trim();
  if (!rawJson) {
    return {
      scorecard: [],
      contentWithoutBlock,
    };
  }

  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    const scorecard = AI_SCORECARD_SCHEMA.flatMap((entry) => {
      const rawValue = entry.keys
        .map((key) => parsed[key])
        .find((candidate) => candidate !== undefined);

      if (rawValue === undefined) {
        return [];
      }

      if (typeof rawValue === "number") {
        return [
          {
            label: entry.label,
            score: Math.max(0, Math.min(Math.round(rawValue), 100)),
            detail: null,
          },
        ];
      }

      if (rawValue && typeof rawValue === "object") {
        const rawObject = rawValue as Record<string, unknown>;
        const scoreValue =
          typeof rawObject.score === "number"
            ? rawObject.score
            : typeof rawObject.value === "number"
              ? rawObject.value
              : null;

        if (scoreValue === null) {
          return [];
        }

        const detail =
          typeof rawObject.detail === "string"
            ? rawObject.detail.trim()
            : typeof rawObject.reason === "string"
              ? rawObject.reason.trim()
              : null;

        return [
          {
            label: entry.label,
            score: Math.max(0, Math.min(Math.round(scoreValue), 100)),
            detail: detail || null,
          },
        ];
      }

      return [];
    });

    return {
      scorecard,
      contentWithoutBlock,
    };
  } catch {
    return {
      scorecard: [],
      contentWithoutBlock,
    };
  }
};

const parseAiSummaryExtras = (value: string): {
  scorecard: AiSummaryScoreItem[];
  standouts: string[];
  remainingContent: string;
} => {
  const normalized = normalizeAiContent(value);
  if (!normalized) {
    return {
      scorecard: [],
      standouts: [],
      remainingContent: "",
    };
  }

  const structured = parseStructuredScorecard(normalized);

  const lines = structured.contentWithoutBlock.split("\n");
  const remainingLines: string[] = [];
  const scorecard: AiSummaryScoreItem[] = [...structured.scorecard];
  const standouts: string[] = [];
  let mode: "scorecard" | "standouts" | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    const heading = normalizeHeadingLabel(line);

    if (heading === "scorecard") {
      mode = "scorecard";
      continue;
    }

    if (heading === "standouts from deck") {
      mode = "standouts";
      continue;
    }

    if (
      mode &&
      heading &&
      heading !== line.toLowerCase() &&
      heading !== "scorecard" &&
      heading !== "standouts from deck"
    ) {
      mode = null;
    }

    const scoreMatch = matchScorecardLine(line);
    if (scoreMatch) {
      const rawLabel = scoreMatch[1] ?? "";
      const matchedLabel =
        AI_SCORECARD_LABELS.find(
          (label) =>
            label.toLowerCase().replace(/\s+/g, " ").trim() ===
            rawLabel.toLowerCase().replace(/\s+/g, " ").trim(),
        ) ?? rawLabel;
      if (scorecard.some((item) => item.label === matchedLabel)) {
        continue;
      }
      const rawScore = Number(scoreMatch[2] ?? 0);
      scorecard.push({
        label: matchedLabel,
        score: Math.max(0, Math.min(rawScore, 100)),
        detail: scoreMatch[3]?.trim() ?? scoreMatch[4]?.trim() ?? null,
      });
      continue;
    }

    if (mode === "standouts") {
      const standoutMatch = line.match(/^[-•]\s+(.+)$/);
      if (standoutMatch) {
        standouts.push(standoutMatch[1]?.trim() ?? line);
        continue;
      }
    }

    if (heading === "scorecard" || heading === "standouts from deck") {
      continue;
    }

    remainingLines.push(rawLine);
  }

  const cleanedRemainingContent = normalizeAiContent(
    remainingLines
      .filter((rawLine) => {
        const heading = normalizeHeadingLabel(rawLine.trim());
        return heading !== "scorecard";
      })
      .join("\n"),
  );

  return {
    scorecard,
    standouts,
    remainingContent: cleanedRemainingContent,
  };
};

const parseAiFormattedBlocks = (value: string): AiFormattedBlock[] => {
  const normalized = normalizeAiContent(value);
  if (!normalized) return [];

  const lines = normalized.split("\n");
  const blocks: AiFormattedBlock[] = [];
  let paragraphBuffer: string[] = [];

  const flushParagraph = () => {
    if (paragraphBuffer.length === 0) return;
    const content = paragraphBuffer.join(" ").replace(/\s+/g, " ").trim();
    if (content) {
      blocks.push({ type: "paragraph", content });
    }
    paragraphBuffer = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    const heading = normalizeHeadingLabel(line);

    if (!line) {
      flushParagraph();
      continue;
    }

    if (heading === "scorecard") {
      flushParagraph();
      continue;
    }

    const markedHeading = line.match(/^\*\*(.+?)\*\*$/) ?? line.match(/^#{1,6}\s+(.+)$/);
    if (markedHeading) {
      flushParagraph();
      blocks.push({
        type: "heading",
        content: markedHeading[1].trim(),
      });
      continue;
    }

    const plainHeadingMatch = line.match(/^\d+\.\s*(.+)$/);
    if (plainHeadingMatch && line.length <= 80) {
      flushParagraph();
      blocks.push({
        type: "heading",
        content: plainHeadingMatch[1]?.trim() ?? line,
      });
      continue;
    }

    const bulletMatch = line.match(/^[-•]\s+(.+)$/);
    if (bulletMatch) {
      flushParagraph();
      blocks.push({
        type: "bullet",
        content: bulletMatch[1]?.trim() ?? line,
      });
      continue;
    }

    paragraphBuffer.push(line);
  }

  flushParagraph();
  return blocks;
};

function renderInlineEmphasis(content: string) {
  const segments = content.split(/(\*\*.*?\*\*)/g).filter(Boolean);

  return segments.map((segment, index) => {
    const strongMatch = segment.match(/^\*\*(.*?)\*\*$/);
    if (strongMatch) {
      return (
        <strong key={`${segment}-${index}`} className="font-semibold text-ui-text">
          {strongMatch[1]}
        </strong>
      );
    }

    return <span key={`${segment}-${index}`}>{segment}</span>;
  });
}

function FormattedAiContent({
  content,
  variant = "summary",
}: {
  content: string;
  variant?: "summary" | "chat";
}) {
  const blocks = parseAiFormattedBlocks(content);

  if (blocks.length === 0) {
    return <p className="text-sm leading-relaxed text-ui-text">{content}</p>;
  }

  return (
    <div className={cn("break-words text-sm leading-relaxed text-ui-text", variant === "summary" ? "space-y-3" : "space-y-2")}>
      {blocks.map((block, index) => {
        if (block.type === "heading") {
          return (
            <div
              key={`${block.type}-${index}-${block.content}`}
              className={variant === "summary" ? "pt-2 first:pt-0" : undefined}
            >
              <h4 className="text-sm font-semibold tracking-tight">
                {renderInlineEmphasis(block.content)}
              </h4>
            </div>
          );
        }

        if (block.type === "bullet") {
          return (
            <div
              key={`${block.type}-${index}-${block.content}`}
              className="flex items-start gap-2.5"
            >
              <span className="mt-[8px] h-1.5 w-1.5 shrink-0 rounded-full bg-ui-primary/70" />
              <p>{renderInlineEmphasis(block.content)}</p>
            </div>
          );
        }

        return (
          <p key={`${block.type}-${index}-${block.content}`}>
            {renderInlineEmphasis(block.content)}
          </p>
        );
      })}
    </div>
  );
}

function SummaryScorecard({
  items,
}: {
  items: AiSummaryScoreItem[];
}) {
  if (items.length === 0) return null;

  return (
    <section aria-label="Scorecard" className="space-y-2.5">
      <h3 className="text-sm font-semibold text-ui-text">Scorecard</h3>
      <ul className="grid grid-cols-2 items-start gap-2">
        {items.map(({ label, score, detail }) => {
          const metric = (
            <>
              <span className="flex min-h-8 items-start justify-between gap-1.5">
                <span className="min-w-0 break-words text-xs font-medium text-ui-muted">{label}</span>
                {detail && (
                  <ChevronDown aria-hidden="true" size={14} className="mt-0.5 shrink-0 text-ui-muted transition-transform group-open:rotate-180" />
                )}
              </span>
              <span className="block font-mono text-lg font-semibold leading-none tabular-nums text-ui-text">
                {score}<span className="ml-0.5 text-xs font-medium text-ui-muted">%</span>
              </span>
              <span className="block h-1.5 overflow-hidden rounded-full bg-ui-border/70" aria-hidden="true">
                <span className="block h-full rounded-full bg-ui-primary" style={{ width: `${score}%` }} />
              </span>
            </>
          );
          return (
            <li key={label} className="min-w-0 rounded-xl border border-ui-border bg-ui-subtle/60">
              {detail ? (
                <details className="group">
                  <summary className="cursor-pointer list-none space-y-2 rounded-xl p-2.5 transition-colors hover:bg-ui-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ui-focus [&::-webkit-details-marker]:hidden">
                    {metric}
                  </summary>
                  <p className="mx-2.5 break-words border-t border-ui-border py-2 text-xs leading-relaxed text-ui-muted">{detail}</p>
                </details>
              ) : <div className="space-y-2 p-2.5">{metric}</div>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function SummaryStandouts({
  items,
}: {
  items: string[];
}) {
  if (items.length === 0) return null;

  return (
    <section className="space-y-2 rounded-xl border border-ui-primary/20 bg-ui-primary/5 px-3.5 py-3">
      <h3 className="text-sm font-semibold text-ui-text">Key takeaways</h3>
      <ul className="space-y-2">
        {items.map((item, index) => (
          <li
            key={`${item}-${index}`}
            className="flex items-start gap-2.5 break-words text-sm leading-relaxed text-ui-text"
          >
            <span className="mt-[8px] h-1.5 w-1.5 shrink-0 rounded-full bg-ui-primary/70" />
            <p>{renderInlineEmphasis(item)}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function SummaryLoadingState() {
  return (
    <div role="status" className="space-y-4 rounded-xl border border-ui-border bg-ui-subtle/40 p-4">
      <p className="flex items-center gap-2 text-sm font-medium text-ui-text">
        <Loader2 size={16} aria-hidden="true" className="motion-safe:animate-spin text-ui-primary" /> Generating summary…
      </p>
      <SummarySkeleton />
    </div>
  );
}

export function AiSummarySidebar({
  isOpen,
  onClose,
  onRequireAuth,
  title = "AI Summary",
  privacyLabel = "Investor view",
  description,
  documentTitle,
  roomDocked = false,
  summaryAction,
  summary,
  isSummaryLoading = false,
  summaryEmptyMessage = "Summary will appear here when available.",
  summaryMeta = [],
  summaryNotice = null,
  summaryNoticeTone = "default",
  chatMessages = [],
  chatInputValue = "",
  onChatInputChange,
  onChatSubmit,
  onChatFocus,
  isChatLoading = false,
  isChatLocked = false,
  chatPlaceholder = "Ask a follow-up question...",
  chatEmptyMessage = "Ask a follow-up question to explore the summary in more detail.",
  chatLockTitle = "Sign in to continue the conversation",
  chatLockDescription = "Guests can read the summary, but follow-up chat unlocks after sign-in so the conversation can persist to your account.",
  chatCtaLabel = "Continue with account",
}: AiSummarySidebarProps) {
  // Existing cached summaries may still include the pitch-deck classification.
  const visibleSummary = summary?.replace(
    /^[ \t]*(?:\*\*)?(?:this(?: document| deck| presentation)?|the document) is (?:not )?a (?:startup )?pitch deck[.!](?:\*\*)?(?=[ \t]|$)[ \t]*/gim,
    "",
  ).trim();
  const hasSummary = !!visibleSummary && !isSummaryLoading;
  const canChat = hasSummary && !isChatLocked && !!onChatSubmit;
  const canSubmit = canChat && !!chatInputValue.trim() && !isChatLoading;
  const parsedSummary = hasSummary && visibleSummary ? parseAiSummaryExtras(visibleSummary) : null;
  const hasSummaryBody = !!parsedSummary?.remainingContent.trim();
  const scrollArea = useRef<HTMLDivElement>(null);
  const followConversation = useRef(false);

  useEffect(() => {
    const area = scrollArea.current;
    if (isOpen && area && followConversation.current) area.scrollTop = area.scrollHeight;
  }, [isOpen, chatMessages.length, isChatLoading]);

  useEffect(() => {
    if (!isOpen) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onEscape);
    return () => window.removeEventListener("keydown", onEscape);
  }, [isOpen, onClose]);

  const submitChat = () => {
    if (!canSubmit) return;
    followConversation.current = true;
    onChatSubmit();
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          {!roomDocked && <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 z-[var(--ui-layer-viewer)] bg-ui-scrim/45 backdrop-blur-[2px]"
          />}

          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.16, ease: "easeOut" }}
            role="region"
            aria-label={roomDocked && (documentTitle || description) ? title + " for " + (documentTitle ?? description) : title}
            className={cn(
              "fixed flex flex-col overflow-hidden border border-ui-border bg-ui-surface text-ui-text shadow-[var(--ui-shadow-overlay)]",
              roomDocked
                ? "bottom-[calc(4.25rem+env(safe-area-inset-bottom))] right-2 top-[calc(3.75rem+env(safe-area-inset-top))] z-30 w-[min(25rem,calc(100vw-1rem))] rounded-2xl sm:right-4"
                : "right-0 top-0 z-[var(--ui-layer-viewer)] h-dvh w-[min(26rem,100vw)] sm:rounded-l-2xl",
            )}
          >
            <div className="flex shrink-0 items-start gap-3 border-b border-ui-border bg-ui-elevated/60 px-4 py-3.5 sm:px-5">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-ui-primary/10 text-ui-primary">
                <Sparkles size={17} aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <h2 className="text-sm font-semibold">{title}</h2>
                  <span className="flex items-center gap-1 text-xs text-ui-muted">
                    <ShieldAlert size={12} aria-hidden="true" />{privacyLabel}
                  </span>
                </div>
                {documentTitle && <p className="mt-1 line-clamp-2 break-words text-sm font-semibold" title={documentTitle}>{documentTitle}</p>}
                {description && <p className="mt-1 break-words text-xs leading-relaxed text-ui-muted">{description}</p>}
              </div>
              <Button type="button" variant="ghost" size="icon" onClick={onClose}
                aria-label={roomDocked ? "Close AI summary" : "Close chat"} className="-mr-1 size-9 shrink-0">
                <X aria-hidden="true" />
              </Button>
            </div>

            <div
              ref={scrollArea}
              className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-4 custom-scrollbar sm:px-5"
              onScroll={event => {
                const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
                followConversation.current = scrollHeight - scrollTop - clientHeight < 56;
              }}
            >
              {isSummaryLoading ? <SummaryLoadingState /> : hasSummary ? (
                <div className="space-y-4">
                  <SummaryScorecard items={parsedSummary?.scorecard ?? []} />
                  <SummaryStandouts items={parsedSummary?.standouts ?? []} />
                  {hasSummaryBody && (
                    <section className="space-y-2.5">
                      <h3 className="text-sm font-semibold">Summary</h3>
                      <FormattedAiContent content={parsedSummary?.remainingContent ?? ""} />
                    </section>
                  )}
                </div>
              ) : (
                <div className="rounded-xl border border-ui-border bg-ui-subtle/50 p-4">
                  <div className="flex items-start gap-2.5">
                    <FileText size={17} aria-hidden="true" className="mt-0.5 shrink-0 text-ui-muted" />
                    <p role="status" className="text-sm leading-relaxed text-ui-muted">{summaryEmptyMessage}</p>
                  </div>
                  {summaryAction && <div className="mt-3">{summaryAction}</div>}
                </div>
              )}

              {!isSummaryLoading && (summaryMeta.length > 0 || summaryNotice) && (
                <div className="space-y-2">
                  {summaryNotice && (
                    <p className={cn("rounded-lg border px-3 py-2 text-xs leading-relaxed", noticeToneClasses[summaryNoticeTone])}>
                      {summaryNotice}
                    </p>
                  )}
                  {summaryMeta.length > 0 && (
                    <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                      {summaryMeta.map(({ label, value }) => (
                        <div key={label} className="flex flex-wrap items-baseline gap-x-1.5">
                          <dt className="text-ui-muted">{label}</dt>
                          <dd className="font-medium text-ui-text">{value}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </div>
              )}

              {hasSummary && isChatLocked && (
                <section className="rounded-xl border border-ui-border bg-ui-subtle/50 p-3.5">
                  <h3 className="flex items-center gap-2 text-sm font-semibold">
                    <Lock size={15} aria-hidden="true" className="text-ui-muted" /> {chatLockTitle}
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-ui-muted">{chatLockDescription}</p>
                  <Button type="button" onClick={onRequireAuth} size="sm" className="mt-3">
                    {chatCtaLabel} <ArrowRight aria-hidden="true" />
                  </Button>
                </section>
              )}

              {canChat && (chatMessages.length > 0 || isChatLoading) && (
                <section aria-label="Follow-up conversation" className="space-y-3 border-t border-ui-border pt-4">
                  <h3 className="text-sm font-semibold">Follow-up conversation</h3>
                  {chatMessages.map(({ id, role, content }) => (
                    <div key={id} className={cn(
                      "min-w-0 break-words rounded-xl border p-3",
                      role === "user" ? "ml-5 border-ui-primary/20 bg-ui-primary/5" : "mr-5 border-ui-border bg-ui-subtle/60",
                    )}>
                      <p className="mb-1 text-xs font-semibold text-ui-muted">{role === "user" ? "You" : "Deckly AI"}</p>
                      {role === "user" ? <p className="whitespace-pre-wrap text-sm leading-relaxed">{content}</p>
                        : <FormattedAiContent content={content} variant="chat" />}
                    </div>
                  ))}
                  {isChatLoading && (
                    <p role="status" className="flex items-center gap-2 text-xs text-ui-muted">
                      <Loader2 size={14} aria-hidden="true" className="motion-safe:animate-spin" /> Preparing a reply…
                    </p>
                  )}
                </section>
              )}
            </div>

            {canChat && (
              <form
                aria-label="Follow-up chat"
                onSubmit={event => { event.preventDefault(); submitChat(); }}
                className="shrink-0 border-t border-ui-border bg-ui-elevated/60 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:px-5"
              >
                <div className="flex items-end gap-2 rounded-xl border border-ui-border bg-ui-surface p-1.5 focus-within:border-ui-focus focus-within:ring-1 focus-within:ring-ui-focus">
                  <textarea
                    value={chatInputValue}
                    onChange={event => onChatInputChange?.(event.target.value)}
                    onKeyDown={event => {
                      if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                        event.preventDefault();
                        submitChat();
                      }
                    }}
                    onFocus={onChatFocus}
                    aria-label="Chat message"
                    placeholder={chatPlaceholder}
                    title={chatMessages.length === 0 ? chatEmptyMessage : undefined}
                    rows={1}
                    className="max-h-24 min-h-9 min-w-0 flex-1 resize-y bg-transparent px-2 py-2 text-base leading-relaxed outline-none placeholder:text-ui-muted sm:text-sm"
                  />
                  <Button type="submit" size="icon" className="size-9 shrink-0" aria-label="Send message" disabled={!canSubmit}>
                    <Send aria-hidden="true" />
                  </Button>
                </div>
              </form>
            )}
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
