/**
 * Shrinks a picked photo so it can live inside the product row (and localStorage):
 * longest side at most `max` px, re-encoded as JPEG. A phone photo of several MB ends up ~30–60 KB.
 */
export async function readImage(file: File, max = 600): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("Please choose an image file.")
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((ok, fail) => {
      const i = new Image()
      i.onload = () => ok(i)
      i.onerror = () => fail(new Error("This image could not be read."))
      i.src = url
    })
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight))
    const canvas = document.createElement("canvas")
    canvas.width = Math.round(img.naturalWidth * scale)
    canvas.height = Math.round(img.naturalHeight * scale)
    const ctx = canvas.getContext("2d")!
    ctx.fillStyle = "#110e24" // transparent PNGs get the card colour instead of black
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL("image/jpeg", 0.8)
  } finally {
    URL.revokeObjectURL(url)
  }
}
