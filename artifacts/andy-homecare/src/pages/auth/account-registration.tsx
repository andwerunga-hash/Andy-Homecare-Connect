import { useEffect, useState, type FormEvent } from "react";
import { useLocation } from "wouter";
import { useGetUserPayment, getGetUserPaymentQueryKey } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { KENYA_COUNTIES } from "@/lib/counties";
import { CONSTITUENCIES } from "@/lib/constituencies";
import { WARDS } from "@/lib/wards";
import { Navbar } from "@/components/shared/navbar";
import { Footer } from "@/components/shared/footer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Loader2, CheckCircle2, Clock, ShieldCheck, Smartphone } from "lucide-react";

type Role = "housekeeper" | "employer";
type FormValues = {
  fullName: string; role: Role; county: string; constituency: string; ward: string;
  phone: string; email: string; password: string; bio: string; salaryExpectation: string;
  skills: string; experience: string; languages: string; availability: string;
};
type SessionResponse = { user: { id:number; role:Role; phone:string; registrationFlow:string; accountStatus:string; paymentVerified:boolean } };
type PaymentStatus = { status?:string; paymentConfirmed?:boolean; paymentMethod?:string; mpesaReceiptNumber?:string|null; mpesaCode?:string|null; resultDescription?:string|null; amount?:number };

const emptyValues: FormValues = {
  fullName:"", role:"housekeeper", county:"", constituency:"", ward:"", phone:"",
  email:"", password:"", bio:"", salaryExpectation:"", skills:"", experience:"",
  languages:"", availability:""
};

export function AccountRegistration() {
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const [values,setValues] = useState<FormValues>(emptyValues);
  const [user,setUser] = useState<SessionResponse["user"]|null>(null);
  const [checkingSession,setCheckingSession] = useState(true);
  const [isSubmitting,setIsSubmitting] = useState(false);
  const [error,setError] = useState("");
  const [phoneNumber,setPhoneNumber] = useState("");
  const [paymentStarted,setPaymentStarted] = useState(false);
  const [paymentError,setPaymentError] = useState("");

  useEffect(() => {
    let cancelled=false;
    fetch("/api/auth/me",{credentials:"include"}).then(async response=>{
      if(response.status===401) return null;
      if(!response.ok) throw new Error("Unable to check your account session.");
      return await response.json() as SessionResponse;
    }).then(data=>{
      if(cancelled||!data) return;
      const current=data.user;
      if(current.registrationFlow==="payment_first" && current.accountStatus==="pending_payment") {
        setUser(current);\n        setPhoneNumber(current.phone || "");
      } else if(current.registrationFlow==="payment_first" && current.accountStatus==="pending_profile") {
        setLocation("/complete-profile");
      } else if(current.accountStatus==="active") setLocation("/");
    }).catch(e=>{if(!cancelled)setError(e instanceof Error?e.message:"Unable to check your account.");})
      .finally(()=>{if(!cancelled)setCheckingSession(false);});
    return ()=>{cancelled=true;};
  },[setLocation]);

  const {data:existingPayment}=useGetUserPayment(user?.id??0,{
    query:{
      queryKey:getGetUserPaymentQueryKey(user?.id??0),
      enabled:!!user?.id,
      retry:false,
      refetchInterval:2000,
      refetchOnWindowFocus:true,
      refetchOnReconnect:true
    }
  });
  const payment=existingPayment as PaymentStatus|undefined;
  const amount=user?.role==="housekeeper"?100:500;
  const paymentConfirmed=payment?.paymentConfirmed===true;

  function setField<K extends keyof FormValues>(field:K,value:FormValues[K]) {
    setValues(current=>({...current,[field]:value,...(field==="county"?{constituency:"",ward:""}:{}),...(field==="constituency"?{ward:""}:{})}));
  }

  async function startStk(phone:string) {
    const response=await fetch("/api/payments/stk",{
      method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({phoneNumber:phone})
    });
    const result=await response.json();
    if(!response.ok) throw new Error(result?.error||"Account created, but the M-PESA prompt could not be started. Sign in and retry payment.");
    setPhoneNumber(phone);
    setPaymentStarted(true);
    await queryClient.invalidateQueries({queryKey:getGetUserPaymentQueryKey(user?.id??result?.user?.id??0)});
  }

  async function handleSubmit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(""); setIsSubmitting(true);
    try {
      const payload={...values,fullName:values.fullName.trim(),phone:values.phone.trim(),email:values.email.trim().toLowerCase(),county:values.county.trim(),constituency:values.constituency.trim(),ward:values.ward.trim(),salaryExpectation:Number(values.salaryExpectation)};
      const response=await fetch("/api/auth/register",{
        method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},
        body:JSON.stringify(payload)
      });
      const result=await response.json();
      if(!response.ok) throw new Error(result?.message||"Unable to create your account.");
      const createdUser=result.user as SessionResponse["user"];
      setUser(createdUser);
      setPhoneNumber(values.phone);
      try {
        const stkResponse=await fetch("/api/payments/stk",{
          method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},
          body:JSON.stringify({phoneNumber:values.phone})
        });
        const stkResult=await stkResponse.json();
        if(!stkResponse.ok) throw new Error(stkResult?.error||"Account created. Sign in to retry payment.");
        setPaymentStarted(true);
        await queryClient.invalidateQueries({queryKey:getGetUserPaymentQueryKey(createdUser.id)});
      } catch(paymentRequestError) {
        setPaymentError(paymentRequestError instanceof Error?paymentRequestError.message:"Account created. Sign in to retry payment.");
      }
    } catch(requestError) {
      setError(requestError instanceof Error?requestError.message:"Unable to connect to the server.");
    } finally {setIsSubmitting(false);}
  }

  if(checkingSession) return <div className="min-h-[100dvh] flex flex-col bg-muted/20"><Navbar/><main className="flex-1 flex items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-primary"/></main><Footer/></div>;

  if(user) return (
    <div className="min-h-[100dvh] flex flex-col bg-muted/20"><Navbar/>
      <main className="flex-1 container mx-auto px-4 py-12 flex items-center justify-center">
        <section className="w-full max-w-xl rounded-3xl border bg-white p-6 shadow-sm md:p-10">
          <div className="text-center">
            {paymentConfirmed?<CheckCircle2 className="mx-auto mb-4 h-16 w-16 text-green-600"/>:<Clock className="mx-auto mb-4 h-16 w-16 text-amber-600"/>}
            <h1 className="mb-3 text-2xl font-extrabold">{paymentConfirmed?"Payment received successfully":"Complete your registration payment"}</h1>
            <p className="mb-5 text-muted-foreground">{paymentConfirmed?"Safaricom has confirmed your payment. Your full registration details have been saved. Your profile remains private until administrator approval.":"Your account and full profile details are saved. Approve the M-PESA prompt on your phone; this page checks for confirmation automatically."}</p>
            <div className="mb-6 rounded-2xl border border-primary/20 bg-[#FAF8F5] p-5">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Andy Homecare Connect Buy Goods Till</p>
              <p className="my-2 text-3xl font-extrabold tracking-wider text-primary">3785322</p>
              <p className="font-semibold">KSh {payment?.amount??amount}</p>
              {payment?.mpesaReceiptNumber||payment?.mpesaCode?<p className="mt-2 font-mono text-sm">Receipt: {payment.mpesaReceiptNumber||payment.mpesaCode}</p>:null}
            </div>
            {paymentConfirmed?<Alert><CheckCircle2 className="h-4 w-4"/><AlertTitle>Awaiting administrator review</AlertTitle><AlertDescription>You do not need to pay again. Your password and account details remain unchanged.</AlertDescription></Alert>:paymentError?<Alert variant="destructive"><AlertTitle>Payment prompt not started</AlertTitle><AlertDescription>{paymentError}</AlertDescription></Alert>:paymentStarted?<Alert><AlertTitle>STK Push sent</AlertTitle><AlertDescription>Check {phoneNumber} and enter your M-PESA PIN to approve the payment.</AlertDescription></Alert>:null}
            {!paymentConfirmed&&!paymentStarted&&<form className="mt-5 space-y-3" onSubmit={async e=>{e.preventDefault();setPaymentError("");try{await startStk(phoneNumber);}catch(err){setPaymentError(err instanceof Error?err.message:"Unable to start payment.");}}}>
              <Label htmlFor="retry-phone">M-PESA phone number</Label><Input id="retry-phone" value={phoneNumber} onChange={e=>setPhoneNumber(e.target.value)} required/>
              <Button className="w-full" type="submit"><Smartphone className="mr-2 h-4 w-4"/>Send M-PESA prompt</Button>
            </form>}
            <p className="mt-5 text-xs text-muted-foreground">Never share your M-PESA PIN. Payment confirmation does not bypass administrator approval.</p>
            <Button variant="outline" className="mt-5 w-full" onClick={()=>queryClient.invalidateQueries({queryKey:getGetUserPaymentQueryKey(user.id)})}>Refresh payment status</Button>
          </div>
        </section>
      </main><Footer/>
    </div>
  );

  const constituencies=values.county?(CONSTITUENCIES[values.county]??[]):[];
  const wardKey=values.constituency==="Chuka Igamba Ngombe"?"CHUKA/IGAMBANG'OM":values.constituency==="Ol Joro Orok"?"OL JOROK":values.constituency.toUpperCase();
  const wards=values.constituency?(WARDS[wardKey]??[]):[];

  return <div className="min-h-[100dvh] flex flex-col bg-muted/20"><Navbar/>
    <main className="flex-1 container mx-auto px-4 py-10 flex items-center justify-center">
      <section className="w-full max-w-3xl rounded-3xl border border-border/50 bg-white p-6 shadow-sm md:p-10">
        <h1 className="mb-2 text-3xl font-extrabold">Join Andy Homecare Connect</h1>
        <p className="mb-8 text-muted-foreground">Complete your account, profile and payment details below. You will not need a separate profile-registration page.</p>
        {error&&<Alert variant="destructive" className="mb-6"><AlertTitle>Unable to continue</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
        <form onSubmit={handleSubmit} className="space-y-8">
          <div className="space-y-4"><h2 className="text-lg font-bold">1. Account and login details</h2>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2"><Label htmlFor="role">I am registering as</Label><select id="role" required value={values.role} onChange={e=>setField("role",e.target.value as Role)} className="h-10 w-full rounded-md border bg-background px-3 text-sm"><option value="housekeeper">Househelp</option><option value="employer">Employer</option></select></div>
              <div className="space-y-2"><Label htmlFor="fullName">Full name</Label><Input id="fullName" autoComplete="name" required minLength={2} value={values.fullName} onChange={e=>setField("fullName",e.target.value)}/></div>
              <div className="space-y-2"><Label htmlFor="phone">Phone number</Label><Input id="phone" type="tel" autoComplete="tel" required minLength={10} value={values.phone} onChange={e=>setField("phone",e.target.value)} placeholder="07XXXXXXXX"/></div>
              <div className="space-y-2"><Label htmlFor="email">Email address</Label><Input id="email" type="email" autoComplete="email" required value={values.email} onChange={e=>setField("email",e.target.value)}/></div>
              <div className="space-y-2 md:col-span-2"><Label htmlFor="password">Create password</Label><Input id="password" type="password" autoComplete="new-password" required minLength={8} value={values.password} onChange={e=>setField("password",e.target.value)}/><p className="text-xs text-muted-foreground">At least 8 characters. You will use this password to log in later.</p></div>
            </div>
          </div>
          <div className="space-y-4"><h2 className="text-lg font-bold">2. Location details</h2>
            <div className="grid gap-4 md:grid-cols-3">
              <div className="space-y-2"><Label htmlFor="county">County</Label><select id="county" required value={values.county} onChange={e=>setField("county",e.target.value)} className="h-10 w-full rounded-md border bg-background px-3 text-sm"><option value="">Select county</option>{KENYA_COUNTIES.map(c=><option key={c}>{c}</option>)}</select></div>
              <div className="space-y-2"><Label htmlFor="constituency">Constituency</Label><select id="constituency" required disabled={!values.county} value={values.constituency} onChange={e=>setField("constituency",e.target.value)} className="h-10 w-full rounded-md border bg-background px-3 text-sm"><option value="">Select constituency</option>{constituencies.map(c=><option key={c}>{c}</option>)}</select></div>
              <div className="space-y-2"><Label htmlFor="ward">Ward</Label><select id="ward" required disabled={!values.constituency||wards.length===0} value={values.ward} onChange={e=>setField("ward",e.target.value)} className="h-10 w-full rounded-md border bg-background px-3 text-sm"><option value="">Select ward</option>{wards.map(w=><option key={w}>{w}</option>)}</select>{values.constituency&&wards.length===0&&<p className="text-xs text-muted-foreground">Ward list unavailable for this constituency. Contact support to complete registration.</p>}</div>
            </div>
          </div>
          <div className="space-y-4"><h2 className="text-lg font-bold">3. Profile details</h2>
            <div className="space-y-2"><Label htmlFor="bio">{values.role==="housekeeper"?"Tell employers about yourself":"About your household / opportunity"}</Label><Textarea id="bio" maxLength={500} value={values.bio} onChange={e=>setField("bio",e.target.value)} placeholder="A short introduction (optional)"/></div>
            <div className="space-y-2"><Label htmlFor="salary">{values.role==="housekeeper"?"Expected monthly salary (KSh)":"Monthly salary / budget offered (KSh)"}</Label><Input id="salary" type="number" min="1" step="1" required value={values.salaryExpectation} onChange={e=>setField("salaryExpectation",e.target.value)}/></div>
            <div className="space-y-2"><Label htmlFor="skills">{values.role==="housekeeper"?"Skills":"Skills required"}</Label><Textarea id="skills" required={values.role==="employer"} value={values.skills} onChange={e=>setField("skills",e.target.value)} placeholder="e.g. cleaning, cooking, childcare"/></div>
            <div className="space-y-2"><Label htmlFor="experience">{values.role==="housekeeper"?"Work experience":"Experience required"}</Label><Textarea id="experience" required={values.role==="employer"} value={values.experience} onChange={e=>setField("experience",e.target.value)} placeholder="Describe relevant experience"/></div>
            <div className="grid gap-4 md:grid-cols-2"><div className="space-y-2"><Label htmlFor="languages">Languages</Label><Input id="languages" value={values.languages} onChange={e=>setField("languages",e.target.value)} placeholder="e.g. English, Kiswahili"/></div><div className="space-y-2"><Label htmlFor="availability">Availability</Label><Input id="availability" value={values.availability} onChange={e=>setField("availability",e.target.value)} placeholder="e.g. Immediately, weekdays"/></div></div>
          </div>
          <div className="rounded-2xl border border-primary/20 bg-[#FAF8F5] p-5 text-center"><ShieldCheck className="mx-auto mb-2 h-7 w-7 text-primary"/><p className="font-semibold">Registration fee: KSh {values.role==="housekeeper"?100:500}</p><p className="mt-1 text-sm text-muted-foreground">Pay securely through M-PESA STK Push. Your profile remains private until administrator approval.</p></div>
          <Button type="submit" className="w-full rounded-full" disabled={isSubmitting}>{isSubmitting?<><Loader2 className="mr-2 h-4 w-4 animate-spin"/>Creating account and requesting payment...</>:"Complete registration and pay with M-PESA"}</Button>
        </form>
      </section>
    </main><Footer/></div>;
}
