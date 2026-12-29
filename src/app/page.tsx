import { redirect } from "next/navigation";
import { getManager } from "@/lib/auth";

export default async function Home() {
  const manager = await getManager();
  redirect(manager ? "/builder" : "/login");
}
