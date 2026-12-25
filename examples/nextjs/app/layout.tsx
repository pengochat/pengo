import type { Metadata } from "next";
import Script from "next/script";

export const metadata: Metadata = { title: "Harbour Coffee" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <Script id="pengo" strategy="afterInteractive">
          {`
            window.pengo = window.pengo || function () { (window.pengo.q = window.pengo.q || []).push(arguments); };
            window.pengo.propertyId = 'YOUR_WEBSITE_ID';
            var s = document.createElement('script');
            s.async = true;
            s.src = 'https://app.pengo.chat/embed.js?v=2';
            document.head.appendChild(s);
          `}
        </Script>
      </body>
    </html>
  );
}
