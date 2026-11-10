"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { ApiError } from "@/lib/api-client";

export default function LoginPage() {
  const { login } = useAuth();
  const router = useRouter();
  const [loginValue, setLoginValue] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setIsSubmitting(true);
    try {
      await login(loginValue, password);
      router.push("/dashboard");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось войти");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main style={{ display: "grid", placeItems: "center", minHeight: "100vh", padding: 16 }}>
      <form onSubmit={handleSubmit} className="card" style={{ display: "flex", flexDirection: "column", gap: 18, width: "100%", maxWidth: 380, padding: 30 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <span className="app-logo" style={{ width: 38, height: 38, fontSize: 17 }} aria-hidden>
            D
          </span>
          <div>
            <h1 style={{ fontSize: 20 }}>Distro CRM</h1>
            <p className="small">Вход в систему</p>
          </div>
        </div>

        <label className="field">
          <span className="lbl">Логин</span>
          <input className="input" value={loginValue} onChange={(e) => setLoginValue(e.target.value)} autoComplete="username" required />
        </label>
        <label className="field">
          <span className="lbl">Пароль</span>
          <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        </label>

        {error && <p className="small neg">{error}</p>}

        <button type="submit" className="btn pri wide" disabled={isSubmitting}>
          {isSubmitting ? "Входим..." : "Войти"}
        </button>
      </form>
    </main>
  );
}
