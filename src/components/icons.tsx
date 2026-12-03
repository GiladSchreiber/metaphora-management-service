import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faCamera, faFilePdf, faMagnifyingGlass, faPaperclip, faPen, faPlus, faTrash, faXmark } from '@fortawesome/free-solid-svg-icons'

export function SearchIcon() {
  return <FontAwesomeIcon icon={faMagnifyingGlass} />
}

export function PlusIcon() {
  return <FontAwesomeIcon icon={faPlus} />
}

export function EditIcon() {
  return <FontAwesomeIcon icon={faPen} />
}

export function TrashIcon() {
  return <FontAwesomeIcon icon={faTrash} />
}

export function CloseIcon() {
  return <FontAwesomeIcon icon={faXmark} />
}

export function CameraIcon() {
  return <FontAwesomeIcon icon={faCamera} />
}

export function AttachIcon() {
  return <FontAwesomeIcon icon={faPaperclip} />
}

export function PdfIcon() {
  return <FontAwesomeIcon icon={faFilePdf} />
}
