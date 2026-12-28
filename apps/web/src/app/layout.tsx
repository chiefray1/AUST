import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

import { Providers } from "./providers";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "AUST Innovation & Startup Development Ecosystem",
    template: "%s · AUST Innovation",
  },
  description:
    "The African University of Science and Technology platform guiding student innovators through a 10-stage journey with AI mentorship, supervision, assessment, incubation and a verifiable Innovation Passport.",
};

export const viewport: Viewport = {
  themeColor: "#0b1f3a",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
