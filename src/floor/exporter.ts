// Export the on-screen floor plan as PNG, or as PDF through the browser's print dialog.
import type { SectionLook } from "./model"

/** Copy of the plan without editor chrome, framed on the whole room. Elements marked data-ui are left out. */
function planSvg(svg: SVGSVGElement, section: SectionLook) {
  const copy = svg.cloneNode(true) as SVGSVGElement
  copy.querySelectorAll("[data-ui]").forEach(n => n.remove())
  copy.querySelector("[data-world]")?.removeAttribute("transform")
  const pad = 40, W = section.width + pad * 2, H = section.height + pad * 2
  copy.setAttribute("viewBox", `${-pad} ${-pad} ${W} ${H}`)
  copy.setAttribute("width", String(W))
  copy.setAttribute("height", String(H))
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg")
  copy.removeAttribute("class")
  copy.removeAttribute("style")
  return { text: new XMLSerializer().serializeToString(copy), W, H }
}

async function toPng(svg: SVGSVGElement, section: SectionLook, scale = 2) {
  const { text, W, H } = planSvg(svg, section)
  const url = URL.createObjectURL(new Blob([text], { type: "image/svg+xml;charset=utf-8" }))
  try {
    const img = await new Promise<HTMLImageElement>((ok, fail) => {
      const i = new Image()
      i.onload = () => ok(i)
      i.onerror = () => fail(new Error("Could not render the floor plan"))
      i.src = url
    })
    const canvas = document.createElement("canvas")
    canvas.width = W * scale
    canvas.height = H * scale
    const ctx = canvas.getContext("2d")!
    ctx.fillStyle = "#ffffff"
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL("image/png")
  } finally {
    URL.revokeObjectURL(url)
  }
}

const fileName = (name: string) => `floor-plan-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "section"}`

export async function exportPng(svg: SVGSVGElement, section: SectionLook, name: string) {
  const a = document.createElement("a")
  a.href = await toPng(svg, section)
  a.download = `${fileName(name)}.png`
  a.click()
}

/** Opens a print-ready page; choose "Save as PDF" in the print dialog. */
export async function exportPdf(svg: SVGSVGElement, section: SectionLook, name: string) {
  const win = window.open("", "_blank") // opened synchronously so popup blockers allow it
  if (!win) throw new Error("Allow pop-ups for this site to export a PDF")
  win.document.write("<p style='font:14px system-ui;padding:24px'>Preparing floor plan…</p>")
  const png = await toPng(svg, section)
  const landscape = section.width >= section.height
  win.document.open()
  win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${fileName(name)}</title>
<style>@page{size:A4 ${landscape ? "landscape" : "portrait"};margin:12mm}html,body{margin:0}
h1{font:600 16px system-ui;margin:0 0 8px}img{width:100%;height:auto;display:block}</style></head>
<body><h1>${name.replace(/[<>&]/g, "")}</h1><img src="${png}" onload="setTimeout(()=>print(),100)"></body></html>`)
  win.document.close()
}
