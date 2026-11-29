import { Select } from 'antd'
import { useId, useState } from 'react'

type SelectValue = string | number
type Option<Value> = { value: Value; label: string; disabled?: boolean }

export function SearchableSelect<Value extends SelectValue>({ label, value, options, onChange, disabled, describedBy, invalid }: {
  label: string
  value: Value
  options: Option<Value>[]
  onChange: (value: Value) => void
  disabled?: boolean
  describedBy?: string
  invalid?: boolean
}) {
  const id = useId()
  const [open, setOpen] = useState(false)

  return <div className="searchable-field" onKeyDownCapture={(event) => {
    if (event.key === 'Tab' && open) {
      // Let the browser move focus without Ant Design selecting the highlighted option.
      event.stopPropagation()
      setOpen(false)
    }
  }}>
    <label htmlFor={id}>{label}</label>
    <Select<Value, Option<Value>> id={id} value={value} options={options} onChange={onChange}
      open={open && !disabled} onOpenChange={setOpen} disabled={disabled}
      aria-describedby={describedBy} aria-invalid={invalid} status={invalid ? 'error' : undefined}
      virtual={false}
      showSearch={{ filterOption: (input, option) => option?.label.toLocaleLowerCase().includes(input.trim().toLocaleLowerCase()) ?? false }}
      notFoundContent={<span role="status">No matching options</span>}
    />
  </div>
}
