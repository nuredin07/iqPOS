import { useEffect, useRef, useState, type FormEvent } from "react"
import {
  Camera, Check, ImagePlus, Info, LayoutGrid, Link2, Loader2, PackageX, Pencil, Plus, Search, Tag, Trash2, UtensilsCrossed, X,
} from "lucide-react"
import { ProductImage } from "./image"
import { readImage } from "./readImage"
import { deleteProduct, money, newProduct, saveProduct, useStore, type Product } from "./store"
import { btn, btn2, card, input } from "./ui"

const label = "mb-1.5 block text-xs font-semibold uppercase tracking-wider text-violet-100/90"
const DOT = ["bg-violet-400", "bg-sky-400", "bg-fuchsia-400", "bg-amber-400", "bg-rose-400", "bg-indigo-400", "bg-cyan-400", "bg-pink-400"]
type Avail = "all" | "available" | "soldout"

/* ---------- Small pieces ---------- */

function Switch({ on, onChange, size = "md" }: { on: boolean; onChange: (v: boolean) => void; size?: "sm" | "md" }) {
  const sm = size === "sm"
  return (
    <button type="button" role="switch" aria-checked={on} title={on ? "Available — tap to mark sold out" : "Sold out — tap to make available"}
      onClick={e => { e.stopPropagation(); onChange(!on) }}
      className={`relative shrink-0 rounded-full transition ${sm ? "h-5 w-9" : "h-6 w-11"} ${on ? "bg-sky-500" : "bg-rose-500/70"}`}>
      <span className={`absolute top-0.5 rounded-full bg-white shadow transition-all ${sm ? "size-4" : "size-5"} ${on ? (sm ? "left-[18px]" : "left-[22px]") : "left-0.5"}`} />
    </button>
  )
}

/** Photo picker: tap or drop a file (resized in the browser), paste a link, or remove. */
function PhotoField({ name, value, onChange }: { name: string; value?: string; onChange: (image: string) => void }) {
  const file = useRef<HTMLInputElement>(null)
  const [err, setErr] = useState(""), [drag, setDrag] = useState(false), [link, setLink] = useState<string | null>(null), [busy, setBusy] = useState(false)
  const take = async (f?: File) => {
    if (!f) return
    setErr(""); setBusy(true)
    try { onChange(await readImage(f)) } catch (e) { setErr(e instanceof Error ? e.message : "Could not use this image.") } finally { setBusy(false) }
  }
  const applyLink = () => {
    const v = (link ?? "").trim()
    if (!/^https?:\/\//i.test(v)) return setErr("The link must start with http:// or https://")
    setErr(""); onChange(v); setLink(null)
  }
  return (
    <div className="space-y-2">
      <input ref={file} type="file" accept="image/*" hidden onChange={e => { void take(e.target.files?.[0]); e.target.value = "" }} />
      <button type="button" onClick={() => file.current?.click()}
        onDragOver={e => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)}
        onDrop={e => { e.preventDefault(); setDrag(false); void take(e.dataTransfer.files[0]) }}
        className={`group relative block aspect-[4/3] w-full overflow-hidden rounded-2xl border-2 transition ${drag ? "border-violet-400 ring-4 ring-violet-400/30" : value ? "border-white/10" : "border-dashed border-white/20 hover:border-violet-400/60"}`}>
        {value ? (
          <>
            <ProductImage p={{ name, image: value }} className="size-full" />
            <span className="absolute inset-0 grid place-items-center bg-black/55 text-sm font-semibold text-white opacity-0 transition group-hover:opacity-100">
              <span className="flex items-center gap-1.5"><Camera className="size-4" />Change photo</span>
            </span>
          </>
        ) : (
          <span className="flex size-full flex-col items-center justify-center gap-2 bg-white/[.03] text-violet-100">
            {busy ? <Loader2 className="size-7 animate-spin" /> : <ImagePlus className="size-8" />}
            <span className="text-sm font-semibold">Add a photo</span>
            <span className="text-xs text-violet-200/80">Tap to choose, or drop an image here</span>
          </span>
        )}
      </button>
      {link === null ? (
        <div className="flex gap-2">
          <button type="button" className={`${btn2} flex-1 px-3 py-1.5 text-xs`} onClick={() => setLink(value?.startsWith("http") ? value : "")}><Link2 className="size-3.5" />Use a link</button>
          {value && <button type="button" className={`${btn2} px-3 py-1.5 text-xs hover:border-rose-400/40 hover:text-rose-300`} onClick={() => onChange("")}><Trash2 className="size-3.5" />Remove</button>}
        </div>
      ) : (
        <div className="flex gap-2">
          <input autoFocus className={`${input} min-w-0 flex-1 py-1.5 text-xs`} placeholder="https://…/photo.jpg" value={link}
            onChange={e => setLink(e.target.value)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); applyLink() } if (e.key === "Escape") setLink(null) }} />
          <button type="button" className={`${btn} px-3 py-1.5 text-xs`} onClick={applyLink}>Use</button>
          <button type="button" aria-label="Cancel" className={`${btn2} px-2 py-1.5`} onClick={() => { setLink(null); setErr("") }}><X className="size-3.5" /></button>
        </div>
      )}
      {err && <p className="text-xs font-medium text-rose-300">{err}</p>}
    </div>
  )
}

/* ---------- Edit / create panel ---------- */

function Editor({ start, cats, onClose }: { start: Product; cats: string[]; onClose: () => void }) {
  const s = useStore()
  const isNew = !s.products.some(p => p.id === start.id)
  const [p, setP] = useState<Product>(start)
  const [price, setPrice] = useState(start.price ? String(start.price) : "")
  const nameOk = !!p.name.trim(), priceN = Number(price), priceOk = price !== "" && Number.isFinite(priceN) && priceN > 0
  const dup = s.products.some(x => x.id !== p.id && x.name.trim().toLowerCase() === p.name.trim().toLowerCase())

  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }
    window.addEventListener("keydown", esc)
    return () => window.removeEventListener("keydown", esc)
  }, [onClose])

  const save = (e?: FormEvent) => {
    e?.preventDefault()
    if (!nameOk || !priceOk) return
    // Options are no longer edited here; a product keeps whatever it already had.
    saveProduct({ ...p, name: p.name.trim(), price: Math.round(priceN * 100) / 100, category: p.category.trim() || "Other" })
    onClose()
  }

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/60 backdrop-blur-sm" onClick={onClose}>
      <form onSubmit={save} onClick={e => e.stopPropagation()}
        className="pop flex h-full w-full max-w-md flex-col border-l border-white/10 bg-[#110e24] text-violet-50 shadow-[0_0_80px_-20px_rgba(139,92,246,.6)]">
        <div className="flex items-center gap-3 border-b border-white/10 px-5 py-4">
          <span className="grid size-10 place-items-center rounded-xl bg-violet-500/25 text-violet-100">{isNew ? <Plus className="size-5" /> : <Pencil className="size-5" />}</span>
          <h2 className="flex-1 text-lg font-semibold text-white">{isNew ? "New product" : "Edit product"}</h2>
          <button type="button" className="grid size-9 place-items-center rounded-full bg-white/5 text-violet-100 hover:bg-white/10" onClick={onClose} aria-label="Close"><X className="size-4" /></button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          <PhotoField name={p.name} value={p.image} onChange={image => setP({ ...p, image })} />

          <label className="block">
            <span className={label}>Name</span>
            <input autoFocus={isNew} className={`${input} h-12 w-full text-base`} placeholder="e.g. Cappuccino" maxLength={80} value={p.name} onChange={e => setP({ ...p, name: e.target.value })} />
            {dup && <span className="mt-1 block text-xs font-medium text-amber-300">Another product already has this name.</span>}
          </label>

          <label className="block">
            <span className={label}>Price</span>
            <div className="relative">
              <input className={`${input} h-12 w-full pr-14 text-lg font-semibold tabular-nums`} type="number" inputMode="decimal" min={0} step="any" placeholder="0"
                value={price} onChange={e => setPrice(e.target.value)} />
              <span className="pointer-events-none absolute inset-y-0 right-4 flex items-center text-sm font-semibold text-violet-100">ден</span>
            </div>
          </label>

          <div>
            <span className={label}>Category</span>
            <div className="relative">
              <Tag className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-violet-200/80" />
              <input className={`${input} h-12 w-full pl-10 text-base`} list="menu-cats" placeholder="e.g. Coffee" maxLength={60} value={p.category} onChange={e => setP({ ...p, category: e.target.value })} />
            </div>
            {cats.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {cats.map((c, i) => (
                  <button type="button" key={c} onClick={() => setP({ ...p, category: c })}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold capitalize transition ${p.category === c ? "border-violet-400 bg-violet-500/40 text-white" : "border-white/15 bg-white/5 text-violet-100 hover:bg-white/10"}`}>
                    <span className={`size-2 rounded-full ${DOT[i % DOT.length]}`} />{c}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[.04] p-4">
            <div>
              <p className="font-semibold text-white">{p.soldOut ? "Sold out" : "Available"}</p>
              <p className="text-xs text-violet-200/80">{p.soldOut ? "Hidden from ordering on the POS and the QR menu." : "Can be ordered on the POS and the QR menu."}</p>
            </div>
            <Switch on={!p.soldOut} onChange={v => setP({ ...p, soldOut: !v })} />
          </div>

          {!isNew && (
            <button type="button" className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-rose-400/30 bg-rose-500/10 text-sm font-semibold text-rose-200 transition hover:bg-rose-500/20"
              onClick={() => { if (confirm(`Delete ${start.name}? This can't be undone.`)) { deleteProduct(start.id); onClose() } }}>
              <Trash2 className="size-4" />Delete product
            </button>
          )}
        </div>

        <div className="flex gap-2 border-t border-white/10 p-4">
          <button type="button" className={`${btn2} h-12 flex-1`} onClick={onClose}>Cancel</button>
          <button className={`${btn} h-12 flex-[2] text-base`} disabled={!nameOk || !priceOk}><Check className="size-5" />{isNew ? "Add product" : "Save changes"}</button>
        </div>
      </form>
    </div>
  )
}

/* ---------- Page ---------- */

export default function Menu() {
  const s = useStore()
  const [cat, setCat] = useState("All"), [q, setQ] = useState(""), [avail, setAvail] = useState<Avail>("all")
  const [editing, setEditing] = useState<Product | null>(null)
  const [renaming, setRenaming] = useState<{ from: string; to: string } | null>(null)

  const cats = [...new Set(s.products.map(p => p.category))]
  const colorOf = (c: string) => DOT[Math.max(0, cats.indexOf(c)) % DOT.length]
  const query = q.trim().toLowerCase()
  const shown = s.products.filter(p =>
    (cat === "All" || p.category === cat) &&
    (avail === "all" || (avail === "soldout" ? p.soldOut : !p.soldOut)) &&
    (!query || p.name.toLowerCase().includes(query) || p.category.toLowerCase().includes(query)))
  const soldOut = s.products.filter(p => p.soldOut).length
  const current = cats.includes(cat) ? cat : "All"

  const startNew = () => setEditing({ ...newProduct(), category: current === "All" ? cats[0] ?? "" : current })
  const commitRename = () => {
    if (!renaming) return
    const to = renaming.to.trim()
    if (to && to !== renaming.from) {
      s.products.filter(p => p.category === renaming.from).forEach(p => saveProduct({ ...p, category: to }))
      if (cat === renaming.from) setCat(to)
    }
    setRenaming(null)
  }

  return (
    <div className={`${card} flex min-h-[560px] flex-1 flex-col overflow-hidden text-violet-50 md:min-h-0`}>
      <datalist id="menu-cats">{cats.map(c => <option key={c} value={c} />)}</datalist>

      {/* Header */}
      <header className="flex flex-wrap items-center gap-3 border-b border-white/10 px-5 py-4">
        <div className="mr-auto">
          <h1 className="text-2xl font-bold tracking-tight text-white">Menu</h1>
          <p className="text-sm text-violet-100/90">
            {s.products.length} products · {cats.length} categories{soldOut > 0 && <> · <span className="font-semibold text-rose-300">{soldOut} sold out</span></>}
          </p>
        </div>
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-violet-200/80" />
          <input className={`${input} h-11 w-full pl-10 text-[15px]`} placeholder="Search products" value={q} onChange={e => setQ(e.target.value)} />
          {q && <button className="absolute right-3 top-1/2 -translate-y-1/2 text-violet-100" onClick={() => setQ("")} aria-label="Clear search"><X className="size-4" /></button>}
        </div>
        <div className="flex rounded-xl border border-white/10 bg-black/20 p-1">
          {([["all", "All"], ["available", "Available"], ["soldout", "Sold out"]] as [Avail, string][]).map(([k, l]) => (
            <button key={k} onClick={() => setAvail(k)} className={`h-9 rounded-lg px-3 text-sm font-semibold transition ${avail === k ? "bg-violet-500/40 text-white" : "text-violet-100/90 hover:text-white"}`}>{l}</button>
          ))}
        </div>
        <button className={`${btn} h-11 px-5 text-[15px]`} onClick={startNew}><Plus className="size-5" />New product</button>
      </header>

      <div className="flex min-h-0 flex-1">
        {/* Categories */}
        <nav className="hidden w-56 shrink-0 flex-col gap-1 overflow-y-auto border-r border-white/10 p-3 md:flex">
          <p className="px-2 pb-1 text-xs font-semibold uppercase tracking-wider text-violet-100/90">Categories</p>
          {["All", ...cats].map(c => {
            const on = c === current, n = c === "All" ? s.products.length : s.products.filter(p => p.category === c).length
            if (renaming?.from === c) return (
              <input key={c} autoFocus className={`${input} w-full`} value={renaming.to} maxLength={60}
                onChange={e => setRenaming({ ...renaming, to: e.target.value })} onBlur={commitRename}
                onKeyDown={e => { if (e.key === "Enter") commitRename(); if (e.key === "Escape") setRenaming(null) }} />
            )
            return (
              <div key={c} className={`group flex items-center rounded-xl transition ${on ? "bg-violet-500/30 ring-1 ring-violet-400/50" : "hover:bg-white/5"}`}>
                <button onClick={() => setCat(c)} className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 px-3 text-left">
                  {c === "All" ? <LayoutGrid className="size-4 shrink-0 text-violet-100" /> : <span className={`size-2.5 shrink-0 rounded-full ${colorOf(c)}`} />}
                  <span className={`min-w-0 flex-1 truncate text-[15px] font-semibold capitalize ${on ? "text-white" : "text-violet-50"}`}>{c}</span>
                  <span className="rounded-full bg-white/10 px-2 py-0.5 text-xs font-semibold tabular-nums text-violet-50">{n}</span>
                </button>
                {c !== "All" && (
                  <button title={`Rename ${c}`} onClick={() => setRenaming({ from: c, to: c })}
                    className="mr-1 grid size-8 place-items-center rounded-lg text-violet-100 opacity-0 transition hover:bg-white/10 group-hover:opacity-100 focus-visible:opacity-100"><Pencil className="size-3.5" /></button>
                )}
              </div>
            )
          })}
        </nav>

        <div className="min-w-0 flex-1 overflow-y-auto p-4">
          {/* Category chips on small screens */}
          <div className="mb-3 flex gap-2 overflow-x-auto pb-1 md:hidden">
            {["All", ...cats].map(c => (
              <button key={c} onClick={() => setCat(c)}
                className={`shrink-0 rounded-full border px-4 py-1.5 text-sm font-semibold capitalize ${c === current ? "border-violet-400 bg-violet-500/40 text-white" : "border-white/15 bg-white/5 text-violet-50"}`}>{c}</button>
            ))}
          </div>

          {shown.length ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
              {current === "All" && !query && avail === "all" && (
                <button onClick={startNew}
                  className="flex min-h-56 flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-white/15 text-violet-100 transition hover:border-violet-400/60 hover:bg-violet-500/5 hover:text-white">
                  <span className="grid size-12 place-items-center rounded-full bg-violet-500/25"><Plus className="size-6" /></span>
                  <span className="text-sm font-semibold">New product</span>
                </button>
              )}
              {shown.map(p => (
                <div key={p.id} role="button" tabIndex={0} onClick={() => setEditing(p)} onKeyDown={e => e.key === "Enter" && setEditing(p)}
                  className={`group flex cursor-pointer flex-col overflow-hidden rounded-2xl border bg-[#0d0a1e] text-left transition hover:-translate-y-0.5 hover:border-violet-400/50 hover:shadow-[0_10px_30px_-12px_rgba(139,92,246,.7)] ${p.soldOut ? "border-rose-400/30" : "border-white/10"}`}>
                  <div className="relative aspect-[4/3]">
                    <ProductImage p={p} className={`size-full text-4xl ${p.soldOut ? "opacity-50 grayscale" : ""}`} />
                    {p.soldOut && <span className="absolute left-2 top-2 rounded-full bg-rose-600 px-2.5 py-1 text-xs font-bold uppercase tracking-wide text-white shadow">Sold out</span>}
                    <span className="absolute right-2 top-2 grid size-8 place-items-center rounded-full bg-black/60 text-white opacity-0 transition group-hover:opacity-100"><Pencil className="size-3.5" /></span>
                  </div>
                  <div className="flex flex-1 flex-col gap-1 p-3">
                    <p className="line-clamp-2 text-[15px] font-bold leading-snug text-white">{p.name}</p>
                    <p className="flex items-center gap-1.5 text-xs font-medium capitalize text-violet-100/90"><span className={`size-2 rounded-full ${colorOf(p.category)}`} />{p.category}</p>
                    <div className="mt-auto flex items-center justify-between pt-2">
                      <span className="text-lg font-bold tabular-nums text-sky-300">{money(p.price)}</span>
                      <Switch size="sm" on={!p.soldOut} onChange={v => saveProduct({ ...p, soldOut: !v })} />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="grid h-full min-h-72 place-items-center text-center">
              <div>
                {s.products.length ? <PackageX className="mx-auto mb-3 size-10 text-violet-300" /> : <UtensilsCrossed className="mx-auto mb-3 size-10 text-violet-300" />}
                <p className="text-lg font-semibold text-white">{s.products.length ? "No products match" : "Your menu is empty"}</p>
                <p className="mt-1 text-sm text-violet-100/90">{s.products.length ? "Try another search, category or filter." : "Add your first product to start selling."}</p>
                {!s.products.length && <button className={`${btn} mt-4`} onClick={startNew}><Plus className="size-4" />New product</button>}
              </div>
            </div>
          )}
        </div>
      </div>

      <footer className="flex items-center gap-2 border-t border-white/10 px-5 py-2.5 text-xs text-violet-100/90">
        <Info className="size-3.5 shrink-0" />Changing a price never changes past orders: every order keeps the price it was sold at.
      </footer>

      {editing && <Editor key={editing.id} start={editing} cats={cats} onClose={() => setEditing(null)} />}
    </div>
  )
}
