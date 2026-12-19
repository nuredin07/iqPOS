// Live table status hooks shared by the floor view, the list and the designer preview.
import { useEffect, useState } from "react"
import { money, openOrderOf, servedByOther, tableStatus, total, useMe, useStore, type Table, type TableStatus } from "../store"
import type { Item } from "./model"
import type { TableInfo } from "./Shapes"

/** Ticks every 30 s so "12 min" labels stay current without calling Date.now() during render. */
export function useNow(ms = 30_000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), ms)
    return () => window.clearInterval(t)
  }, [ms])
  return now
}

export const minutesSince = (from: number, now: number) => Math.max(0, Math.floor((now - from) / 60000))

/** Status + short caption for every table on the plan. */
export function useTableInfo(focus: TableStatus | null) {
  const s = useStore(), me = useMe(), now = useNow()
  return (it: Item): TableInfo => {
    const t: Table | undefined = s.tables.find(x => x.id === it.id)
    const live: Table = t ? { ...t, disabled: it.disabled ?? t.disabled } : { id: it.id, name: it.name ?? "", seats: it.seats ?? 0, disabled: it.disabled }
    const status = tableStatus(s, live), o = openOrderOf(s, it.id)
    const line = o ? `${minutesSince(o.createdAt, now)}m · ${money(total(o))}`
      : status === "Reserved" ? "Reserved" : status === "Disabled" ? "Off" : `${it.seats} seats`
    const locked = servedByOther(s, o, me) ?? undefined
    return { status, line: locked ? `🔒 ${locked}` : line, dim: !!focus && focus !== status, locked }
  }
}
