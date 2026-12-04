// Space theme tokens, matched to the login page. No greens.
const base =
  "inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-sm font-medium transition duration-150 active:scale-[.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300/60 disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100"

export const btn = `${base} bg-gradient-to-br from-violet-500 to-indigo-600 text-white shadow-[0_0_22px_-6px_rgba(139,92,246,.8)] hover:from-violet-400 hover:to-indigo-500`
export const btn2 = `${base} border border-white/10 bg-white/5 text-violet-100 hover:border-violet-300/30 hover:bg-white/10`
export const danger = `${base} border border-rose-400/30 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20`
export const card = "rounded-3xl border border-white/10 bg-[#110e24]/80 shadow-[0_0_60px_-24px_rgba(139,92,246,.55)] backdrop-blur-xl"
export const input =
  "rounded-xl border border-white/10 bg-[#0a0818]/80 px-3 py-2 text-sm text-violet-50 [color-scheme:dark] placeholder:text-violet-200/55 transition focus:border-violet-400 focus:outline-none focus:ring-2 focus:ring-violet-400/25"

const chipBase =
  "shrink-0 rounded-full px-3.5 py-1.5 text-sm font-medium capitalize transition duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300/60"
export const chip = `${chipBase} border border-white/10 bg-white/5 text-violet-100/90 hover:bg-white/10 hover:text-white`
export const chipOn = `${chipBase} border border-violet-400/60 bg-violet-500/30 text-white shadow-[0_0_16px_-4px_rgba(139,92,246,.7)]`