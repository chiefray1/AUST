"use client";

import { VerifyView } from "@/components/verify-view";
import { useInitialQueryParam } from "@/lib/hooks";

export default function VerifyPage() {
  const code = useInitialQueryParam("code");
  return <VerifyView initialCode={code} />;
}
