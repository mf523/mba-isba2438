import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./lite.css";

export const metadata: Metadata = {
  title: "ClaimAtlas Lite",
  description: "Claim-and-evidence maps across your own papers, entirely in your browser.",
};

export default function LiteLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
