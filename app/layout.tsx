import type { Metadata, Viewport } from "next";
import Script from "next/script";
import "./globals.css";
import AnalyticsTracker from "@/components/AnalyticsTracker";
import { Suspense } from "react";

export const metadata: Metadata = {
  title: "WaifuDance AI - AI Dance Video Generator | Turn Photos into Dance Videos",
  description: "Turn a photo into a fun AI dance video in seconds. Choose from trending dance templates and effects, and create clips ready for TikTok, Reels, and Shorts.",
  keywords: [
    "AI dance video generator",
    "photo to dance video",
    "anime dance animation",
    "TikTok dance template",
    "Reels dance clips",
    "YouTube Shorts dance",
    "AI animation from photo",
  ],
  robots: "index, follow",
  openGraph: {
    title: "WaifuDance AI - AI Dance Video Generator",
    description:
      "Turn a photo into a fun AI dance video in seconds. Trending templates for TikTok, Reels, and Shorts.",
    url: "https://www.waifudance.com/",
    siteName: "WaifuDance AI",
    images: [
      {
        url: "/og-images/dance-video-preview.png",
        width: 1200,
        height: 630,
        alt: "WaifuDance AI preview",
      },
    ],
    locale: "en_US",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "WaifuDance AI - AI Dance Video Generator",
    description:
      "Turn a photo into a fun AI dance video in seconds. Trending templates for TikTok, Reels, and Shorts.",
    images: ["/og-images/dance-video-preview.png"],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <head>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              "@context": "https://schema.org",
              "@type": "SoftwareApplication",
              "name": "WaifuDance AI",
              "description": "AI tool that turns a photo into a fun dance video. Trending dance templates and effects for TikTok, Instagram Reels, and YouTube Shorts.",
              "applicationCategory": "MultimediaSoftware",
              "featureList": ["AI dance video generator", "Trending dance templates", "Anime character animation"],
              "offers": { "@type": "Offer", "price": "0", "priceCurrency": "USD" }
            })
          }}
        />
      </head>
      <body>
        {/* Umami — self-hosted at stats.kina.men (Kurt team). next/script
            handles the hydration quirks that stripped the raw <script>
            tag from <head> on earlier builds. Auto-track is left on so
            Umami counts initial loads AND SPA pushState navigations;
            AnalyticsTracker's own pageview goes to Firebase only. */}
        {process.env.NEXT_PUBLIC_UMAMI_WEBSITE_ID && (
          <Script
            src="https://stats.kina.men/script.js"
            data-website-id={process.env.NEXT_PUBLIC_UMAMI_WEBSITE_ID}
            strategy="afterInteractive"
          />
        )}
        <Suspense fallback={null}>
          <AnalyticsTracker />
        </Suspense>
        {children}
      </body>
    </html>
  );
}

