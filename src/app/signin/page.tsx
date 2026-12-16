import Link from "next/link";

type Search = Record<string, string | string[] | undefined>;

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

function formError(params: Search, key: "signinError" | "signupError") {
  const message = first(params[key]);
  return message ? { message, email: first(params.email) } : null;
}

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const params = await searchParams;
  const signin = formError(params, "signinError");
  const signup = formError(params, "signupError");
  return (
    <main className="page narrow">
      <h1>Sign in to ClaimAtlas</h1>
      <p className="muted">
        Use the same browser as before and everything you made anonymously — maps, uploads and
        claims — moves into your account automatically.
      </p>

      <section className="auth-card">
        <h2>Sign in</h2>
        {signin ? (
          <p className="auth-error" role="alert">{signin.message}</p>
        ) : null}
        <form method="post" action="/api/auth/signin" className="stack">
          <label>
            Email
            <input type="email" name="email" required autoComplete="email" defaultValue={signin?.email ?? ""} />
          </label>
          <label>
            Password
            <input type="password" name="password" required autoComplete="current-password" />
          </label>
          <button type="submit" className="btn primary">Sign in</button>
        </form>
      </section>

      <section className="auth-card">
        <h2>New here? Create an account</h2>
        {signup ? (
          <p className="auth-error" role="alert">{signup.message}</p>
        ) : null}
        <form method="post" action="/api/auth/register" className="stack">
          <label>
            Email
            <input type="email" name="email" required autoComplete="email" defaultValue={signup?.email ?? ""} />
          </label>
          <label>
            Password
            <input type="password" name="password" required minLength={8} autoComplete="new-password" />
          </label>
          <p className="muted">Use at least 8 characters. Signing up keeps your anonymous work.</p>
          <button type="submit" className="btn">Sign up</button>
        </form>
      </section>

      <p className="muted">
        You can also <Link href="/">keep working anonymously</Link> — uploads are capped at
        3/hour until you sign in.
      </p>
    </main>
  );
}
