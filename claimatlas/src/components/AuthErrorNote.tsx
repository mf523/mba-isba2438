"use client";

import { useEffect, useState } from "react";

export default function AuthErrorNote() {
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const error = new URLSearchParams(window.location.search).get("authError");
      if (error) setMessage(error);
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  if (!message) return null;
  return (
    <p className="auth-error" role="alert">
      Sign-in failed: {message}
    </p>
  );
}
