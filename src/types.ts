export type Urgency = 'low' | 'medium' | 'high'
export type TaskStatus = 'open' | 'done'
export type TaskDetailsMode = 'checklist' | 'updates' | null

export interface NamedRecord {
  id: string
  name: string
  sortOrder: number
}

export interface Partner extends NamedRecord {
  /** Can be chosen as the payer of an expense. */
  isPayer: boolean
}
export type Category = NamedRecord

/** Documents read from a photo or PDF. 'unread' means Gemini could not read it yet. */
export type DocType = 'tax_invoice' | 'credit_note' | 'receipt' | 'other' | 'unread'

/** One product line read from a document. */
export interface ExpenseLine {
  description: string
  quantity: number | null
  unit: string | null
  unitPrice: number | null
  lineTotal: number | null
}

export interface Expense {
  id: string
  date: string
  topic: string
  /** null = the company paid (מטאפורה). */
  payerId: string | null
  categoryId: string
  /** Total paid, including VAT. Always positive; a credit note subtracts it. */
  amount: number
  description: string
  /** null = an expense entered by hand without a document type. */
  docType: DocType | null
  supplierName: string
  supplierTaxId: string | null
  docNumber: string | null
  amountBeforeVat: number | null
  vatAmount: number | null
  receiptUrls: string[]
  /** Product lines from the document. Empty when there are none. */
  lines: ExpenseLine[]
  /** When the files were sent to the accountant. */
  sentAt: string | null
  createdAt: string
}

/** Raw JSON returned by the analyze-document edge function. */
export interface ExtractionResult {
  doc_type: Exclude<DocType, 'unread'>
  supplier_name: string | null
  supplier_tax_id: string | null
  doc_number: string | null
  doc_date: string | null
  total_before_vat: number | null
  vat_amount: number | null
  total_with_vat: number | null
  lines?: {
    description: string
    quantity?: number | null
    unit?: string | null
    unit_price?: number | null
    line_total?: number | null
  }[]
}

export interface TaskUpdate {
  id: string
  body: string
  partnerId: string | null
  createdAt: string
}

export interface Subtask {
  id: string
  title: string
  done: boolean
}

export interface Task {
  id: string
  parentTaskId: string | null
  topic: string
  description: string
  categoryId: string
  ownerIds: string[]
  urgency: Urgency
  status: TaskStatus
  doneAt: string | null
  photoUrl: string | null
  createdAt: string
  detailsMode: TaskDetailsMode
  subtasks: Subtask[]
  updates: TaskUpdate[]
}

export type ContactCategory = 'food' | 'alcohol' | 'coffee_tea' | 'professionals'
export type DeliveryDay = 0 | 1 | 2 | 3 | 4 | 5 | 6
export type OrderingMethod = 'app' | 'website' | 'whatsapp'

export interface ContactSupplierDetails {
  supplierCategories: ContactCategory[]
  deliveryDays: DeliveryDay[]
  orderingMethods: OrderingMethod[]
  appUrl: string
  websiteUrl: string
  whatsappNumber: string
  customerNumber: string
  accountUsername: string
  passwordManagerUrl: string
}

export interface Contact extends ContactSupplierDetails {
  id: string
  name: string
  phone: string
  role: string
  email: string
  notes: string
  createdAt: string
}

export interface AppData {
  partners: Partner[]
  categories: Category[]
  expenses: Expense[]
  tasks: Task[]
  contacts: Contact[]
}

export interface ExpenseDraft {
  id?: string
  date: string
  topic: string
  payerId: string | null
  categoryId: string
  amount: number
  description: string
  docType?: DocType | null
  supplierName?: string
  supplierTaxId?: string | null
  docNumber?: string | null
  amountBeforeVat?: number | null
  vatAmount?: number | null
  lines?: ExpenseLine[]
  extraction?: ExtractionResult | null
  /** Stored files to keep. Omit to keep all of them. */
  keepReceiptUrls?: string[]
  /** New files as data URLs (JPEG or PDF), added after the kept ones. */
  newReceipts?: string[]
}

export interface TaskDraft {
  id?: string
  parentTaskId?: string | null
  topic: string
  description: string
  categoryId: string
  ownerIds: string[]
  urgency: Urgency
  status: TaskStatus
  detailsMode?: TaskDetailsMode
  subtasks?: Subtask[]
  photoDataUrl?: string | null
  clearPhoto?: boolean
}

export interface ContactDraft extends Partial<ContactSupplierDetails> {
  id?: string
  name: string
  phone: string
  role: string
  email: string
  notes: string
}

export interface Repository {
  load(): Promise<AppData>
  savePartner(input: { id?: string; name: string }): Promise<void>
  deletePartner(id: string): Promise<void>
  saveCategory(input: { id?: string; name: string }): Promise<string>
  deleteCategory(id: string): Promise<void>
  saveExpense(input: ExpenseDraft): Promise<void>
  deleteExpense(id: string): Promise<void>
  setExpensesSent(ids: string[], sent: boolean): Promise<void>
  saveTask(input: TaskDraft): Promise<string>
  deleteTask(id: string): Promise<void>
  setSubtaskDone(taskId: string, subtaskId: string, done: boolean): Promise<void>
  setTaskStatus(id: string, status: TaskStatus): Promise<void>
  addTaskUpdate(input: { taskId: string; body: string; partnerId: string | null }): Promise<void>
  deleteTaskUpdate(taskId: string, updateId: string): Promise<void>
  saveContact(input: ContactDraft): Promise<void>
  deleteContact(id: string): Promise<void>
}
