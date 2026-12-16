import { cookies } from "next/headers";
import Link from "next/link";
import { getPrisma } from "@/lib/identity";
import { sessionUserIdFrom } from "@/lib/identity";

export default async function SiteHeader() {
  let email: string | null = null;
  let trialNote: string | null = null;
  try {
    const jar = await cookies();
    const token = jar.get("claimatlas_session")?.value;
    if (token) {
      const request = new Request("http://local", { headers: { cookie: `claimatlas_session=${token}` } });
      const userId = sessionUserIdFrom(request);
      if (userId) {
        const user = await getPrisma().user.findUnique({ where: { id: userId } });
        if (user && !user.isAnonymous) {
          email = user.email;
          if (user.plan === "FREE") {
            const { trialGrantsUsed, TRIAL_PAPERS } = await import("@/lib/entitlements");
            const remaining = Math.max(0, TRIAL_PAPERS - (await trialGrantsUsed(user.id)));
            trialNote = ` · hosted trial ${remaining}/${TRIAL_PAPERS} left`;
          }
        }
      }
    }
  } catch {
    email = null;
  }
  return (
    <header className="site-header">
      <nav className="site-nav">
        <Link href="/">Workspace</Link>
        <Link href="/upload">Upload</Link>
        <Link href="/maps/new">New claim map</Link>
      </nav>
      <span className="muted">
        {email ? (
          <>
            Signed in as {email}
            {trialNote ?? ""}
          </>
        ) : (
          <>Anonymous mode — uploads are capped at 3/hour.</>
        )}
      </span>
      {email ? (
        <form action="/api/auth/signout" method="post">
          <button type="submit" className="btn small">Sign out</button>
        </form>
      ) : (
        <a className="btn small primary" href="/api/auth/google/start">Sign in with Google</a>
      )}
    </header>
  );
}
