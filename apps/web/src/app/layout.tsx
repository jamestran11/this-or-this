import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Link from "next/link";
import { Suspense } from "react";
import { AccountMenu } from "@/components/account-menu";
import "./globals.css";

// globals.css (shadcn theme) reads the sans font from --font-sans.
const geistSans = Geist({
  variable: "--font-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "ThisOrThis",
  description: "Quick polls: pick the one you like more.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <header className="flex h-14 items-center justify-between border-b px-4 sm:px-6">
          <Link href="/" className="font-semibold tracking-tight">
            ThisOrThis
          </Link>
          {/* Reads the session cookie, so it renders per request inside Suspense. */}
          <Suspense fallback={<div className="h-7" />}>
            <AccountMenu />
          </Suspense>
        </header>
        {children}
      </body>
    </html>
  );
}
