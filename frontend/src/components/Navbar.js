"use client";

import React, { useState, Suspense, useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Users } from "lucide-react";
import { useSocial } from "@/context/SocialContext";
import AccountDialog from "./AccountDialog";
import SoundToggle from "./SoundToggle";
import { sounds } from "@/lib/sounds";
import { useUser } from "@/context/UserContext";

const NAV_LINKS = [
  { label: "War Room", href: "/wars" },
  { label: "Duels", href: "/duels" },
  { label: "Tournaments", href: "/tournaments" },
  { label: "War History", href: "/wars/history" },
  { label: "Challenges", href: "/problems" },
  { label: "Quests", href: "/quests" },
  { label: "Season", href: "/season" },
  { label: "Shop", href: "/shop" },
  { label: "Clans", href: "/clans" },
  { label: "Leaderboard", href: "/leaderboard" },
];

function NavLinks({ onNavigate }) {
  const pathname = usePathname();
  const activeHref = /^\/wars\/[^/]+\/replay$/.test(pathname)
    ? "/wars/history"
    : NAV_LINKS.findLast((link) => pathname === link.href || pathname.startsWith(`${link.href}/`))?.href;
  return (
    <>
      {NAV_LINKS.map((link) => {
        const isActive = activeHref === link.href;
        return (
          <Link
            key={link.href}
            href={link.href}
            aria-current={isActive ? "page" : undefined}
            onClick={() => { sounds.playClick(); onNavigate?.(); }}
            className={`text-xs font-mono font-bold uppercase tracking-wide px-1.5 py-1.5 rounded-md transition-all ${
              isActive
                ? "bg-[var(--color-accent-soft)] text-[var(--color-accent)] border border-[var(--color-accent)]/40 shadow-[0_0_12px_rgba(255,122,0,0.2)]"
                : "text-[var(--color-muted)] hover:text-[var(--color-ink)] hover:bg-[var(--color-paper-2)]"
            }`}
          >
            {link.label}
          </Link>
        );
      })}
    </>
  );
}

function EloBadge() {
  const { user, elo, tier } = useUser();
  if (!user?.uid) return null;
  return (
    <Link
      href={`/profile/${encodeURIComponent(user.uid)}`}
      onClick={() => sounds.playClick()}
      className="hidden sm:flex items-center gap-2 px-3 py-1 bg-[var(--color-paper-2)] border border-[var(--tier-gold)]/40 rounded-lg font-mono text-xs hover:border-[var(--tier-gold)] shadow-[0_0_10px_oklch(88%_0.21_85_/_0.15)] transition-all"
    >
      <span style={{ color: tier.color }} className="font-bold">{tier.icon} {tier.label.toUpperCase()}</span>
      <span className="text-[var(--color-ink)] font-bold tabular-nums">{elo}</span>
      <span className="text-[var(--color-muted)] text-[10px]">ELO</span>
    </Link>
  );
}

export default function Navbar() {
  const { unread } = useSocial();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuToggleRef = useRef(null);

  useEffect(() => {
  if (!menuOpen) return;

  const handleKeyDown = (event) => {
    if (event.key === "Escape") {
      setMenuOpen(false);
      menuToggleRef.current?.focus();
    }
  };

  document.addEventListener("keydown", handleKeyDown);

  return () => {
    document.removeEventListener("keydown", handleKeyDown);
  };
}, [menuOpen]);

  return (
    <header className="w-full border-b border-[var(--color-rule)] bg-[var(--color-paper)]/90 backdrop-blur-md sticky top-0 z-[var(--z-sticky-nav)]">
      <div className="arena-container flex items-center justify-between h-16">

        {/* Brand Logo */}
        <Link
          href="/" aria-label="Clash of Codes home"
          onClick={() => sounds.playClick()}
          className="flex items-center gap-3 group focus-visible:outline-none"
        >
          <div className="w-9 h-9 rounded-lg bg-[var(--color-accent)] text-[var(--color-accent-ink)] font-display font-extrabold text-xl flex items-center justify-center shadow-[0_0_15px_rgba(255,122,0,0.4)] group-hover:scale-105 transition-transform">
            ⚔
          </div>
          <span className="font-display hidden min-[460px]:inline text-2xl tracking-tight sm:whitespace-nowrap uppercase text-[var(--color-ink)] group-hover:text-[var(--color-accent)] transition-colors">
            Clash of Codes
          </span>
        </Link>

        {/* Desktop Navigation */}
        <nav className="hidden min-[1536px]:flex items-center gap-0.5" aria-label="Main Navigation">
          <Suspense fallback={<div className="hidden min-[1536px]:flex items-center gap-6" />}>
            <NavLinks />
          </Suspense>
        </nav>

        {/* Right Actions */}
        <div className="flex items-center gap-1.5 sm:gap-3">
          <Link className="relative grid place-items-center rounded-lg border border-[var(--color-rule)] h-9 w-9 text-[var(--color-accent)] hover:border-current"
            href={unread.length ? "/social?tab=alerts" : "/social"} title="Social Hub" onClick={() => setMenuOpen(false)} aria-label={`Social Hub · ${unread.length} unread`}>
            <Users size={18} />
            {unread.length > 0 && <span className="absolute -right-2 -top-2 rounded-full bg-orange-500 px-1.5 text-[11px] font-bold text-black">{unread.length}</span>}
          </Link>
          <AccountDialog />
          <SoundToggle />

          {/* Dynamic ELO Badge — reads from UserContext */}
          <Suspense fallback={null}>
            <EloBadge />
          </Suspense>

          <Link
            href="/clans"
            onClick={() => sounds.playClick()}
            className="btn-primary max-[470px]:!hidden !min-h-[38px] !px-4 text-sm"
          >
            Find War
          </Link>

          {/* Mobile Hamburger */}
          <button
            ref={menuToggleRef}
            className="min-[1536px]:hidden flex flex-col gap-1.5 p-2 rounded-lg hover:bg-[var(--color-paper-2)] transition-colors"
            aria-label={menuOpen ? "Close navigation menu" : "Open navigation menu"}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((o) => !o)}
          >
            <span className={`block w-5 h-0.5 bg-[var(--color-ink)] transition-all duration-200 ${menuOpen ? "rotate-45 translate-y-2" : ""}`} />
            <span className={`block w-5 h-0.5 bg-[var(--color-ink)] transition-all duration-200 ${menuOpen ? "opacity-0" : ""}`} />
            <span className={`block w-5 h-0.5 bg-[var(--color-ink)] transition-all duration-200 ${menuOpen ? "-rotate-45 -translate-y-2" : ""}`} />
          </button>
        </div>
      </div>

      {/* Mobile Drawer */}
      {menuOpen && (
        <nav
          className="min-[1536px]:hidden border-t border-[var(--color-rule)] bg-[var(--color-paper)]/95 backdrop-blur-xl px-4 py-4 flex flex-col gap-2 animate-fade-in"
          aria-label="Mobile Navigation"
        >
          <Suspense fallback={null}>
            <NavLinks onNavigate={() => setMenuOpen(false)} />
          </Suspense>
        </nav>
      )}
    </header>
  );
}
