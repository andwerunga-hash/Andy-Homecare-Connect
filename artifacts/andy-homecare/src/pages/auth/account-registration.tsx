import { useEffect, useState, type FormEvent } from "react";
import { useLocation } from "wouter";
import { KENYA_COUNTIES } from "@/lib/counties";
import { Navbar } from "@/components/shared/navbar";
import { Footer } from "@/components/shared/footer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Loader2 } from "lucide-react";

type Role = "housekeeper" | "employer";

type FormValues = {
  fullName: string;
  role: Role;
  county: string;
  phone: string;
  email: string;
  password: string;
};

type SessionResponse = {
  user: {
    registrationFlow: string;
    accountStatus: string;
  };
};

export function AccountRegistration() {
  const [, setLocation] = useLocation();
  const [values, setValues] = useState<FormValues>({
    fullName: "",
    role: "housekeeper",
    county: "",
    phone: "",
    email: "",
    password: "",
  });
  const [checkingSession, setCheckingSession] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;

    fetch("/api/auth/me", { credentials: "include" })
      .then(async (response) => {
        if (response.status === 401) return null;
        if (!response.ok) throw new Error("Unable to check your account session.");
        return (await response.json()) as SessionResponse;
      })
      .then((data) => {
        if (cancelled || !data) return;
        const user = data.user;
        if (user.registrationFlow === "payment_first") {
          setLocation(
            user.accountStatus === "pending_profile"
              ? "/complete-profile"
              : user.accountStatus === "pending_payment"
                ? "/payment"
                : "/",
          );
        } else if (user.accountStatus === "active") {
          setLocation("/");
        }
      })
      .catch((requestError: unknown) => {
        if (!cancelled) {
          setError(
            requestError instanceof Error
              ? requestError.message
              : "Unable to check your account session.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setCheckingSession(false);
      });

    return () => {
      cancelled = true;
    };
  }, [setLocation]);

  function setField<K extends keyof FormValues>(field: K, value: FormValues[K]) {
    setValues((current) => ({ ...current, [field]: value }));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setIsSubmitting(true);

    try {
      const response = await fetch("/api/auth/register", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...values,
          fullName: values.fullName.trim(),
          phone: values.phone.trim(),
          email: values.email.trim().toLowerCase(),
          county: values.county.trim(),
        }),
      });
      const result = await response.json();
      if (!response.ok) {
        setError(result?.message || "Unable to create your account.");
        return;
      }
      setLocation("/payment");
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

  if (checkingSession) {
    return (
      <div className="min-h-[100dvh] flex flex-col bg-muted/20">
        <Navbar />
        <main className="flex-1 flex items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </main>
        <Footer />
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] flex flex-col bg-muted/20">
      <Navbar />
      <main className="flex-1 container mx-auto flex items-center justify-center px-4 py-12">
        <section className="w-full max-w-xl rounded-3xl border border-border/50 bg-white p-6 shadow-sm md:p-10">
          <h1 className="mb-2 text-3xl font-extrabold">Join the Community</h1>
          <p className="mb-8 text-muted-foreground">
            Create your account first. After payment approval, you can complete
            your profile.
          </p>

          {error && (
            <Alert variant="destructive" className="mb-6">
              <AlertTitle>Unable to continue</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="account-role">I am a...</Label>
              <select
                id="account-role"
                value={values.role}
                onChange={(event) => {
                  const role = event.target.value;
                  if (role === "housekeeper" || role === "employer") {
                    setField("role", role);
                  }
                }}
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="housekeeper">Househelp</option>
                <option value="employer">Employer</option>
              </select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="account-name">Full name</Label>
              <Input
                id="account-name"
                autoComplete="name"
                required
                minLength={2}
                value={values.fullName}
                onChange={(event) => setField("fullName", event.target.value)}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="account-county">County</Label>
              <select
                id="account-county"
                required
                value={values.county}
                onChange={(event) => setField("county", event.target.value)}
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="">Select county</option>
                {KENYA_COUNTIES.map((county) => (
                  <option key={county} value={county}>
                    {county}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="account-phone">Phone number</Label>
              <Input
                id="account-phone"
                type="tel"
                autoComplete="tel"
                required
                minLength={10}
                value={values.phone}
                onChange={(event) => setField("phone", event.target.value)}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="account-email">Email address</Label>
              <Input
                id="account-email"
                type="email"
                autoComplete="email"
                required
                value={values.email}
                onChange={(event) => setField("email", event.target.value)}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="account-password">Password</Label>
              <Input
                id="account-password"
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={values.password}
                onChange={(event) => setField("password", event.target.value)}
              />
              <p className="text-xs text-muted-foreground">At least 8 characters.</p>
            </div>

            <p className="text-center text-sm text-muted-foreground">
              Registration fee: KSh {values.role === "housekeeper" ? 100 : 500}.
              Your profile remains private until approved.
            </p>

            <Button type="submit" className="w-full rounded-full" disabled={isSubmitting}>
              {isSubmitting ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Creating account...
                </>
              ) : (
                "Create account and continue to payment"
              )}
            </Button>
          </form>
        </section>
      </main>
      <Footer />
    </div>
  );
}
