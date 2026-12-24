"use client";

import { usePathname } from "next/navigation";
import SocialProvider from "@/context/SocialContext";
import Navbar from "@/components/Navbar";
import { UserProvider } from "@/context/UserContext";
import { ToastProvider } from "@/context/ToastContext";

export default function AppShell({ children }) {
  const pathname = usePathname();
  if (/^\/wars\/[^/]+\/broadcast\/?$/.test(pathname)) {
    return <main id="main-content">{children}</main>;
  }

  return (
    <UserProvider>
      <ToastProvider>
        <SocialProvider>
          <a href="#main-content" className="skip-link">
            Skip to content
          </a>
          <Navbar />
          <main id="main-content" className="flex-1">
            {children}
          </main>
          <footer className="border-t border-[var(--color-rule)] py-8 mt-16 bg-[var(--color-paper-2)]/50">
            <div className="arena-container flex flex-col sm:flex-row items-center justify-between text-xs text-[var(--color-muted)] gap-4">
              <div className="flex items-center gap-2">
                <span className="font-display uppercase text-sm tracking-tight text-[var(--color-ink)]">
                  Clash of Codes
                </span>
                <span>— Algorithmic Clan Warfare</span>
              </div>
              <div className="font-mono">
                Floor &amp; Arena System Compliant
              </div>
            </div>
          </footer>
        </SocialProvider>
      </ToastProvider>
    </UserProvider>
  );
}
