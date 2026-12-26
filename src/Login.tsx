
import { useState } from "react";
import ThemeToggle from "./ThemeToggle";
import { Delete, Server, KeyRound } from "lucide-react";
import { cafeName, login, loginError } from "./store";
import { clearConnection, getConnection, saveConnection } from "./connection";

const EXAMPLE_CODE = "my-cafe";

const key =
  "rounded-2xl border border-white/10 bg-white/5 py-4 text-xl font-medium text-white transition-all hover:border-violet-300/30 hover:bg-white/10 active:scale-90 active:bg-violet-500/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300/60 disabled:opacity-50";

const field =
  "w-full rounded-xl border border-white/10 bg-[#0a0818]/80 px-3 py-2.5 text-sm text-violet-50 [color-scheme:dark] placeholder:text-violet-200/30 transition focus:border-violet-400 focus:outline-none focus:ring-2 focus:ring-violet-400/25";

const tabCls = (on: boolean) =>
  `flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition ${
    on
      ? "bg-violet-500/40 text-white shadow-[0_0_14px_-4px_rgba(139,92,246,.9)]"
      : "text-violet-200/50 hover:text-violet-100"
  }`;

export default function Login() {
  const [tab, setTab] = useState<"pin" | "connect">("pin");
  const [pin, setPin] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const saved = getConnection();
  const [code, setCode] = useState(saved?.businessCode ?? "");
  const [cErr, setCErr] = useState("");

  const press = async (digit: string) => {
    if (busy || pin.length >= 4) return;

    const next = (pin + digit).slice(0, 4);
    setPin(next);
    setErr("");

    if (next.length !== 4) return;

    setBusy(true);

    try {
      const ok = await login(next);

      if (!ok) {
        setErr(loginError() || "Login temporarily unavailable. Please try again.");
        setTimeout(() => setPin(""), 350);
      }
    } catch {
      setErr("Login temporarily unavailable. Please try again.");
      setTimeout(() => setPin(""), 350);
    } finally {
      setBusy(false);
    }
  };

  const connect = () => {
    const bc = code.trim().toLowerCase();

    if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(bc)) {
      setCErr(
        `The business code uses letters, numbers and dashes, for example ${EXAMPLE_CODE}`
      );
      return;
    }

    saveConnection(bc);
    window.location.reload();
  };

  const reset = () => {
    clearConnection();
    window.location.reload();
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center p-4">
      <ThemeToggle className="absolute right-4 top-4" />
      <div className="pop w-full max-w-xs space-y-5 rounded-3xl border border-white/10 bg-[#110e24]/80 p-6 text-center shadow-[0_0_80px_-20px_rgba(139,92,246,.6)] backdrop-blur-xl">
        <div className="space-y-4">
          {/* A small planet with one moon in orbit */}
          <div className="relative mx-auto size-20">
            <span className="absolute inset-0 rounded-full border border-violet-300/25" />

            <span className="orbit absolute inset-0">
              <i className="absolute left-1/2 top-0 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-cyan-300 shadow-[0_0_12px_#67e8f9]" />
            </span>

            <img src="/iqpos-logo.png" alt="iqPOS" className="absolute inset-2 size-16 rounded-full shadow-[0_0_30px_-4px_rgba(139,92,246,.9)]" />
          </div>

          <div>
            <h1 className="text-xl font-bold tracking-tight text-white">
              iq<span className="bg-gradient-to-r from-sky-300 via-violet-300 to-fuchsia-300 bg-clip-text text-transparent">POS</span>
            </h1>
            <p className="text-xs font-medium text-violet-200/80">{cafeName()}</p>

            <p className="text-sm text-violet-200/60">
              {tab === "pin"
                ? "Enter your PIN"
                : "Connect this device to your café"}
            </p>
          </div>
        </div>

        <div className="flex gap-1 rounded-xl bg-black/30 p-1" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "pin"}
            className={tabCls(tab === "pin")}
            onClick={() => setTab("pin")}
          >
            <KeyRound className="size-4" />
            PIN login
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={tab === "connect"}
            className={tabCls(tab === "connect")}
            onClick={() => setTab("connect")}
          >
            <Server className="size-4" />
            Connect
          </button>
        </div>

        {tab === "pin" ? (
          <>
            <div className="space-y-1">
              <div className="flex justify-center gap-3">
                {[0, 1, 2, 3].map((i) => (
                  <span
                    key={i}
                    className={`size-3.5 rounded-full border-2 border-violet-300 transition-all ${
                      i < pin.length
                        ? "bg-violet-300 shadow-[0_0_12px_rgba(196,181,253,.9)]"
                        : ""
                    }`}
                  />
                ))}
              </div>

              {saved && (
                <p className="truncate text-xs text-violet-200/40">
                  {saved.businessCode}
                </p>
              )}
            </div>

            <p className="min-h-8 text-sm text-rose-300" role="status">
              {err}
            </p>

            <div className="grid grid-cols-3 gap-3">
              {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map(
                (digit) => (
                  <button
                    key={digit}
                    type="button"
                    disabled={busy}
                    onClick={() => void press(digit)}
                    className={key}
                  >
                    {digit}
                  </button>
                )
              )}

              <span />

              <button
                type="button"
                disabled={busy}
                onClick={() => void press("0")}
                className={key}
              >
                0
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setPin((current) => current.slice(0, -1));
                  setErr("");
                }}
                aria-label="Delete"
                className="flex items-center justify-center rounded-2xl py-4 text-violet-200/60 transition-all hover:bg-white/10 active:scale-90 disabled:opacity-50"
              >
                <Delete className="size-5" />
              </button>
            </div>

            {busy && (
              <p className="text-xs text-violet-200/50">Signing in…</p>
            )}
          </>
        ) : (
          <div className="space-y-4 text-left">
            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-white">
                Business code
              </span>

              <input
                className={field}
                autoCapitalize="none"
                autoCorrect="off"
                placeholder={EXAMPLE_CODE}
                value={code}
                onChange={(e) => {
                  setCode(e.target.value);
                  setCErr("");
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") connect();
                }}
              />

              <span className="block text-xs text-violet-200/50">
                Enter the unique code provided by your café administrator.
                Example: {EXAMPLE_CODE}
              </span>
            </label>

            <p className="min-h-5 text-sm text-rose-300" role="status">
              {cErr}
            </p>

            <button
              type="button"
              disabled={!code.trim()}
              onClick={connect}
              className="w-full rounded-xl bg-gradient-to-br from-violet-500 to-indigo-600 px-4 py-3 text-sm font-medium text-white shadow-[0_0_22px_-6px_rgba(139,92,246,.8)] transition hover:from-violet-400 hover:to-indigo-500 active:scale-[.98] disabled:opacity-40"
            >
              Save and connect
            </button>

            {saved && (
              <button
                type="button"
                onClick={reset}
                className="w-full text-center text-xs text-violet-200/50 underline-offset-2 hover:underline"
              >
                Reset café connection
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
