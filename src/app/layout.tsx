import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Institute OS",
  description: "Institute management platform (Phase 01 starter).",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
