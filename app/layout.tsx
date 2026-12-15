import type { Metadata } from "next";
import "./globals.css";
import "./gallery.css";
import "./books.css";
import "./preferences.css";
import "./floating-html.css";

export const metadata: Metadata = {
  icons: { icon: "/icons/dragon-d.svg" },
  title: "Dundra",
  description: "Your self-hosted character and story workspace.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
