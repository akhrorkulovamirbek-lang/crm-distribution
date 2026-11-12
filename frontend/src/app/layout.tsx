import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { AuthProvider } from "@/lib/auth-context";
import "./globals.css";

// The design's typeface: Inter, with its Cyrillic set.
const uiFont = Inter({
  variable: "--font-ui",
  subsets: ["latin", "cyrillic"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "Цемент ERP",
  description: "CRM-система для управления дистрибуцией",
};

/** Applies the saved theme before the first paint, so a dark-theme user never sees a white flash.
 * (The switch itself lives in the top bar — see theme.ts.) */
const THEME_INIT = `try{if(localStorage.getItem("crm.theme")==="dark")document.documentElement.dataset.theme="dark"}catch(e){}`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // suppressHydrationWarning: the script above may add data-theme before React hydrates <html>.
    <html lang="ru" className={uiFont.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT }} />
      </head>
      <body>
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
