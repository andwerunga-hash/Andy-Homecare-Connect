import { useEffect, useState } from "react";
import { KENYA_COUNTIES } from "@/lib/counties";
import { CONSTITUENCIES } from "@/lib/constituencies";
import { WARDS } from "@/lib/wards";
import { Link, useLocation } from "wouter";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import {
  getGetUserQueryKey,
  useCreateUser,
  useGetUser,
} from "@workspace/api-client-react";
import { Navbar } from "@/components/shared/navbar";
import { Footer } from "@/components/shared/footer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import {
  ArrowRight,
  CheckCircle2,
  Loader2,
  Info,
  ImageIcon,
  MessageCircle,
  X,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

const formSchema = z.object({
  role: z.enum(["employer", "housekeeper"]),
  fullName: z.string().min(2, "Name must be at least 2 characters"),
  county: z.string().min(2, "Please select a county"),
  constituency: z.string().min(2, "Please select a constituency"),
  ward: z.string().min(2, "Please select a ward"),
  phone: z.string().min(10, "Phone number must be at least 10 digits"),
  email: z.string().email("Invalid email").optional().or(z.literal("")),
  bio: z.string().max(500).optional(),
  salaryExpectation: z.coerce.number().min(1, "Please enter an expected salary"),
  skills: z.string().optional(),
  experience: z.string().optional(),
  languages: z.string().optional(),
  availability: z.string().optional(),
  photoUrl: z.string().optional(),
}).superRefine((values, ctx) => {
  if (values.role !== "employer") return;

  if (!values.skills?.trim()) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["skills"],
      message: "Please describe the skills needed for this role.",
    });
  }

  if (!values.experience?.trim()) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["experience"],
      message: "Please describe the experience required for this role.",
    });
  }
});

type FormValues = z.infer<typeof formSchema>;

const PENDING_REGISTRATION_KEY = "andy_pending_registration_user_id";
const WHATSAPP_VERIFICATION_NUMBER = "254706791121";

function buildWhatsAppVerificationUrl(values: FormValues): string {
  const isHousehelp = values.role === "housekeeper";
  const message = [
    "Hello Andy Homecare Connect team,",
    "I have submitted my registration and would like my details reviewed for verification.",
    "",
    `Account type: ${isHousehelp ? "Househelp" : "Employer"}`,
    `Full name: ${values.fullName.trim()}`,
    `Phone number: ${values.phone.trim()}`,
    `County: ${values.county}`,
    `Constituency: ${values.constituency}`,
    `Ward: ${values.ward}`,
    `${isHousehelp ? "Expected salary" : "Salary/budget offered"}: Ksh ${values.salaryExpectation} per month`,
    `${isHousehelp ? "Skills" : "Skills needed"}: ${values.skills?.trim() || "Not provided"}`,
    `${isHousehelp ? "Experience" : "Experience required"}: ${values.experience?.trim() || "Not provided"}`,
    `Availability: ${values.availability?.trim() || "Not provided"}`,
    "",
    "I understand that opening WhatsApp does not complete verification. The team must review my details.",
  ].join("\n");

  return `https://wa.me/${WHATSAPP_VERIFICATION_NUMBER}?text=${encodeURIComponent(message)}`;
}

export function Register() {
  const [, setLocation] = useLocation();
  const createUser = useCreateUser();
  const [submittedRegistration, setSubmittedRegistration] = useState<{
    userId: number;
    values: FormValues;
  } | null>(null);
  const [pendingUserId, setPendingUserId] = useState<number | null>(() => {
    const storedId = Number(
      window.localStorage.getItem(PENDING_REGISTRATION_KEY) ?? "",
    );
    return Number.isInteger(storedId) && storedId > 0 ? storedId : null;
  });
  const { data: pendingUser, isError: pendingUserNotFound } = useGetUser(
    pendingUserId ?? 0,
    {
      query: {
        queryKey: getGetUserQueryKey(pendingUserId ?? 0),
        enabled: pendingUserId != null,
        retry: false,
      },
    },
  );
  const [countyOpen, setCountyOpen] = useState(false);
  const [countySearch, setCountySearch] = useState("");
  const [constituencyOpen, setConstituencyOpen] = useState(false);
  const [constituencySearch, setConstituencySearch] = useState("");
  const [wardOpen, setWardOpen] = useState(false);
  const [wardSearch, setWardSearch] = useState("");
  
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      role: "housekeeper",
      fullName: "",
      county: "",
      constituency: "",
      ward: "",
      phone: "",
      email: "",
      bio: "",
      salaryExpectation: 0,
      skills: "",
      experience: "",
      languages: "",
      availability: "",
      photoUrl: "",
    },
  });

  const role = form.watch("role");
  const photoUrl = form.watch("photoUrl");
  const selectedCounty = form.watch("county");
  const selectedConstituency = form.watch("constituency");

  useEffect(() => {
    if (pendingUserNotFound) {
      window.localStorage.removeItem(PENDING_REGISTRATION_KEY);
      setPendingUserId(null);
    }
  }, [pendingUserNotFound]);

  useEffect(() => {
    if (submittedRegistration) {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, [submittedRegistration]);

  const selectedConstituencies = selectedCounty
    ? (CONSTITUENCIES[selectedCounty] ?? [])
    : [];

  const constituencyWardKey: Record<string, string> = {
    "Chuka Igamba Ngombe": "CHUKA/IGAMBANG'OM",
    "Ol Joro Orok": "OL JOROK",
    "Soin Sigowet": "SIGOWET/SOIN",
    "Suba North": "SUBA",
    "Suba South": "SUBA",
  };

  const wardKey =
    constituencyWardKey[selectedConstituency] ??
    selectedConstituency?.toUpperCase();

  const selectedWards = selectedConstituency
    ? (WARDS[wardKey] ?? [])
    : [];

  const handlePhotoChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      form.setError("photoUrl", {
        type: "manual",
        message: "Please select an image file.",
      });
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      form.setError("photoUrl", {
        type: "manual",
        message: "Photo must be smaller than 5MB.",
      });
      return;
    }

    const reader = new FileReader();

    reader.onload = () => {
      const img = new Image();

      img.onload = () => {
        const maxSize = 250;
        const scale = Math.min(1, maxSize / Math.max(img.width, img.height));

        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);

        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

        const compressed = canvas.toDataURL("image/jpeg", 0.40);

        form.clearErrors("photoUrl");
        form.setValue("photoUrl", compressed, {
          shouldDirty: true,
          shouldValidate: true,
        });
      };

      img.src = reader.result as string;
    };

    reader.readAsDataURL(file);
  };

  const removePhoto = () => {
    form.setValue("photoUrl", "", {
      shouldDirty: true,
      shouldValidate: true,
    });
  };


  const onSubmit = (values: FormValues) => {
    createUser.mutate(
      { data: values },
      {
        onSuccess: (user) => {
          window.localStorage.setItem(
            PENDING_REGISTRATION_KEY,
            String(user.id),
          );
          setSubmittedRegistration({ userId: user.id, values });
        },
      }
    );
  };

  const counties = KENYA_COUNTIES;

  return (
    <div className="min-h-[100dvh] flex flex-col bg-muted/20">
      <Navbar />

      <main className="flex-1 container mx-auto px-4 py-12 max-w-3xl">
        <div className="bg-white rounded-3xl p-6 md:p-10 shadow-sm border border-border/50">
          <div className="mb-8">
            <h1 className="text-3xl font-extrabold mb-2">Join the Community</h1>
            <p className="text-muted-foreground text-lg">Create your profile to connect with trusted families and house helps across Kenya.</p>
          </div>

          {submittedRegistration ? (
            <section
              className="rounded-2xl border border-primary/20 bg-primary/5 p-6 md:p-8"
              data-testid="status-registration-submitted"
            >
              <div className="mb-6 flex items-start gap-4">
                <CheckCircle2
                  className="mt-1 h-7 w-7 shrink-0 text-primary"
                  aria-hidden="true"
                />
                <div>
                  <h2 className="text-2xl font-bold">Registration details saved</h2>
                  <p className="mt-2 text-muted-foreground">
                    Your profile has been created. You can now send the details
                    you entered to our team for review on WhatsApp.
                  </p>
                </div>
              </div>

              <Alert className="mb-6">
                <Info className="h-4 w-4" />
                <AlertTitle>Verification requires a team review</AlertTitle>
                <AlertDescription>
                  Opening WhatsApp does not send the message automatically or
                  complete verification. Review the prefilled message and tap
                  Send; our team must then review your details.
                </AlertDescription>
              </Alert>

              <div className="space-y-4">
                <Button
                  asChild
                  size="lg"
                  className="h-auto min-h-12 w-full whitespace-normal rounded-full bg-green-700 px-5 py-3 text-center font-bold text-white hover:bg-green-800"
                >
                  <a
                    href={buildWhatsAppVerificationUrl(submittedRegistration.values)}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="link-whatsapp-registration"
                  >
                    <MessageCircle className="h-5 w-5 shrink-0" aria-hidden="true" />
                    Send Registration Details for Verification on WhatsApp
                  </a>
                </Button>

                <p className="text-center text-sm text-muted-foreground">
                  If WhatsApp does not open,{" "}
                  <a
                    className="font-semibold text-primary underline underline-offset-4"
                    href={buildWhatsAppVerificationUrl(submittedRegistration.values)}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="link-whatsapp-registration-fallback"
                  >
                    open the prefilled message using this link
                  </a>
                  .
                </p>

                <Button
                  type="button"
                  variant="outline"
                  className="w-full rounded-full font-semibold"
                  onClick={() =>
                    setLocation(`/payment?userId=${submittedRegistration.userId}`)
                  }
                  data-testid="button-continue-to-payment"
                >
                  Continue to payment
                  <ArrowRight className="h-5 w-5" aria-hidden="true" />
                </Button>
              </div>
            </section>
          ) : (
            <>
              {pendingUser && !pendingUser.paymentVerified && (
                <Alert className="mb-8">
                  <Info className="h-4 w-4" />
                  <AlertTitle>Registration in progress</AlertTitle>
                  <AlertDescription className="flex flex-col items-start gap-3">
                    <span>
                      Your details are saved. Continue to the payment step without
                      starting again.
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() =>
                        setLocation(`/payment?userId=${pendingUser.id}`)
                      }
                    >
                      Resume payment
                    </Button>
                  </AlertDescription>
                </Alert>
              )}

              <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-8">
              
              <FormField
                control={form.control}
                name="role"
                render={({ field }) => (
                  <FormItem className="space-y-3">
                    <FormLabel className="text-base font-bold">I am a...</FormLabel>
                    <FormControl>
                      <RadioGroup
                        onValueChange={(nextRole) => {
                          if (nextRole !== field.value) {
                            form.setValue("skills", "");
                            form.setValue("experience", "");
                            form.setValue("languages", "");
                          }
                          field.onChange(nextRole);
                        }}
                        defaultValue={field.value}
                        className="grid md:grid-cols-2 gap-4"
                      >
                        <Label
                          htmlFor="role-housekeeper"
                          className={`flex flex-col items-center justify-between rounded-xl border-2 p-4 cursor-pointer hover:bg-muted/50 transition-colors ${
                            field.value === "housekeeper" ? "border-primary bg-primary/5" : "border-border"
                          }`}
                        >
                          <RadioGroupItem value="housekeeper" id="role-housekeeper" className="sr-only" />
                          <span className="font-bold text-lg mb-1">House Help</span>
                          <span className="text-sm text-muted-foreground font-normal text-center">I am looking for domestic work</span>
                        </Label>
                        <Label
                          htmlFor="role-employer"
                          className={`flex flex-col items-center justify-between rounded-xl border-2 p-4 cursor-pointer hover:bg-muted/50 transition-colors ${
                            field.value === "employer" ? "border-primary bg-primary/5" : "border-border"
                          }`}
                        >
                          <RadioGroupItem value="employer" id="role-employer" className="sr-only" />
                          <span className="font-bold text-lg mb-1">Employer</span>
                          <span className="text-sm text-muted-foreground font-normal text-center">I want to hire a house help</span>
                        </Label>
                      </RadioGroup>
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <div className="grid md:grid-cols-2 gap-6">
                <FormField
                  control={form.control}
                  name="fullName"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Full Name</FormLabel>
                      <FormControl>
                        <Input placeholder="e.g. Jane Wanjiku" {...field} className="bg-muted/30" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="phone"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Phone Number</FormLabel>
                      <FormControl>
                        <Input placeholder="e.g. 0712345678" type="tel" {...field} className="bg-muted/30" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="county"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>County</FormLabel>
                      <Popover open={countyOpen} onOpenChange={(open) => { setCountyOpen(open); if (!open) setCountySearch(""); }}>
                        <PopoverTrigger asChild>
                          <FormControl>
                            <Button
                              type="button"
                              variant="outline"
                              role="combobox"
                              className="w-full justify-between bg-muted/30 font-normal"
                            >
                              {field.value || "Select county"}
                              <span className="ml-2 opacity-50">⌄</span>
                            </Button>
                          </FormControl>
                        </PopoverTrigger>
                        <PopoverContent className="w-[--radix-popover-trigger-width] p-2" align="start">
                          <Input
                            autoFocus
                            value={countySearch}
                            onChange={(e) => setCountySearch(e.target.value)}
                            placeholder="Type county name..."
                            className="mb-2 h-11 bg-white"
                          />
                          <div className="max-h-60 overflow-y-auto">
                            {counties
                              .filter((county) => county.toLowerCase().includes(countySearch.toLowerCase()))
                              .map((county) => (
                                <button
                                  key={county}
                                  type="button"
                                  onClick={() => {
                                    field.onChange(county);
                                    form.setValue("constituency", "");
                                    form.setValue("ward", "");
                                    setCountySearch("");
                                    setCountyOpen(false);
                                  }}
                                  className="w-full rounded-md px-3 py-2 text-left text-sm hover:bg-muted"
                                >
                                  {county}
                                </button>
                              ))}
                            {counties.filter((county) => county.toLowerCase().includes(countySearch.toLowerCase())).length === 0 && (
                              <p className="py-3 text-center text-sm text-muted-foreground">No county found.</p>
                            )}
                          </div>
                        </PopoverContent>
                      </Popover>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="constituency"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Constituency</FormLabel>
                      <Popover
                        open={constituencyOpen}
                        onOpenChange={(open) => {
                          setConstituencyOpen(open);
                          if (!open) setConstituencySearch("");
                        }}
                      >
                        <PopoverTrigger asChild>
                          <FormControl>
                            <Button
                              type="button"
                              variant="outline"
                              role="combobox"
                              disabled={!selectedCounty}
                              className="w-full justify-between bg-muted/30 font-normal"
                            >
                              {field.value || (selectedCounty ? "Select constituency" : "Select county first")}
                              <span className="ml-2 opacity-50">⌄</span>
                            </Button>
                          </FormControl>
                        </PopoverTrigger>
                        <PopoverContent className="w-[--radix-popover-trigger-width] p-2" align="start">
                          <Input
                            autoFocus
                            value={constituencySearch}
                            onChange={(e) => setConstituencySearch(e.target.value)}
                            placeholder="Type constituency name..."
                            className="mb-2 h-11 bg-white"
                          />
                          <div className="max-h-60 overflow-y-auto">
                            {selectedConstituencies
                              .filter((constituency) =>
                                constituency.toLowerCase().includes(constituencySearch.toLowerCase())
                              )
                              .map((constituency) => (
                                <button
                                  key={constituency}
                                  type="button"
                                  onClick={() => {
                                    field.onChange(constituency);
                                    form.setValue("ward", "");
                                    setConstituencySearch("");
                                    setConstituencyOpen(false);
                                  }}
                                  className="w-full rounded-md px-3 py-2 text-left text-sm hover:bg-muted"
                                >
                                  {constituency}
                                </button>
                              ))}
                            {selectedConstituencies.filter((constituency) =>
                              constituency.toLowerCase().includes(constituencySearch.toLowerCase())
                            ).length === 0 && (
                              <p className="py-3 text-center text-sm text-muted-foreground">
                                No constituency found.
                              </p>
                            )}
                          </div>
                        </PopoverContent>
                      </Popover>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="ward"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Ward</FormLabel>
                      <Popover
                        open={wardOpen}
                        onOpenChange={(open) => {
                          setWardOpen(open);
                          if (!open) setWardSearch("");
                        }}
                      >
                        <PopoverTrigger asChild>
                          <FormControl>
                            <Button
                              type="button"
                              variant="outline"
                              role="combobox"
                              disabled={!selectedConstituency}
                              className="w-full justify-between bg-muted/30 font-normal"
                            >
                              {field.value || (selectedConstituency ? "Select ward" : "Select constituency first")}
                              <span className="ml-2 opacity-50">⌄</span>
                            </Button>
                          </FormControl>
                        </PopoverTrigger>
                        <PopoverContent className="w-[--radix-popover-trigger-width] p-2" align="start">
                          <Input
                            autoFocus
                            value={wardSearch}
                            onChange={(e) => setWardSearch(e.target.value)}
                            placeholder="Type ward name..."
                            className="mb-2 h-11 bg-white"
                          />
                          <div className="max-h-60 overflow-y-auto">
                            {selectedWards
                              .filter((ward) =>
                                ward.toLowerCase().includes(wardSearch.toLowerCase())
                              )
                              .map((ward) => (
                                <button
                                  key={ward}
                                  type="button"
                                  onClick={() => {
                                    field.onChange(ward);
                                    setWardSearch("");
                                    setWardOpen(false);
                                  }}
                                  className="w-full rounded-md px-3 py-2 text-left text-sm hover:bg-muted"
                                >
                                  {ward}
                                </button>
                              ))}
                            {selectedWards.filter((ward) =>
                              ward.toLowerCase().includes(wardSearch.toLowerCase())
                            ).length === 0 && (
                              <p className="py-3 text-center text-sm text-muted-foreground">
                                No ward found.
                              </p>
                            )}
                          </div>
                        </PopoverContent>
                      </Popover>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="email"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Email (Optional)</FormLabel>
                      <FormControl>
                        <Input placeholder="e.g. jane@example.com" type="email" {...field} className="bg-muted/30" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <FormField
                control={form.control}
                name="photoUrl"
                render={({ field }) => (
                  <FormItem>
                    <div className="rounded-2xl border border-dashed border-primary/40 bg-primary/5 p-6">
                      <div className="flex flex-col md:flex-row md:items-center gap-5">
                        <div className="w-24 h-24 rounded-full overflow-hidden bg-muted border-2 border-white shadow flex items-center justify-center flex-shrink-0">
                          {photoUrl ? (
                            <img
                              src={photoUrl}
                              alt="Profile preview"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <ImageIcon className="w-9 h-9 text-muted-foreground" />
                          )}
                        </div>

                        <div className="flex-1">
                          <FormLabel className="text-base font-bold">
                            Profile Photo <span className="text-muted-foreground font-normal">(Optional)</span>
                          </FormLabel>

                          <p className="text-sm text-muted-foreground mt-1 mb-3">
                            Upload a clear photo of yourself. This helps employers and house helps identify the right person.
                          </p>

                          <div className="flex flex-wrap gap-2">
                            <label className="inline-flex items-center justify-center rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground cursor-pointer hover:opacity-90 transition-opacity">
                              <ImageIcon className="w-4 h-4 mr-2" />
                              {photoUrl ? "Change Photo" : "Upload Photo"}
                              <input
                                type="file"
                                accept="image/jpeg,image/png,image/webp"
                                className="hidden"
                                onChange={handlePhotoChange}
                              />
                            </label>

                            {photoUrl && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={removePhoto}
                              >
                                <X className="w-4 h-4 mr-1" />
                                Remove
                              </Button>
                            )}
                          </div>

                          <p className="text-xs text-muted-foreground mt-2">
                            JPG, PNG or WebP • Maximum 5MB
                          </p>

                          {form.formState.errors.photoUrl && (
                            <p className="text-sm text-red-600 mt-2">
                              {form.formState.errors.photoUrl.message}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <div className="grid md:grid-cols-2 gap-6">
                <FormField
                  control={form.control}
                  name="salaryExpectation"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>
                        {role === "employer" ? "Budget (Ksh/month)" : "Expected Salary (Ksh/month)"}
                      </FormLabel>
                      <FormControl>
                        <Input type="number" placeholder="e.g. 15000" {...field} className="bg-muted/30" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="availability"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Availability</FormLabel>
                      <FormControl>
                        <Input placeholder="e.g. Immediate, Full-time, Live-in" {...field} className="bg-muted/30" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              {role === "housekeeper" ? (
                <div className="grid md:grid-cols-2 gap-6 p-6 bg-accent/20 rounded-2xl border border-accent">
                  <FormField
                    control={form.control}
                    name="skills"
                    render={({ field }) => (
                      <FormItem className="md:col-span-2">
                        <FormLabel>Skills</FormLabel>
                        <FormControl>
                          <Input placeholder="e.g. Cooking, Cleaning, Childcare, Laundry (comma separated)" {...field} className="bg-white" />
                        </FormControl>
                        <FormDescription>Separate skills with commas</FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="experience"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Experience</FormLabel>
                        <FormControl>
                          <Input placeholder="e.g. 5 years" {...field} className="bg-white" />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="languages"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Languages</FormLabel>
                        <FormControl>
                          <Input placeholder="e.g. English, Swahili" {...field} className="bg-white" />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
              ) : (
                <div className="grid md:grid-cols-2 gap-6 p-6 bg-accent/20 rounded-2xl border border-accent">
                  <FormField
                    control={form.control}
                    name="skills"
                    render={({ field }) => (
                      <FormItem className="md:col-span-2">
                        <FormLabel>Skills needed (Required)</FormLabel>
                        <FormControl>
                          <Input
                            placeholder="e.g. Cooking, childcare, cleaning"
                            {...field}
                            className="bg-white"
                            data-testid="input-employer-skills"
                          />
                        </FormControl>
                        <FormDescription>
                          List the skills you need in the person you hire.
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="experience"
                    render={({ field }) => (
                      <FormItem className="md:col-span-2">
                        <FormLabel>Experience required (Required)</FormLabel>
                        <FormControl>
                          <Input
                            placeholder="e.g. 2 years, or entry-level welcome"
                            {...field}
                            className="bg-white"
                            data-testid="input-employer-experience"
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
              )}

              <FormField
                control={form.control}
                name="bio"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>About You</FormLabel>
                    <FormControl>
                      <Textarea 
                        placeholder={role === "employer" ? "Tell us about your family and home..." : "Tell us about yourself and your work ethic..."}
                        className="resize-none h-32 bg-muted/30" 
                        {...field} 
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {createUser.isError && (
                <Alert variant="destructive">
                  <AlertTitle>Error</AlertTitle>
                  <AlertDescription>
                    {createUser.error?.data?.error || createUser.error?.message || JSON.stringify(createUser.error) || "Failed to register. Please try again."}
                  </AlertDescription>
                </Alert>
              )}

              <div className="pt-6 border-t border-border flex justify-end">
                <Button 
                  type="submit" 
                  size="lg" 
                  className="rounded-full px-8 font-bold h-12 w-full md:w-auto"
                  disabled={createUser.isPending}
                >
                  {createUser.isPending ? (
                    <>
                      <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                      Creating Profile...
                    </>
                  ) : (
                    <>
                      Continue to Verification <ArrowRight className="ml-2 w-5 h-5" />
                    </>
                  )}
                </Button>
              </div>

            </form>
              </Form>
            </>
          )}
        </div>
      </main>

      <Footer />
    </div>
  );
}
