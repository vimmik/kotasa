import type { Metadata, Viewport } from "next";
import "@fontsource-variable/geist";
import "./globals.css";
import { BRAND } from "@/lib/brand";
import { Ambient } from "@/components/ambient";
import { NewYear } from "@/components/new-year";
import { Analytics } from "@vercel/analytics/next";

export const metadata: Metadata = {
  title: { default: `${BRAND.name} — ${BRAND.tagline}`, template: `%s · ${BRAND.name}` },
  description: BRAND.description,
  applicationName: BRAND.name,
  authors: [{ name: BRAND.developer.name, url: BRAND.developer.url }],
  creator: BRAND.developer.name,
  appleWebApp: { capable: true, title: BRAND.name, statusBarStyle: "default" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f5f7f5" },
    { media: "(prefers-color-scheme: dark)", color: BRAND.colors.darkBg },
  ],
};

// Applies the saved theme before paint so there's no light/dark flash.
const themeScript = `try{var t=localStorage.getItem('theme');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch(e){}`;

// The browser offers "install" early, often before React runs: keep the offer for our own button (lib/device.ts).
const installScript = `addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.kotasaInstall=e;dispatchEvent(new Event('kotasa:install'))})`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased" data-scroll-behavior="smooth" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: `${themeScript};${installScript}` }} />
      </head>
      <body className="min-h-full font-sans">
        <Ambient />
        {children}
        <NewYear />
        <Analytics />
      </body>
    </html>
  );
}
