import "./globals.css";
import AppShell from "@/components/AppShell";

export const viewport = {
  themeColor: "#14131b",
  width: "device-width",
  initialScale: 1,
};

export const metadata = {
  title: "Clash of Codes — Competitive Clan Wars for Coders",
  description: "Clash of Clans style competitive programming. Build algorithmic clan defenses, attack opposing bases, earn stars, and climb the global ELO ladder.",
  keywords: ["competitive programming", "clan wars", "code battles", "algorithmic challenges", "online judge"],
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Chivo:wght@400;600;700&family=JetBrains+Mono:wght@400;500&family=Saira+Condensed:wght@800&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="min-h-screen flex flex-col bg-[var(--color-paper)] text-[var(--color-ink)] selection:bg-[var(--color-accent)] selection:text-[var(--color-accent-ink)]">
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
