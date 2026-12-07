import { Suspense } from "react";
import { SignIn } from "@clerk/nextjs";
import DevSignInForm from "@/components/DevSignInForm";
import { getDevCredentials } from "@/lib/dev-auth";
import { isDevAuthEnabled } from "@/lib/dev-mode";

export const dynamic = "force-dynamic";

export default function Page() {
  if (isDevAuthEnabled()) {
    const creds = getDevCredentials();
    return (
      <Suspense fallback={null}>
        <DevSignInForm defaultEmail={creds.email} />
      </Suspense>
    );
  }
  return (
    <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
      <SignIn />
    </div>
  );
}
