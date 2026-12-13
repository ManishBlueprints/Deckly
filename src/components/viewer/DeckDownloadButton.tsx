import { analyticsId } from "../../utils/analyticsId";
import { productAnalytics, type FeatureContext } from "../../services/productAnalytics";
import { useRef, useState } from "react";
import { Download } from "lucide-react";
import { toast } from "sonner";
import { cn } from "../../lib/utils";

interface DeckDownloadButtonProps {
  className?: string;
  analyticsContext?: FeatureContext;
  onRequestDownload: (requestId: string) => Promise<{ downloadUrl: string; filename: string }>;
}

export function DeckDownloadButton(props: DeckDownloadButtonProps) {
  const { room_id, deck_id } = props.analyticsContext ?? {};
  return <DocumentDownload key={`${room_id}:${deck_id}`} {...props} />;
}

function DocumentDownload({ onRequestDownload, analyticsContext, className }: DeckDownloadButtonProps) {
  const [isDownloading, setIsDownloading] = useState(false);

  const attempts = useRef(0);
  const failed = useRef(false);

  const handleDownload = async () => {
    if (isDownloading) return;
    setIsDownloading(true);
    const requestId = analyticsId();
    if (analyticsContext) {
      if (failed.current) productAnalytics.capture("document_download_retry_clicked", analyticsContext);
      productAnalytics.capture("document_download_clicked", { ...analyticsContext, request_id: requestId, attempt: ++attempts.current });
    }
    try {
      const { downloadUrl, filename } = await onRequestDownload(requestId);
      failed.current = false;
      if (analyticsContext) productAnalytics.capture("document_download_url_issued", { ...analyticsContext, request_id: requestId });
      const anchor = document.createElement("a");
      anchor.href = downloadUrl;
      anchor.download = filename;
      anchor.style.display = "none";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    } catch (err) {
      failed.current = true;
      if (analyticsContext) productAnalytics.capture("document_download_failed", { ...analyticsContext, request_id: requestId, failure_code: "download_request_failed" });
      console.error("Deck download failed", err);
      toast.error("Unable to download this deck. Please try again.");
    } finally {
      setIsDownloading(false);
    }
  };

  return (
    <button
      onClick={() => void handleDownload()}
      disabled={isDownloading}
      className={cn("flex items-center gap-2 px-3 py-2 md:px-4 md:py-2 bg-[#111] border border-[#333] text-slate-400 hover:text-white transition-all rounded-md active:scale-95 disabled:cursor-not-allowed disabled:opacity-60", className)}
    >
      <Download size={16} />
      <span className="text-xs font-semibold">
        {isDownloading ? "Downloading..." : "Download"}
      </span>
    </button>
  );
}
