"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { ApiError } from "@/lib/api-client";
import { Eye, EyeOff } from "lucide-react";

export default function LoginPage() {
  const { login } = useAuth();
  const router = useRouter();
  const [loginValue, setLoginValue] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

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
    <main style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 20, minHeight: "100vh", padding: "24px 16px" }}>
      <form onSubmit={handleSubmit} className="card" style={{ display: "flex", flexDirection: "column", gap: 20, width: "100%", maxWidth: 400, padding: 32, borderRadius: 16 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <span className="app-logo" style={{ width: 44, height: 44, fontSize: 18, borderRadius: 10 }} aria-hidden>
            Ц
          </span>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <span style={{ fontSize: 20, fontWeight: 700 }}>Цемент ERP</span>
            <span className="small">Вход в систему</span>
          </div>
        </div>

        <label className="field">
          <span className="lbl">Логин</span>
          <input
            className="input"
            style={{ height: 48, fontSize: 15, borderRadius: 10 }}
            value={loginValue}
            onChange={(e) => setLoginValue(e.target.value)}
            autoComplete="username"
            required
          />
        </label>
        <div className="field">
          <label htmlFor="password" className="lbl">
            Пароль
          </label>
          <div style={{ position: "relative" }}>
            <input
              id="password"
              className="input"
              style={{ height: 48, fontSize: 15, borderRadius: 10, paddingRight: 52 }}
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
            />
            <button
              type="button"
              className="btn ghost icon"
              style={{ position: "absolute", right: 4, top: 4 }}
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? "Скрыть пароль" : "Показать пароль"}
            >
              {showPassword ? <EyeOff size={20} aria-hidden /> : <Eye size={20} aria-hidden />}
            </button>
          </div>
        </div>

        {error && <p className="small neg">{error}</p>}

        <button type="submit" className="btn pri wide" style={{ height: 48, fontSize: 15, borderRadius: 10 }} disabled={isSubmitting}>
          {isSubmitting ? "Входим..." : "Войти"}
        </button>

        <p className="small" style={{ textAlign: "center" }}>
          Забыли пароль? Обратитесь к администратору.
        </p>
      </form>
    </main>
  );
}
