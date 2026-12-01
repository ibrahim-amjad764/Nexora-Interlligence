import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";

export default function Home() {
  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-6 bg-muted/30 p-4 text-center">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold">WhatsApp AI Business Assistant</h1>
        <p className="text-muted-foreground">
          Multi-tenant SaaS for WhatsApp-powered AI customer conversations.
        </p>
      </div>
      <div className="flex gap-3">
        <Link href="/login" className={buttonVariants()}>
          Sign in
        </Link>
        <Link href="/signup" className={buttonVariants({ variant: "outline" })}>
          Create account
        </Link>
      </div>
    </main>
  );
}
