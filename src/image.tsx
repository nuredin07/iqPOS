import { useState } from "react"
import type { Product } from "./store"

/** Product photo, or a gradient tile with the product's initial when there is none (or it fails to load). */
export function ProductImage({ p, className = "" }: { p: Pick<Product, "name" | "image">; className?: string }) {
  const [broken, setBroken] = useState<string>()
  const src = p.image && p.image !== broken ? p.image : ""
  return src ? (
    <img src={src} alt={p.name} loading="lazy" draggable={false} onError={() => setBroken(src)}
      className={`object-cover ${className}`} />
  ) : (
    <div aria-hidden className={`grid place-items-center bg-gradient-to-br from-violet-500/30 via-indigo-500/20 to-fuchsia-500/20 font-semibold text-violet-100/70 ${className}`}>
      {(p.name.trim()[0] || "?").toUpperCase()}
    </div>
  )
}
