import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Inter } from "next/font/google";
import { Suspense } from "react";
import { AccountMenu } from "@/components/account-menu";
import { Logo } from "@/components/logo";
import "./globals.css";

// globals.css reads these CSS variables: Inter for text, Bricolage Grotesque for headings.
const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

const bricolage = Bricolage_Grotesque({
  variable: "--font-bricolage",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "ThisOrThis",
  description: "Quick polls: pick the one you like more.",
};

export const viewport: Viewport = {
  // Colors the phone's browser bar to match the yellow ground.
  themeColor: "#ffd84d",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${inter.variable} ${bricolage.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">
        <header className="flex h-16 shrink-0 items-center justify-between gap-3 px-4 sm:px-6">
          <Logo />
          {/* Reads the session cookie, so it renders per request inside Suspense. */}
          <Suspense fallback={<div className="h-9" />}>
            <AccountMenu />
          </Suspense>
        </header>
        {children}
      </body>
    </html>
  );
}
