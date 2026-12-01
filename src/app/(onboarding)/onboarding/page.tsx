import type { Metadata } from "next";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { CreateBusinessForm } from "@/components/business/create-business-form";

export const metadata: Metadata = { title: "Set up your business" };

export default function OnboardingPage() {
  return (
    <main className="flex min-h-svh items-center justify-center bg-muted/30 p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle className="text-xl">Set up your business</CardTitle>
          <CardDescription>
            Create a business to start managing WhatsApp conversations. You can
            add more businesses later.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <CreateBusinessForm />
        </CardContent>
      </Card>
    </main>
  );
}
