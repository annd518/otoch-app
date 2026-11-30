import { redirect } from "next/navigation";

// The staff web has no public landing page: admin.otoch.app opens the sign-in page,
// and middleware.ts sends an already signed-in user on to /dashboard.
export default function Home() {
  redirect("/auth/login");
}
