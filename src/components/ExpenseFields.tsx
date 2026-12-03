import { useId } from 'react'
import { COMPANY_PAYER, type ExpenseFormValues } from '../lib/expenseForm'
import { CHOOSABLE_DOC_TYPES, COMPANY_PAYER_LABEL, DOC_TYPE_LABELS, payerPartners } from '../lib/receipts'
import { useAppStore } from '../store/appStore'
import type { DocType } from '../types'
import { CategoryField } from './CategoryField'
import { Select } from './Select'
import { Field } from './ui'

export function ExpenseFields({
  values,
  onChange,
  supplierNames,
}: {
  values: ExpenseFormValues
  onChange: (values: ExpenseFormValues) => void
  supplierNames: string[]
}) {
  const partners = useAppStore(state => state.data.partners)
  const expenses = useAppStore(state => state.data.expenses)
  const listId = useId()
  const set = <K extends keyof ExpenseFormValues>(key: K, value: ExpenseFormValues[K]) => onChange({ ...values, [key]: value })

  const docTypes: DocType[] = values.docType === 'unread' ? ['unread', ...CHOOSABLE_DOC_TYPES] : CHOOSABLE_DOC_TYPES
  const payers = payerPartners(partners, expenses)

  return (
    <>
      <Field label="מי שילם">
        <Select
          ariaLabel="מי שילם"
          value={values.payer}
          onChange={payer => set('payer', payer)}
          options={[
            ...(values.payer ? [] : [{ value: '', label: 'בחרו…' }]),
            ...payers.map(partner => ({ value: partner.id, label: partner.name })),
            { value: COMPANY_PAYER, label: `${COMPANY_PAYER_LABEL} (חשבון החברה)` },
          ]}
        />
      </Field>
      <div className="field-row">
        <Field label="סוג מסמך">
          <Select
            ariaLabel="סוג מסמך"
            value={values.docType}
            onChange={docType => set('docType', docType as DocType | '')}
            options={[
              { value: '', label: 'ללא מסמך' },
              ...docTypes.map(type => ({ value: type, label: DOC_TYPE_LABELS[type] })),
            ]}
          />
        </Field>
        <Field label="תאריך">
          <input type="date" value={values.date} onChange={event => set('date', event.target.value)} required />
        </Field>
      </div>
      <div className="field-row">
        <Field label="ספק">
          <input
            list={listId}
            value={values.supplierName}
            onChange={event => set('supplierName', event.target.value)}
            placeholder="שם העסק שהנפיק"
          />
          <datalist id={listId}>
            {supplierNames.map(name => <option key={name} value={name} />)}
          </datalist>
        </Field>
        <Field label="מספר מסמך">
          <input inputMode="numeric" value={values.docNumber} onChange={event => set('docNumber', event.target.value)} />
        </Field>
      </div>
      <Field label="נושא">
        <input
          value={values.topic}
          onChange={event => set('topic', event.target.value)}
          placeholder={values.supplierName || 'למשל: מקדמה לשיפוץ הבר'}
        />
      </Field>
      <CategoryField value={values.categoryId} onChange={categoryId => set('categoryId', categoryId)} />
      <div className="field-row field-row-3">
        <Field label='לפני מע"מ'>
          <input inputMode="decimal" value={values.amountBeforeVat} onChange={event => set('amountBeforeVat', event.target.value)} />
        </Field>
        <Field label='מע"מ'>
          <input inputMode="decimal" value={values.vatAmount} onChange={event => set('vatAmount', event.target.value)} />
        </Field>
        <Field label="סה״כ ששולם">
          <input inputMode="decimal" value={values.amount} onChange={event => set('amount', event.target.value)} placeholder="0" />
        </Field>
      </div>
      <Field label="תיאור">
        <textarea value={values.description} onChange={event => set('description', event.target.value)} rows={2} />
      </Field>
    </>
  )
}
