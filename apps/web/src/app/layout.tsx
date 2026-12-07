import type { ReactNode } from "react";
import "./globals.css";

export const metadata = {
  title: "Slate",
  description: "The AI writes. The writer directs.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
