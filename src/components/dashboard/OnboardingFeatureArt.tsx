import type { ComponentType } from "react";
import { Sparkles } from "lucide-react";

export type OnboardingFeature = "analytics" | "security" | "rooms" | "branding";

interface OnboardingFeatureArtProps {
  feature: OnboardingFeature;
}

function AnalyticsArt() {
  return (
    <svg viewBox="0 0 120 120" className="h-20 w-20 sm:h-24 sm:w-24" role="img" aria-label="Analytics chart">
      {/* Dashboard card */}
      <rect x="16" y="22" width="88" height="74" rx="12" className="fill-ui-elevated stroke-ui-border" strokeWidth="2" />
      <circle cx="29" cy="35" r="2.5" className="fill-ui-primary/40" />
      <circle cx="38" cy="35" r="2.5" className="fill-ui-primary/25" />
      <circle cx="47" cy="35" r="2.5" className="fill-ui-primary/15" />
      <line x1="70" y1="35" x2="92" y2="35" className="stroke-ui-border" strokeWidth="3" strokeLinecap="round" />
      {/* Bars */}
      <rect x="29" y="66" width="10" height="18" rx="3" className="fill-ui-primary/20" />
      <rect x="45" y="58" width="10" height="26" rx="3" className="fill-ui-primary/35" />
      <rect x="61" y="51" width="10" height="33" rx="3" className="fill-ui-primary/55" />
      <rect x="77" y="43" width="10" height="41" rx="3" className="fill-ui-primary" />
      {/* Trend line */}
      <path
        d="M26 68 L40 60 L56 62 L72 48 L94 40"
        fill="none"
        className="stroke-ui-primary"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="94" cy="40" r="4" className="fill-ui-elevated stroke-ui-primary" strokeWidth="2.5" />
      {/* Live badge */}
      <rect x="78" y="10" width="30" height="18" rx="9" className="fill-ui-info/15 stroke-ui-info/40" strokeWidth="1.5" />
      <circle cx="87" cy="19" r="3" className="fill-ui-info" />
      <line x1="94" y1="19" x2="101" y2="19" className="stroke-ui-info" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function SecurityArt() {
  return (
    <svg viewBox="0 0 120 120" className="h-20 w-20 sm:h-24 sm:w-24" role="img" aria-label="Shield and padlock">
      {/* Shield glow */}
      <path
        d="M60 14 L94 26 V56 C94 78 79 96 60 105 C41 96 26 78 26 56 V26 Z"
        className="fill-ui-primary/10"
      />
      <path
        d="M60 18 L90 29 V56 C90 75 77 91 60 100 C43 91 30 75 30 56 V29 Z"
        className="fill-ui-elevated stroke-ui-primary"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <path
        d="M60 26 L83 34 V55 C83 70 73 83 60 90 C47 83 37 70 37 55 V34 Z"
        className="stroke-ui-primary/25"
        strokeWidth="1.5"
        strokeDasharray="3 4"
        fill="none"
      />
      {/* Padlock */}
      <path
        d="M50 57 V50 A10 10 0 0 1 70 50 V57"
        fill="none"
        className="stroke-ui-primary"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <rect x="45" y="56" width="30" height="24" rx="6" className="fill-ui-primary" />
      <circle cx="60" cy="66" r="3" className="fill-ui-primary-text" />
      <path d="M60 68 V74" className="stroke-ui-primary-text" strokeWidth="2.5" strokeLinecap="round" />
      {/* Floating key badge */}
      <circle cx="98" cy="86" r="12" className="fill-ui-elevated stroke-ui-info/50" strokeWidth="2" />
      <circle cx="95" cy="84" r="3" fill="none" className="stroke-ui-info" strokeWidth="2" />
      <path d="M97 86 L103 91 M101 89 L103 87" className="stroke-ui-info" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function RoomsArt() {
  return (
    <svg viewBox="0 0 120 120" className="h-20 w-20 sm:h-24 sm:w-24" role="img" aria-label="Stacked data room folders">
      {/* Back folder */}
      <path
        d="M20 40 A6 6 0 0 1 26 34 H48 L55 42 H94 A6 6 0 0 1 100 48 V88 A6 6 0 0 1 94 94 H26 A6 6 0 0 1 20 88 Z"
        className="fill-ui-primary/15 stroke-ui-primary/35"
        strokeWidth="2"
      />
      {/* Front folder */}
      <path
        d="M16 52 A6 6 0 0 1 22 46 H44 L51 54 H90 A6 6 0 0 1 96 60 V96 A6 6 0 0 1 90 102 H22 A6 6 0 0 1 16 96 Z"
        className="fill-ui-elevated stroke-ui-primary"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      {/* Documents inside */}
      <rect x="29" y="64" width="34" height="26" rx="3" className="fill-ui-primary/10 stroke-ui-border" strokeWidth="1.5" />
      <line x1="35" y1="72" x2="56" y2="72" className="stroke-ui-primary/60" strokeWidth="2" strokeLinecap="round" />
      <line x1="35" y1="78" x2="52" y2="78" className="stroke-ui-muted/50" strokeWidth="2" strokeLinecap="round" />
      <line x1="35" y1="84" x2="48" y2="84" className="stroke-ui-muted/40" strokeWidth="2" strokeLinecap="round" />
      {/* Sharing arrow */}
      <circle cx="86" cy="77" r="11" className="fill-ui-primary" />
      <path d="M81 77 H91 M87 73 L91 77 L87 81" fill="none" className="stroke-ui-primary-text" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      {/* Top accent */}
      <circle cx="98" cy="28" r="4" className="fill-ui-info/50" />
    </svg>
  );
}

function BrandingArt() {
  return (
    <svg viewBox="0 0 120 120" className="h-20 w-20 sm:h-24 sm:w-24" role="img" aria-label="Brand palette and swatches">
      {/* Palette card */}
      <rect x="18" y="22" width="84" height="76" rx="14" className="fill-ui-elevated stroke-ui-primary" strokeWidth="2.5" />
      {/* Color swatches */}
      <rect x="30" y="36" width="24" height="24" rx="6" className="fill-ui-primary" />
      <rect x="60" y="36" width="24" height="24" rx="6" className="fill-ui-info" />
      <rect x="30" y="66" width="24" height="20" rx="6" className="fill-ui-warning/70" />
      <rect x="60" y="66" width="24" height="20" rx="6" className="fill-ui-selection stroke-ui-border" strokeWidth="1.5" />
      {/* Brush stroke */}
      <path
        d="M86 88 C92 82 98 82 100 74"
        fill="none"
        className="stroke-ui-primary"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <circle cx="100" cy="72" r="3.5" className="fill-ui-primary" />
      {/* Floating pen */}
      <rect x="86" y="12" width="22" height="8" rx="4" transform="rotate(35 86 12)" className="fill-ui-primary/25 stroke-ui-primary" strokeWidth="1.5" />
    </svg>
  );
}

const artByFeature: Record<OnboardingFeature, ComponentType> = {
  analytics: AnalyticsArt,
  security: SecurityArt,
  rooms: RoomsArt,
  branding: BrandingArt,
};

export function OnboardingFeatureArt({ feature }: OnboardingFeatureArtProps) {
  const Art = artByFeature[feature];
  return (
    <div className="relative mx-auto flex h-24 w-24 items-center justify-center sm:h-28 sm:w-28">
      <Art />
      <Sparkles
        aria-hidden
        className="absolute -right-1 -top-1 h-4 w-4 text-ui-primary sm:h-5 sm:w-5"
      />
    </div>
  );
}
