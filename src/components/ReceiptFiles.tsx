import { useRef, type ChangeEvent } from 'react'
import { isPdfUrl } from '../lib/image'
import type { PendingFile } from '../lib/receiptFiles'
import { AttachIcon, CameraIcon, CloseIcon, PdfIcon } from './icons'

/** One thumbnail. Stored files open in a new tab; PDFs that aren't saved yet can't. */
export function ReceiptThumb({ url, pdf, label, onRemove }: {
  url: string
  pdf: boolean
  label: string
  onRemove?: () => void
}) {
  const inner = pdf ? <span className="receipt-pdf"><PdfIcon /> PDF</span> : <img src={url} alt={label} />
  const openable = !url.startsWith('data:')
  return (
    <div className="receipt-thumb">
      {openable ? <a href={url} target="_blank" rel="noreferrer">{inner}</a> : inner}
      {onRemove && (
        <button type="button" className="receipt-remove" onClick={onRemove} aria-label={`הסרת ${label}`}>
          <CloseIcon />
        </button>
      )}
    </div>
  )
}

/** Camera and file buttons. The file picker accepts several images and PDFs. */
export function ReceiptPickers({ onFiles, disabled, large = false }: {
  onFiles: (files: File[]) => void
  disabled?: boolean
  large?: boolean
}) {
  const cameraRef = useRef<HTMLInputElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  function onChange(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (files.length > 0) onFiles(files)
  }
  return (
    <div className={large ? 'capture-buttons' : 'file-picker'}>
      <button type="button" className={large ? 'capture-button' : 'btn btn-ghost'} onClick={() => cameraRef.current?.click()} disabled={disabled}>
        <CameraIcon /> צילום
      </button>
      <button type="button" className={large ? 'capture-button' : 'btn btn-ghost'} onClick={() => fileRef.current?.click()} disabled={disabled}>
        <AttachIcon /> העלאת קובץ
      </button>
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={onChange} />
      <input ref={fileRef} type="file" accept="image/*,application/pdf" multiple hidden onChange={onChange} />
    </div>
  )
}

/** Stored files plus files picked in this dialog, with remove buttons. */
export function ReceiptFilesEditor({ kept, pending, onRemoveKept, onRemovePending, onFiles, busy }: {
  kept: string[]
  pending: PendingFile[]
  onRemoveKept: (url: string) => void
  onRemovePending: (index: number) => void
  onFiles: (files: File[]) => void
  busy: boolean
}) {
  return (
    <div className="receipt-editor">
      {(kept.length > 0 || pending.length > 0) && (
        <div className="receipt-thumbs">
          {kept.map((url, i) => (
            <ReceiptThumb key={url} url={url} pdf={isPdfUrl(url)} label={`קובץ ${i + 1}`} onRemove={() => onRemoveKept(url)} />
          ))}
          {pending.map((file, i) => (
            <ReceiptThumb
              key={file.previewUrl}
              url={file.previewUrl}
              pdf={file.mimeType === 'application/pdf'}
              label={`קובץ חדש ${i + 1}`}
              onRemove={() => onRemovePending(i)}
            />
          ))}
        </div>
      )}
      <ReceiptPickers onFiles={onFiles} disabled={busy} />
      {busy && <p className="muted">מכין קבצים ובודק כיוון טקסט…</p>}
    </div>
  )
}
