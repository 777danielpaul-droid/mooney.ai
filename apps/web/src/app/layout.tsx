import type { Metadata, Viewport } from "next";
import Script from "next/script";
import { Chakra_Petch, Orbitron } from "next/font/google";
import "./globals.css";

// Type pair from the AItoys.tech design system: Chakra Petch for UI text,
// Orbitron for headings, labels and the wordmark.
const chakra = Chakra_Petch({
  variable: "--font-chakra",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

const orbitron = Orbitron({
  variable: "--font-orbitron",
  subsets: ["latin"],
  weight: ["500", "600", "700", "800"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "Mooney AI Studios",
  description: "Open-source, local-first video editor for creators.",
};

export const viewport: Viewport = {
  // The editor is a fixed application surface; pinch-zooming the chrome breaks
  // canvas pointer math and helps nobody.
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  themeColor: "#04030a",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // `data-theme` is set here rather than by a client script: dark is the
    // default, so there is no flash to avoid and no hydration mismatch to risk.
    <html lang="en" data-theme="dark" className={`${chakra.variable} ${orbitron.variable} h-full`}>
      <body className="h-full overflow-hidden">
        {children}
        <div className="ambient-edge" aria-hidden="true" />
        {/* Puter.js: optional sign-in and AI for the assistant. The editor itself
            never depends on it, so it loads after the page is interactive. */}
        <Script src="https://js.puter.com/v2/" strategy="afterInteractive" />
      </body>
    </html>
  );
}
