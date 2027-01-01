// Browser-side file handling for receipts: compression, orientation, base64,
// and sharing to WhatsApp through the Web Share API.

const MAX_PDF_BYTES = 10 * 1024 * 1024

export interface PendingFile {
  blob: Blob
  mimeType: string
  previewUrl: string
  name: string
}

/** Images are downscaled and re-encoded as JPEG, sharp enough for small print.
 *  PDFs are kept as they are. */
export async function prepareFile(file: File): Promise<PendingFile> {
  if (file.type === 'application/pdf') {
    if (file.size > MAX_PDF_BYTES) throw new Error('קובץ ה-PDF גדול מדי (עד 10MB)')
    return { blob: file, mimeType: file.type, previewUrl: URL.createObjectURL(file), name: file.name }
  }
  if (!file.type.startsWith('image/')) throw new Error('אפשר לצרף רק תמונה או קובץ PDF')
  const { blob, landscape } = await compressImage(file, 2000, 0.8)
  const prepared = {
    blob,
    mimeType: 'image/jpeg',
    previewUrl: URL.createObjectURL(blob),
    name: file.name.replace(/\.[^.]+$/, '') + '.jpg',
  }
  if (landscape) {
    const { detectLandscapeRotation } = await import('./documentOrientation')
    const degrees = await detectLandscapeRotation(blob)
    if (degrees) {
      try {
        return await rotateFile(prepared, degrees)
      } finally {
        URL.revokeObjectURL(prepared.previewUrl)
      }
    }
  }
  return prepared
}

/** Decode in the camera's display orientation before the canvas drops EXIF.
 *  Fall back to the browser's image decoder where createImageBitmap can't decode
 *  a camera image. Do not apply EXIF twice. */
async function decodeImage(file: Blob) {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
    return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() }
  } catch {
    const url = URL.createObjectURL(file)
    try {
      const img = new Image()
      img.src = url
      await img.decode()
      return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) }
    } catch {
      URL.revokeObjectURL(url)
      throw new Error('לא הצלחתי לקרוא את התמונה. נסו לשמור אותה כ-JPEG ולהעלות שוב')
    }
  }
}

function jpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error('דחיסת התמונה נכשלה'))), 'image/jpeg', quality),
  )
}

async function compressImage(file: File, maxDim: number, quality: number) {
  const bitmap = await decodeImage(file)
  try {
    let { width, height } = bitmap
    if (width > maxDim || height > maxDim) {
      const scale = Math.min(maxDim / width, maxDim / height)
      width = Math.round(width * scale)
      height = Math.round(height * scale)
    }
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('לא הצלחתי לעבד את התמונה')
    ctx.drawImage(bitmap.source, 0, 0, width, height)
    return { blob: await jpegBlob(canvas, quality), landscape: width > height }
  } finally {
    bitmap.close()
  }
}

/** Rotate the pixels sent to Gemini and saved in storage, not only the preview. */
async function rotateFile(file: PendingFile, degrees: 90 | 270): Promise<PendingFile> {
  const bitmap = await decodeImage(file.blob)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.height
    canvas.height = bitmap.width
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('לא הצלחתי לסובב את התמונה')
    ctx.translate(canvas.width / 2, canvas.height / 2)
    ctx.rotate(degrees * Math.PI / 180)
    ctx.drawImage(bitmap.source, -bitmap.width / 2, -bitmap.height / 2)
    const blob = await jpegBlob(canvas, 0.95)
    return { ...file, blob, mimeType: 'image/jpeg', previewUrl: URL.createObjectURL(blob) }
  } finally {
    bitmap.close()
  }
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(new Error('קריאת הקובץ נכשלה'))
    reader.readAsDataURL(blob)
  })
}

export async function blobToBase64(blob: Blob): Promise<string> {
  return (await blobToDataUrl(blob)).split(',')[1] ?? ''
}

export function isPdfType(mimeType: string): boolean {
  return mimeType === 'application/pdf'
}

/** Download stored receipts (public URLs or data URLs) as files named for sharing. */
export async function downloadReceipts(urls: string[], baseName: string): Promise<File[]> {
  const files: File[] = []
  for (const [i, url] of urls.entries()) {
    const res = await fetch(url)
    if (!res.ok) throw new Error('הורדת הקובץ נכשלה')
    const blob = await res.blob()
    const pdf = isPdfType(blob.type) || /\.pdf(\?|$)/i.test(url)
    const type = pdf ? 'application/pdf' : blob.type || 'image/jpeg'
    const suffix = urls.length > 1 ? `_${i + 1}` : ''
    files.push(new File([blob], `${baseName}${suffix}.${pdf ? 'pdf' : 'jpg'}`, { type }))
  }
  return files
}

/** Phones reject large shares: Chrome on Android takes at most 10 files, and
 *  WhatsApp's share sheet on iPhone runs out of memory with many files. */
export const SHARE_MAX_FILES = 5
export const SHARE_MAX_BYTES = 15 * 1024 * 1024

/** Split shared files into parts small enough for one share each. The files of
 *  one document stay in the same part unless they are too many on their own.
 *  Photos and PDFs go in separate parts: WhatsApp sends photos as media and PDFs
 *  as documents, and a share with both fails with "can't send an empty message". */
export function shareBatches(groups: File[][], maxFiles = SHARE_MAX_FILES, maxBytes = SHARE_MAX_BYTES): File[][] {
  const isPdf = (file: File) => isPdfType(file.type) || /\.pdf$/i.test(file.name)
  const images = groups.map(group => group.filter(file => !isPdf(file))).filter(group => group.length)
  const pdfs = groups.map(group => group.filter(isPdf)).filter(group => group.length)
  return [...batchBySize(images, maxFiles, maxBytes), ...batchBySize(pdfs, maxFiles, maxBytes)]
}

function batchBySize(groups: File[][], maxFiles: number, maxBytes: number): File[][] {
  const batches: File[][] = []
  let batch: File[] = []
  let bytes = 0
  const flush = () => {
    if (batch.length) batches.push(batch)
    batch = []
    bytes = 0
  }
  for (const group of groups) {
    const groupBytes = group.reduce((sum, file) => sum + file.size, 0)
    if (batch.length + group.length > maxFiles || bytes + groupBytes > maxBytes) flush()
    for (const file of group) {
      if (batch.length && (batch.length >= maxFiles || bytes + file.size > maxBytes)) flush()
      batch.push(file)
      bytes += file.size
    }
  }
  flush()
  return batches
}

export function canShareFiles(files: File[]): boolean {
  return typeof navigator !== 'undefined' && !!navigator.canShare && navigator.canShare({ files })
}

export function downloadFile(file: File) {
  const url = URL.createObjectURL(file)
  const a = document.createElement('a')
  a.href = url
  a.download = file.name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
