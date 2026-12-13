import { useState, type ReactNode } from "react";
import { PortalHostProvider } from "./portal-host";

export function PresentationThemeBoundary({ children, followTheme = false }: { children: ReactNode; followTheme?: boolean }) {
  const [portalHost, setPortalHost] = useState<HTMLDivElement | null>(null);

  return (
    <PortalHostProvider container={portalHost}>
      <div data-presentation-theme={followTheme ? undefined : "dark"} className="min-h-dvh">
        {children}
        <div ref={setPortalHost} id="presentation-portal-host" />
      </div>
    </PortalHostProvider>
  );
}
