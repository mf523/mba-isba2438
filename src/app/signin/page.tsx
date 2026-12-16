import Link from "next/link";
import AuthErrorNote from "@/components/AuthErrorNote";

export default function SignInPage() {
  return (
    <main className="page narrow">
      <h1>Sign in to ClaimAtlas</h1>
      <AuthErrorNote />
      <p className="muted">
        Use the same browser as before and everything you made anonymously — maps, uploads and
        claims — moves into your account automatically.
      </p>
      <form method="post" action="/api/auth/signin" className="stack">
        <label>
          Email
          <input type="email" name="email" required autoComplete="email" />
        </label>
        <label>
          Password
          <input type="password" name="password" required autoComplete="current-password" />
        </label>
        <button type="submit" className="btn primary">Sign in</button>
      </form>
      <form method="post" action="/api/auth/register" className="stack">
        <h2>New here?</h2>
        <p className="muted">Create an account with an email and a password (8+ characters).</p>
        <label>
          Email
          <input type="email" name="email" required autoComplete="email" />
        </label>
        <label>
          Password
          <input
            type="password"
            name="password"
            required
            minLength={8}
            autoComplete="new-password"
          />
        </label>
        <button type="submit" className="btn">Sign up</button>
      </form>
      <p className="muted">
        You can also <Link href="/">keep working anonymously</Link> — uploads are capped at
        3/hour until you sign in.
      </p>
    </main>
  );
}
