import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Institute OS", template: "%s | Institute OS" },
  description: "Institute management platform.",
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
