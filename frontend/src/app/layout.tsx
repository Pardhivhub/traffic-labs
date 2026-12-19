import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "traffic-labs — Professional Traffic Impact Analysis",
  description: "Instantly generate professional SUMO traffic simulations to prove your development won't cause gridlock.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body suppressHydrationWarning className="antialiased min-h-screen bg-traffix-darker text-slate-50 font-sans">
        {children}
      </body>
    </html>
  );
}

