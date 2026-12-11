import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api, errorText } from "../api/client";
import { useLocalPath } from "../components/LocalLink";
import { useAuth } from "../store/auth";

/** A new password from the email link: /account/reset?uid=…&token=… */
export function ResetPasswordPage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const local = useLocalPath();
  const { signedIn } = useAuth();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { account } = await api.confirmPasswordReset({ uid: params.get("uid") ?? "", token: params.get("token") ?? "", password });
      signedIn(account);
      navigate(local("/account"), { replace: true });
    } catch (failure) {
      setError(errorText(failure, t("account.resetFailed")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="section">
      <div className="wrap wrap--narrow">
        <h1>{t("account.newPasswordTitle")}</h1>
        <form className="form card" onSubmit={submit}>
          <label className="field"><span>{t("account.newPassword")}</span><input required type="password" minLength={8} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} /></label>
          {error && <p className="notice notice--error" role="alert">{error}</p>}
          <button type="submit" className="button" disabled={busy}>{busy ? t("form.sending") : t("account.setPassword")}</button>
        </form>
      </div>
    </section>
  );
}
