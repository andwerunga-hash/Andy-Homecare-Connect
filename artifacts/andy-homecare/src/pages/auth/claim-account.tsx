import { useState, type FormEvent } from "react";
import { Link } from "wouter";
import { Navbar } from "@/components/shared/navbar";
import { Footer } from "@/components/shared/footer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { CheckCircle2, Loader2 } from "lucide-react";

export function ClaimAccount() {
  const [userId, setUserId] = useState("");
  const [claimToken, setClaimToken] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isComplete, setIsComplete] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setIsSubmitting(true);

    try {
      const response = await fetch("/api/auth/claim", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: Number(userId),
          claimToken: claimToken.trim(),
          password,
        }),
      });
      const result = await response.json();
      if (!response.ok) {
        setError(result?.message || "Unable to claim this account.");
        return;
      }
      setIsComplete(true);
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Unable to connect to the server.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="min-h-[100dvh] flex flex-col bg-muted/20">
      <Navbar />
      <main className="flex-1 container mx-auto flex items-center justify-center px-4 py-12">
        <section className="w-full max-w-lg rounded-3xl border border-border/50 bg-white p-6 shadow-sm md:p-10">
          <h1 className="mb-2 text-3xl font-extrabold">Claim an Existing Profile</h1>
          <p className="mb-8 text-muted-foreground">
            If an administrator has verified your identity, enter the one-time
            claim code they provided. Claiming a legacy account does not require
            another payment.
          </p>

          {isComplete ? (
            <Alert>
              <CheckCircle2 className="h-4 w-4" />
              <AlertTitle>Account claimed</AlertTitle>
              <AlertDescription>
                Your existing profile and payment history are unchanged. Sign in
                with the password you just created.
                <div className="mt-4">
                  <Link href="/login">
                    <Button>Member Login</Button>
                  </Link>
                </div>
              </AlertDescription>
            </Alert>
          ) : (
            <>
              {error && (
                <Alert variant="destructive" className="mb-6">
                  <AlertTitle>Unable to claim account</AlertTitle>
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}

              <form onSubmit={handleSubmit} className="space-y-5">
                <div className="space-y-2">
                  <Label htmlFor="claim-user-id">Existing profile ID</Label>
                  <Input
                    id="claim-user-id"
                    type="number"
                    min="1"
                    required
                    value={userId}
                    onChange={(event) => setUserId(event.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="claim-token">One-time claim code</Label>
                  <Input
                    id="claim-token"
                    autoComplete="off"
                    minLength={64}
                    maxLength={64}
                    required
                    value={claimToken}
                    onChange={(event) => setClaimToken(event.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="claim-password">New password</Label>
                  <Input
                    id="claim-password"
                    type="password"
                    autoComplete="new-password"
                    minLength={8}
                    required
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                  />
                </div>
                <Button type="submit" className="w-full" disabled={isSubmitting}>
                  {isSubmitting ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Claiming account...
                    </>
                  ) : (
                    "Claim Existing Account"
                  )}
                </Button>
              </form>
            </>
          )}
        </section>
      </main>
      <Footer />
    </div>
  );
}
