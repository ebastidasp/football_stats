import Autocomplete from '@mui/material/Autocomplete'
import Close from '@mui/icons-material/Close'
import IconButton from '@mui/material/IconButton'
import TextField from '@mui/material/TextField'
import { useId, useState, type FocusEvent } from 'react'

type SelectValue = string | number
type Option<Value> = { value: Value; label: string; disabled?: boolean; searchText?: string }

export function SearchableSelect<Value extends SelectValue>({ id, label, value, options, onChange, onClear, disabled, describedBy, invalid, placeholder, width, noOptionsText = 'No matching options' }: {
  id?: string
  label: string
  value: Value | null
  options: Option<Value>[]
  onChange: (value: Value) => void
  onClear?: () => void
  disabled?: boolean
  describedBy?: string
  invalid?: boolean
  placeholder?: string
  width?: number
  noOptionsText?: string
}) {
  const generatedId = useId()
  const inputId = id ?? generatedId
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<string | null>(null)
  const selected = options.find((option) => option.value === value) ?? null
  const matches = (option: Option<Value>, search: string) =>
    (option.searchText ?? option.label).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())
  const close = () => { setOpen(false); setDraft(null) }

  return <Autocomplete<Option<Value>, false, boolean>
    id={inputId}
    size="small" fullWidth disabled={disabled} disableClearable autoHighlight sx={width === undefined ? undefined : { width, maxWidth: '100%' }}
    open={open && !disabled} onOpen={() => setOpen(true)} onClose={close}
    options={options} value={selected} inputValue={draft ?? selected?.label ?? ''}
    onInputChange={(_, text, reason) => { if (reason === 'input') setDraft(text) }}
    getOptionKey={(option) => option.value}
    getOptionDisabled={(option) => !!option.disabled}
    isOptionEqualToValue={(option, selected) => option.value === selected.value}
    filterOptions={(items) => draft === null ? items : items.filter((option) => matches(option, draft))}
    noOptionsText={noOptionsText}
    onChange={(_, option) => { if (option) onChange(option.value); close() }}
    onKeyDown={(event) => {
      if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement) || event.nativeEvent.isComposing) return
      if (!open) {
        event.preventDefault()
        setOpen(true)
      } else if (!options.some((option) => !option.disabled && matches(option, draft ?? ''))) {
        // A search with no selectable matches must not submit the surrounding form.
        event.preventDefault()
        close()
      }
    }}
    renderInput={(params) => <TextField {...params} label={label} error={invalid} placeholder={placeholder}
      slotProps={{ ...params.slotProps, htmlInput: { ...params.slotProps.htmlInput, 'aria-describedby': describedBy,
        onFocus: (event: FocusEvent<HTMLInputElement>) => {
          params.slotProps.htmlInput.onFocus?.(event)
          event.currentTarget.select()
        },
      },
        input: { ...params.slotProps.input, endAdornment: <>
          {onClear && selected && <IconButton aria-label={`Clear ${label.toLowerCase()}`} size="small" disabled={disabled}
            sx={{ mr: 3 }} onMouseDown={(event) => event.preventDefault()}
            onClick={() => { close(); onClear(); document.getElementById(inputId)?.focus() }}><Close fontSize="small" /></IconButton>}
          {params.slotProps.input.endAdornment}
        </> },
      }} />}
  />
}
