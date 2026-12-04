import { useState } from "react"
import { QRCodeSVG } from "qrcode.react"
import { AlertTriangle, Check, Copy, ExternalLink, Globe, Printer, QrCode } from "lucide-react"
import { cafeName, useStore } from "./store"
import { btn, btn2, card, input } from "./ui"

const BASE_KEY = "qr-base-url"
/** Where the printed codes point: saved per device, else VITE_PUBLIC_URL, else this address. */
const savedBase = () => localStorage.getItem(BASE_KEY) || (import.meta.env.VITE_PUBLIC_URL as string) || location.origin
const isLocal = (u: string) => /\/\/(localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(u)

export default function Qr() {
  const s = useStore()
  const [base, setBase] = useState(savedBase)
  const [draft, setDraft] = useState(base)
  const [copied, setCopied] = useState("")
  const clean = (u: string) => u.trim().replace(/\/+$/, "")
  const valid = /^https?:\/\/[^\s/]+/i.test(clean(draft))
  const save = () => { if (!valid) return; const v = clean(draft); localStorage.setItem(BASE_KEY, v); setBase(v); setDraft(v) }
  const link = (id: string) => `${base}/t/${id}`
  const copy = async (id: string) => { await navigator.clipboard.writeText(link(id)); setCopied(id); setTimeout(() => setCopied(""), 1200) }

  return (
    <div className={`${card} flex min-h-[560px] flex-1 flex-col overflow-hidden text-violet-50 md:min-h-0`}>
      <header className="flex flex-wrap items-center gap-3 border-b border-white/10 px-5 py-4">
        <span className="grid size-10 place-items-center rounded-xl bg-violet-500/25 text-violet-100"><QrCode className="size-5" /></span>
        <div className="mr-auto">
          <h1 className="text-2xl font-bold tracking-tight text-white">QR codes</h1>
          <p className="text-sm text-violet-100/90">Guests scan the code on their table to see the menu and order from their phone.</p>
        </div>
        <button className={btn} onClick={() => window.print()} disabled={!s.tables.length}><Printer className="size-4" />Print all</button>
      </header>

      <div className="border-b border-white/10 p-4">
        <label className="block">
          <span className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-violet-100"><Globe className="size-3.5" />Address the codes open</span>
          <div className="flex flex-wrap gap-2">
            <input className={`${input} min-w-64 flex-1 font-mono`} value={draft} onChange={e => setDraft(e.target.value)} onKeyDown={e => e.key === "Enter" && save()} placeholder="https://order.my-cafe.mk" />
            <button className={btn2} disabled={!valid || clean(draft) === base} onClick={save}><Check className="size-4" />Use this address</button>
          </div>
        </label>
        {isLocal(base) ? (
          <p className="mt-2 flex items-start gap-2 rounded-xl bg-amber-400/10 p-3 text-sm text-amber-100">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span>“{base}” only works on this computer: guests' phones can't open it. Before printing, enter the address your café's POS can be reached on, e.g. this computer's network address (like <span className="font-mono">http://192.168.1.20:5173</span>) or your website.</span>
          </p>
        ) : <p className="mt-2 text-sm text-violet-100/90">Codes point to <span className="font-mono text-white">{base}/t/…</span>. Scan one with your phone to test it before printing.</p>}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {s.tables.length ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6">
            {s.tables.map(t => (
              <div key={t.id} className="flex flex-col items-center gap-3 rounded-2xl border border-white/10 bg-[#0d0a1e] p-4">
                <div className="rounded-xl bg-white p-3"><QRCodeSVG value={link(t.id)} size={132} /></div>
                <b className="text-lg text-white">{t.name}</b>
                <div className="flex w-full gap-1.5">
                  <button className={`${btn2} flex-1 px-2 py-1.5 text-xs`} onClick={() => void copy(t.id)}>{copied === t.id ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}{copied === t.id ? "Copied" : "Copy link"}</button>
                  <a className={`${btn2} px-2.5 py-1.5 text-xs`} href={`/t/${t.id}`} target="_blank" rel="noreferrer" title="Open the guest page"><ExternalLink className="size-3.5" /></a>
                </div>
              </div>
            ))}
          </div>
        ) : <p className="py-16 text-center text-violet-100/90">No tables yet. The owner adds them in Tables → Design.</p>}
      </div>

      {/* Printed sheet: one card per table */}
      <div className="print-area hidden print:block">
        <div className="grid grid-cols-3 gap-4 p-4 text-black">
          {s.tables.map(t => (
            <div key={t.id} className="flex break-inside-avoid flex-col items-center gap-2 rounded-xl border border-black/30 p-4">
              <p className="text-sm font-semibold">{cafeName()}</p>
              <QRCodeSVG value={link(t.id)} size={170} />
              <p className="text-xl font-bold">{t.name}</p>
              <p className="text-xs">Scan to see the menu and order</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
