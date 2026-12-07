"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FileText } from "lucide-react";

type Props = {
  defaultEmail: string;
};

export default function DevSignInForm({ defaultEmail }: Props) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [email, setEmail] = useState(defaultEmail);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const redirectTo = searchParams.get("redirect_url") || "/upload";

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const response = await fetch("/api/dev-auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        setError(body?.error ?? "Sign-in failed");
        return;
      }
      router.push(redirectTo);
      router.refresh();
    } catch {
      setError("Network error while signing in");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#070A12] px-6 py-16 text-white">
      <div className="mx-auto max-w-md rounded-[2rem] border border-white/10 bg-white/[.05] p-8 shadow-2xl shadow-black/50 backdrop-blur-xl">
        <div className="mb-6 flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-xl bg-emerald-400 text-slate-950">
            <FileText className="size-5" />
          </span>
          <div>
            <h1 className="text-xl font-semibold">ChatPDF Local Preview</h1>
            <p className="text-sm text-slate-400">
              Sign in with the local dev account
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="dev-email" className="text-sm text-slate-300">
              Email
            </label>
            <Input
              id="dev-email"
              name="email"
              type="email"
              required
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="border-white/15 bg-slate-950/70 text-white"
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="dev-password" className="text-sm text-slate-300">
              Password
            </label>
            <Input
              id="dev-password"
              name="password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter dev password"
              className="border-white/15 bg-slate-950/70 text-white"
            />
          </div>

          {error && (
            <p role="alert" className="text-sm text-red-300">
              {error}
            </p>
          )}

          <Button
            type="submit"
            disabled={submitting}
            className="w-full rounded-full bg-emerald-400 text-slate-950 hover:bg-emerald-300"
          >
            {submitting ? "Signing in…" : "Sign in"}
          </Button>
        </form>
      </div>
    </div>
  );
}
