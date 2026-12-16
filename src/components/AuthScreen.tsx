import { useState } from "react";
import type { FormEvent } from "react";
import logo from "../../Kyron_Logo.png";
import { apiUrl, type AuthResponse } from "../lib/api";

type Props = { onAuthenticated: (payload: AuthResponse) => void };

export default function AuthScreen({ onAuthenticated }: Props) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [signupCode, setSignupCode] = useState("");
  const [phone, setPhone] = useState("");
  const [discipline, setDiscipline] = useState("Boxing");
  const [location, setLocation] = useState("");
  const [experienceYears, setExperienceYears] = useState("0");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetch(apiUrl(`/api/auth/${mode}`), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(mode === "register" ? { name, email, password, signupCode, phone, discipline, location, experienceYears: Number(experienceYears) } : { email, password }),
      });
      const payload = await response.json().catch(() => ({})) as AuthResponse;
      if (!response.ok || !payload.token || !payload.coach) {
        throw new Error(payload.error || `Authentication failed (${response.status}).`);
      }
      onAuthenticated(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sign in. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-screen">
      <section className="auth-panel">
        <div className="auth-brand"><img src={logo} alt="Kyron" /><span>KYRON <small>COACH</small></span></div>
        <p className="eyebrow">THE COACH OPERATING SYSTEM</p>
        <h1>{mode === "login" ? "Welcome back." : "Build your coaching workspace."}</h1>
        <p className="auth-subtitle">Sign in to access your private coaching workspace.</p>
        <form onSubmit={submit} className="auth-form">
          {mode === "register" && <label>Full name<input autoComplete="name" value={name} onChange={e => setName(e.target.value)} minLength={2} required /></label>}
          <label>Email address<input type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} required /></label>
          {mode === "register" && <><label>Phone number<input type="tel" autoComplete="tel" value={phone} onChange={e => setPhone(e.target.value)} maxLength={30} required /></label><label>Primary coaching discipline<select value={discipline} onChange={e => setDiscipline(e.target.value)}><option>Boxing</option><option>Kickboxing</option><option>Muay Thai</option><option>MMA</option><option>Wrestling</option><option>Self-defence</option><option>Other</option></select></label><label>Training location<input value={location} onChange={e => setLocation(e.target.value)} maxLength={120} placeholder="City / area" required /></label><label>Years of coaching experience<input type="number" min="0" max="60" value={experienceYears} onChange={e => setExperienceYears(e.target.value)} required /></label><label>Coach invitation code<input type="password" autoComplete="off" value={signupCode} onChange={e => setSignupCode(e.target.value)} required /></label></>}
          <label>Password<input type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} value={password} onChange={e => setPassword(e.target.value)} minLength={12} maxLength={256} required /></label>
          {mode === "register" && <p className="auth-hint">Use at least 12 characters. Your professional credentials can be added to your Coach Profile after registration. Verification applies only to coach credentials and achievements.</p>}
          {error && <div className="auth-error" role="alert">{error}</div>}
          <button className="primary-button auth-submit" disabled={busy}>{busy ? "Please wait…" : mode === "login" ? "Sign in" : "Create coach account"}</button>
        </form>
        <p className="auth-switch">{mode === "login" ? "New to Kyron?" : "Already have an account?"} <button type="button" onClick={() => { setMode(mode === "login" ? "register" : "login"); setError(""); }}> {mode === "login" ? "Create an account" : "Sign in"}</button></p>
        <p className="auth-footnote">Your session expires after 12 hours. Use a unique password for Kyron.</p>
      </section>
    </main>
  );
}
