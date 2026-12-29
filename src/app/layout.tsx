import type { Metadata } from "next";
import "./globals.css";
import "./dark-theme.css";
import "./dark-fixes.css";

// Apply the saved theme before first paint so dark mode never flashes white.
const THEME_BOOT = `try{var t=localStorage.getItem("theme");if(t==="dark"||t==="light")document.documentElement.dataset.theme=t}catch(e){}`;

export const metadata: Metadata = {
  title: "Shift Builder",
  description: "Manager-only schedule builder, published to Square",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
