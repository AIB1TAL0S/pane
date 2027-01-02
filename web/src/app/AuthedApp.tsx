import { ConvexClientProvider } from "@/app/ConvexClientProvider";
import { getToken } from "@/lib/auth-server";

/** Server component: reads the session cookie once and hands the token to the client provider. */
export async function AuthedApp({ children }: { children: React.ReactNode }) {
  const token = await getToken();
  return <ConvexClientProvider initialToken={token}>{children}</ConvexClientProvider>;
}
