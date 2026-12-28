"use client";

import { useParams } from "next/navigation";

import { VerifyView } from "@/components/verify-view";

export default function VerifyCodePage() {
  const params = useParams<{ code: string }>();
  const raw = typeof params?.code === "string" ? params.code : "";
  const decoded = raw ? decodeURIComponent(raw) : "";
  return <VerifyView key={decoded} initialCode={decoded} />;
}
