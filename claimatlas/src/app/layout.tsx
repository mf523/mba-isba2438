import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ClaimAtlas",
  description:
    "Turn one paper into a verifiable map of supporting and contradicting evidence across research.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
