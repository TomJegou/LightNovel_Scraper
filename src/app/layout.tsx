import type { Metadata, Viewport } from "next";
import { Inter, Literata } from "next/font/google";
import "./globals.css";

import { ThemeProvider } from "@/components/theme-provider";
import { THEME_STORAGE_KEY } from "@/components/theme";
import { cn } from "@/lib/utils";

const font = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

// Body text of the text reader.
const reading = Literata({
  variable: "--font-literata",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: {
    default: "LightNovel Scraper",
    template: "%s — LightNovel Scraper",
  },
  description: "Read your FlipHTML5 light novels on any device.",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f5f2" },
    { media: "(prefers-color-scheme: dark)", color: "#0e0e10" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // suppressHydrationWarning: next-themes sets the class before React hydrates.
    <html
      lang="en"
      className={cn("h-full antialiased", font.variable, reading.variable)}
      suppressHydrationWarning
    >
      <body className="flex min-h-full flex-col">
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
          // Same key as before the move to next-themes: saved choices survive.
          storageKey={THEME_STORAGE_KEY}
        >
          {children}
        </ThemeProvider>
      </body>
    </html>
  );
}
