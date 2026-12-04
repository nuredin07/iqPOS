// Client for /api/floor (server/floor.ts). Tables themselves come from the main store.
import { api } from "../utils/api"
import type { Draft, Item, ObjectRow, Section } from "./model"

export type FloorData = { sections: Section[]; objects: ObjectRow[] }
export type VersionInfo = { id: string; name: string; created_at: string; created_by_name: string | null }

export const loadFloor = () => api<FloorData>("/floor")

export const createSection = (name: string) => api<Section>("/floor/sections", { method: "POST", body: { name } })
export const renameSection = (id: string, name: string) =>
  api(`/floor/sections/${encodeURIComponent(id)}`, { method: "PATCH", body: { name } })
export const deleteSection = (id: string) => api(`/floor/sections/${encodeURIComponent(id)}`, { method: "DELETE" })

/** Saves one section's tables and objects in a single transaction. */
export function saveLayout(sectionId: string, draft: Draft) {
  const tables = draft.items.filter(i => i.kind === "table").map(t => ({
    id: t.id, name: (t.name ?? "").trim() || "Table", seats: t.seats ?? 1, section_id: t.sectionId ?? sectionId,
    shape: t.shape ?? "square", x: t.x, y: t.y, w: t.w, h: t.h, rotation: t.rotation,
    chairs: t.chairs ?? null, locked: t.locked, disabled: !!t.disabled, z: t.z,
  }))
  const objects = draft.items.filter(i => i.kind !== "table").map(o => ({
    id: o.id, kind: o.kind, label: o.label ?? null, x: o.x, y: o.y, w: o.w, h: o.h, rotation: o.rotation,
    color: o.color ?? null, locked: o.locked, z: o.z,
  }))
  return api(`/floor/sections/${encodeURIComponent(sectionId)}/layout`, {
    method: "PUT", body: { tables, objects, section: draft.section },
  })
}

export const listVersions = (sectionId: string) => api<VersionInfo[]>(`/floor/sections/${encodeURIComponent(sectionId)}/versions`)
export const saveVersion = (sectionId: string, name: string, draft: Draft) =>
  api<{ id: string }>(`/floor/sections/${encodeURIComponent(sectionId)}/versions`, { method: "POST", body: { name, snapshot: draft } })
export const loadVersion = (id: string) =>
  api<{ id: string; name: string; snapshot: { items: Item[]; section: Draft["section"] } | null }>(`/floor/versions/${encodeURIComponent(id)}`)
export const deleteVersion = (id: string) => api(`/floor/versions/${encodeURIComponent(id)}`, { method: "DELETE" })
