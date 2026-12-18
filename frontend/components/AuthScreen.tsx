import { useRef, useState, type FormEvent } from "react";
import { ArrowRight, Eye, EyeOff } from "lucide-react";
import { Button, Input } from "./ui";
import { WelcomePanel } from "./WelcomePanel";
import styles from "./AuthScreen.module.css";

interface AuthScreenProps {
  email: string;
  password: string;
  signup: boolean;
  loading: boolean;
  message: string;
  confirmationPending: boolean;
  resending: boolean;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onGoogle: () => void;
  onEmailChange: (email: string) => void;
  onPasswordChange: (password: string) => void;
  onToggle: () => void;
  onResend: () => void;
}

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <path fill="#4285f4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.9c1.71-1.57 2.7-3.89 2.7-6.62Z"/>
      <path fill="#34a853" d="M9 18c2.43 0 4.47-.81 5.96-2.18l-2.91-2.26c-.81.54-1.84.86-3.05.86-2.34 0-4.33-1.58-5.04-3.71H.95v2.33A9 9 0 0 0 9 18Z"/>
      <path fill="#fbbc05" d="M3.96 10.71a5.41 5.41 0 0 1 0-3.42V4.96H.95a9.01 9.01 0 0 0 0 8.08Z"/>
      <path fill="#ea4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.34l2.58-2.58A8.65 8.65 0 0 0 9 0 9 9 0 0 0 .95 4.96l3.01 2.33C4.67 5.16 6.66 3.58 9 3.58Z"/>
    </svg>
  );
}

export function AuthScreen({
  email, password, signup, loading, message, confirmationPending, resending,
  onSubmit, onGoogle, onEmailChange, onPasswordChange, onToggle, onResend,
}: AuthScreenProps) {
  const [showPassword, setShowPassword] = useState(false);
  const [method, setMethod] = useState<"email" | "google">("email");
  const emailField = useRef<HTMLInputElement>(null);
  const busy = loading || resending;
  const googleBusy = loading && method === "google";
  const emailBusy = loading && method === "email";

  return (
    <main className={`auth ${styles.screen}`}>
      <WelcomePanel />
      <section className={styles.login} aria-labelledby="auth-heading">
        <div className={`form ${styles.form}`}>
          <h2 id="auth-heading">{signup ? "연구 공간 만들기" : "다시 만나서 반갑습니다."}</h2>
          <p className={styles.help}>
            {signup ? "계정을 만들고 관심 있는 논문을 모아보세요." : "로그인하고 내 라이브러리에서 이어 읽으세요."}
          </p>
          <Button
            type="button" variant="outline" className={`google-button ${styles.action}`}
            disabled={busy} onClick={() => {
              setShowPassword(false);
              setMethod("google");
              onGoogle();
            }}
          >
            <GoogleMark />
            {googleBusy ? "Google 계정 연결 중…" : "Google로 계속하기"}
          </Button>
          <div className={styles.separator}>또는 이메일로 {signup ? "가입" : "로그인"}</div>
          <form onSubmit={event => {
            event.preventDefault();
            if (busy) return;
            setMethod("email");
            setShowPassword(false);
            onSubmit(event);
          }}>
            <div className={styles.field}>
              <label htmlFor="auth-email">이메일</label>
              <Input
                id="auth-email" name="email" type="email" ref={emailField}
                autoComplete={signup ? "email" : "username"} required readOnly={busy}
                value={email} onChange={event => onEmailChange(event.target.value)}
                placeholder="name@example.com"
              />
            </div>
            <div className={styles.field}>
              <label htmlFor="auth-password">비밀번호</label>
              <div className={styles.password}>
                <Input
                  id="auth-password" name="password" type={showPassword ? "text" : "password"}
                  autoComplete={signup ? "new-password" : "current-password"} required readOnly={busy}
                  minLength={signup ? 8 : 1} value={password}
                  onChange={event => onPasswordChange(event.target.value)}
                  placeholder={signup ? "8자 이상 입력" : "비밀번호 입력"}
                />
                <Button
                  type="button" variant="ghost" size="icon" disabled={busy}
                  aria-label={showPassword ? "비밀번호 숨기기" : "비밀번호 보기"}
                  aria-controls="auth-password"
                  onClick={() => setShowPassword(value => !value)}
                >
                  {showPassword ? <EyeOff size={18} aria-hidden="true"/> : <Eye size={18} aria-hidden="true"/>}
                </Button>
              </div>
            </div>
            <Button type="submit" className={styles.action} disabled={busy}>
              {emailBusy ? "인증 처리 중…" : signup ? "회원가입" : "로그인"}
              <ArrowRight size={17} aria-hidden="true" />
            </Button>
          </form>
          <p className={`note ${styles.notice}`} role="status" aria-live="polite">{message}</p>
          {confirmationPending && (
            <Button type="button" variant="outline" className={styles.action} disabled={busy} onClick={onResend}>
              {resending ? "재전송 요청 중…" : "인증 메일 다시 보내기"}
            </Button>
          )}
          <div className={`toggle ${styles.switch}`}>
            {signup ? "이미 계정이 있나요?" : "계정이 없나요?"}
            <Button
              type="button" variant="ghost" disabled={busy}
              onClick={() => {
                setShowPassword(false);
                onToggle();
                emailField.current?.focus();
              }}
            >
              {signup ? "로그인으로 돌아가기" : "회원가입"}
            </Button>
          </div>
        </div>
      </section>
    </main>
  );
}
