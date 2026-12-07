import { ClerkProvider } from "@clerk/nextjs";
import { isDevAuthEnabled } from "@/lib/dev-mode";

export const dynamic = "force-dynamic";

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  if (isDevAuthEnabled()) {
    return <>{children}</>;
  }
  return <ClerkProvider>{children}</ClerkProvider>;
}
