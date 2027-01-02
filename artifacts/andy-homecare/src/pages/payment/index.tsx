import { useState, useEffect } from "react";
import { Link, useLocation } from "wouter";
import { useGetUserPayment, getGetUserPaymentQueryKey } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Navbar } from "@/components/shared/navbar";
import { Footer } from "@/components/shared/footer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Loader2, CheckCircle2, ShieldCheck, Info, Clock, Smartphone } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";

type SessionUser = {
  id: number;
  role: "employer" | "housekeeper";
  accountStatus: string;
  registrationFlow: string;
  paymentVerified: boolean;
};

type PaymentStatus = {
  status?: string;
  paymentMethod?: string;
  paymentConfirmed?: boolean;
  mpesaReceiptNumber?: string | null;
  mpesaCode?: string | null;
  resultDescription?: string | null;
  phoneNumber?: string | null;
  amount?: number;
};

export function Payment() {
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState(true);
  const [authError, setAuthError] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetch("/api/auth/me", { credentials: "include" })
      .then(async (response) => {
        if (response.status === 401) {
          setLocation("/login");
          return null;
        }
        if (!response.ok) throw new Error("Unable to check your account.");
        return (await response.json()) as { user: SessionUser };
      })
      .then((result) => {
        if (!cancelled && result) setUser(result.user);
      })
      .catch((requestError: unknown) => {
        if (!cancelled) setAuthError(requestError instanceof Error ? requestError.message : "Unable to check your account.");
      })
      .finally(() => {
        if (!cancelled) setIsAuthLoading(false);
      });
    return () => { cancelled = true; };
  }, [setLocation]);

  const { data: existingPayment, isLoading: isPaymentLoading } = useGetUserPayment(user?.id ?? 0, {
    query: {
      queryKey: getGetUserPaymentQueryKey(user?.id ?? 0),
      enabled: !!user?.id && user.registrationFlow === "payment_first",
      retry: false,
      refetchInterval: 2000,
      refetchOnWindowFocus: true,
      refetchOnReconnect: true,
    },
  });
  const payment = existingPayment as PaymentStatus | undefined;
  const requiredAmount = user?.role === "housekeeper" ? 100 : 500;


  async function startPayment(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError("");
    setMessage("");
    setIsSubmitting(true);
    try {
      const response = await fetch("/api/payments/stk", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phoneNumber }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to start M-PESA payment.");
      setMessage(data.message || "STK Push sent. Check your phone.");
      await queryClient.invalidateQueries({ queryKey: getGetUserPaymentQueryKey(user?.id ?? 0) });
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : "Unable to start M-PESA payment.");
    } finally {
      setIsSubmitting(false);
    }
  }

  if (isAuthLoading || (!!user && isPaymentLoading)) {
    return <div className="min-h-[100dvh] flex flex-col bg-muted/20"><Navbar /><main className="flex-1 flex items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-primary" /></main><Footer /></div>;
  }

  if (!user) {
    return <div className="min-h-screen flex flex-col bg-muted/20"><Navbar /><main className="flex-1 container mx-auto px-4 py-20 text-center"><Info className="w-16 h-16 text-muted-foreground mx-auto mb-4" /><h1 className="text-2xl font-bold mb-2">Sign-in required</h1><p className="text-muted-foreground mb-8">{authError || "Please sign in to continue with your payment."}</p><Link href="/login"><Button>Member Login</Button></Link></main><Footer /></div>;
  }

  if (user.registrationFlow !== "payment_first" || user.accountStatus === "active") {
    return <div className="min-h-[100dvh] flex flex-col bg-muted/20"><Navbar /><main className="flex-1 container mx-auto px-4 py-20 text-center"><h1 className="mb-3 text-2xl font-bold">No payment is required</h1><p className="mb-8 text-muted-foreground">Existing accounts keep their current payment and profile status.</p><Link href={`/profile/${user.id}`}><Button>Go to Profile</Button></Link></main><Footer /></div>;
  }

  if (user.accountStatus === "pending_profile" || user.paymentVerified) {
    return <div className="min-h-[100dvh] flex flex-col bg-muted/20"><Navbar /><main className="flex-1 container mx-auto px-4 py-20 text-center"><CheckCircle2 className="mx-auto mb-4 h-16 w-16 text-primary" /><h1 className="mb-3 text-2xl font-bold">Payment approved</h1><p className="mb-8 text-muted-foreground">Continue to complete your profile registration.</p><Link href="/complete-profile"><Button>Complete Profile</Button></Link></main><Footer /></div>;
  }

  if (user.accountStatus !== "pending_payment") {
    return <div className="min-h-[100dvh] flex flex-col bg-muted/20"><Navbar /><main className="flex-1 container mx-auto px-4 py-20"><Alert variant="destructive" className="mx-auto max-w-lg"><AlertTitle>Account unavailable</AlertTitle><AlertDescription>Your account cannot submit a registration payment. Contact support for assistance.</AlertDescription></Alert></main><Footer /></div>;
  }

  const paymentAwaiting = payment?.status === "pending";
  const paymentConfirmed = payment?.paymentConfirmed === true;
  const paymentFailed = payment?.status === "rejected";

  return (
    <div className="min-h-[100dvh] flex flex-col bg-muted/20">
      <Navbar />
      <main className="flex-1 container mx-auto px-4 py-12 flex items-center justify-center">
        <div className="w-full max-w-lg bg-white rounded-3xl p-6 md:p-10 shadow-sm border border-border/50 relative overflow-hidden">
          <div className="absolute top-0 left-0 right-0 h-2 bg-gradient-to-r from-primary to-accent" />
          {paymentAwaiting ? (
            <div className="text-center py-8">
              {paymentConfirmed ? (
                <CheckCircle2 className="w-16 h-16 mx-auto mb-5 text-green-600" />
              ) : (
                <Clock className="w-16 h-16 mx-auto mb-5 text-yellow-600" />
              )}
              <h1 className="text-2xl font-bold mb-3">{paymentConfirmed ? "Payment received successfully" : "Waiting for M-PESA confirmation"}</h1>
              <Badge variant="outline" className="mb-5">KSh {payment?.amount ?? requiredAmount}</Badge>
              <p className="text-muted-foreground mb-4">{paymentConfirmed ? "Safaricom has confirmed your payment. Your registration is now awaiting administrator review. You do not need to pay again." : "Approve the M-PESA prompt on your phone. This page will update automatically when Safaricom confirms the transaction."}</p>
              {(payment?.mpesaReceiptNumber || payment?.mpesaCode) && <p className="font-mono text-sm mb-3">Receipt: {payment.mpesaReceiptNumber || payment.mpesaCode}</p>}
              {!paymentConfirmed && payment?.resultDescription && <p className="text-xs text-muted-foreground">{payment.resultDescription}</p>}
              {paymentConfirmed && <p className="mt-3 text-sm font-medium text-green-700">Your account and password are safe. Profile visibility remains subject to administrator approval.</p>}
              {paymentConfirmed && <Button className="w-full mt-5" onClick={() => setLocation("/")}>Return to Home</Button>}
              {payment?.paymentMethod === "manual" && <p className="text-sm text-muted-foreground mt-3">A payment code was previously submitted and is awaiting administrator review.</p>}
              <Button variant="outline" className="w-full mt-6" onClick={() => queryClient.invalidateQueries({ queryKey: getGetUserPaymentQueryKey(user.id) })}>Refresh payment status</Button>
            </div>
          ) : (
            <>
              <div className="text-center mb-8">
                <div className="w-16 h-16 bg-primary/10 rounded-full flex items-center justify-center mx-auto mb-4"><ShieldCheck className="w-8 h-8 text-primary" /></div>
                <h1 className="text-2xl font-extrabold mb-2">Complete Your Registration Payment</h1>
                <p className="text-muted-foreground">A one-time payment of <strong>KSh {requiredAmount}</strong> is required to continue.</p>
              </div>
              <div className="bg-[#FAF8F5] border border-primary/20 rounded-2xl p-6 mb-6 text-center">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">Andy Homecare Connect Buy Goods Till</p>
                <p className="text-3xl font-extrabold tracking-wider text-primary">3785322</p>
                <p className="text-xs text-muted-foreground mt-2">The STK prompt will be sent to your phone. Confirm the business name and amount before entering your PIN.</p>
              </div>
              {paymentFailed && <Alert variant="destructive" className="mb-5"><AlertTitle>Previous payment was not completed</AlertTitle><AlertDescription>{payment?.resultDescription || "You can request a new STK Push."}</AlertDescription></Alert>}
              {message && <Alert className="mb-5"><AlertTitle>STK Push initiated</AlertTitle><AlertDescription>{message}</AlertDescription></Alert>}
              {submitError && <Alert variant="destructive" className="mb-5"><AlertTitle>Unable to initiate payment</AlertTitle><AlertDescription>{submitError}</AlertDescription></Alert>}
              <form onSubmit={startPayment} className="space-y-5">
                <div>
                  <label htmlFor="mpesa-phone" className="block text-sm font-bold mb-2">M-PESA phone number</label>
                  <div className="relative"><Smartphone className="absolute left-3 top-3 h-5 w-5 text-muted-foreground" /><Input id="mpesa-phone" value={phoneNumber} onChange={(event) => setPhoneNumber(event.target.value)} placeholder="07XXXXXXXX or 2547XXXXXXXX" className="pl-11 text-lg" required /></div>
                  <p className="text-xs text-muted-foreground mt-2">Use the number that should receive the M-PESA prompt.</p>
                </div>
                <Button type="submit" size="lg" className="w-full rounded-full font-bold h-14" disabled={isSubmitting}>
                  {isSubmitting ? <><Loader2 className="mr-2 h-5 w-5 animate-spin" />Sending STK Push...</> : `Pay KSh ${requiredAmount} with M-PESA`}
                </Button>
                <p className="text-center text-xs text-muted-foreground">Your account will only proceed after Safaricom confirms the payment and an administrator approves it.</p>
              </form>
            </>
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
}
