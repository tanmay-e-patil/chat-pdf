import "./globals.css";
import Providers from "@/components/Providers";
import { envClient } from "@/lib/env/client";
import { OpenPanelComponent } from "@openpanel/nextjs";
import { Toaster } from "react-hot-toast";

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="icon" href="/icon.svg" type="image/svg+xml" />
      </head>
      <body>
        {envClient.NEXT_PUBLIC_OPENPANEL_CLIENT_ID &&
          envClient.NEXT_PUBLIC_OPENPANEL_API_URL && (
            <OpenPanelComponent
              clientId={envClient.NEXT_PUBLIC_OPENPANEL_CLIENT_ID}
              apiUrl={envClient.NEXT_PUBLIC_OPENPANEL_API_URL}
              scriptUrl={envClient.NEXT_PUBLIC_OPENPANEL_SCRIPT_URL}
              trackScreenViews
              trackOutgoingLinks
            />
          )}
        <Providers>
          {children}
          <Toaster />
        </Providers>
      </body>
    </html>
  );
}
