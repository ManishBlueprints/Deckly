import { cn } from "@/lib/utils";
import { RefreshCw, Eye, Clock, Zap, Timer } from "lucide-react";
import type { SignalLabel } from "../../services/interestSignalService";

const signalConfig: Record<
  SignalLabel,
  { icon: React.ElementType; tone: string; accent: string }
> = {
  Revisited: {
    icon: RefreshCw,
    tone: "bg-ui-info/10 border-ui-info/20",
    accent: "text-ui-info",
  },
  "Viewed multiple times": {
    icon: Eye,
    tone: "bg-ui-chart-5/10 border-ui-chart-5/20",
    accent: "text-ui-chart-5",
  },
  "Spent time on key slides": {
    icon: Clock,
    tone: "bg-ui-primary/10 border-ui-primary/20",
    accent: "text-ui-primary",
  },
  "Returned quickly": {
    icon: Zap,
    tone: "bg-ui-warning/10 border-ui-warning/20",
    accent: "text-ui-warning",
  },
  "Extended viewing": {
    icon: Timer,
    tone: "bg-ui-chart-3/10 border-ui-chart-3/20",
    accent: "text-ui-chart-3",
  },
};

interface InterestSignalBadgeProps {
  signal: SignalLabel;
  className?: string;
}

export function InterestSignalBadge({
  signal,
  className,
}: InterestSignalBadgeProps) {
  const config = signalConfig[signal];
  const Icon = config.icon;

  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium leading-4 text-ui-text",
        config.tone,
        className,
      )}
    >
      <Icon size={14} aria-hidden="true" className={cn("shrink-0", config.accent)} />
      {signal}
    </span>
  );
}
