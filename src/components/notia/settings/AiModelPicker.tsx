import { useState } from 'react'
import { Brain, ChevronDown, Eye, Wrench } from 'lucide-react'
import type { AiModelOption } from '../../../services/ai/aiRuntime'
import { useSubmenuEngine } from '../../../hooks/useSubmenuEngine'
import { NotiaSubmenuPanel } from '../NotiaSubmenuPanel'

interface AiModelPickerProps {
  /** Id of the listbox; unique in the page. */
  id: string
  /** What the model is for, read by screen readers. */
  label: string
  value: string
  models: AiModelOption[]
  loading: boolean
  /** Label of the empty choice («Igual que el general»); none when absent. */
  emptyLabel?: string
  onChange: (model: string) => void
}

function ModelCapabilities({ model }: { model: AiModelOption }) {
  return (
    <span className="notia-ai-model-capabilities">
      {model.supportsThinking ? <span title="Admite thinking"><Brain size={13} /> Thinking</span> : null}
      {model.supportsVision ? <span title="Admite imágenes"><Eye size={13} /> Vision</span> : null}
      {model.supportsTools ? <span title="Admite tool calling nativo"><Wrench size={13} /> Tools</span> : null}
      {!model.supportsThinking && !model.supportsVision && !model.supportsTools ? <span>Texto</span> : null}
    </span>
  )
}

/** Drop-down of the provider's models, with what each one can do. */
export function AiModelPicker({ id, label, value, models, loading, emptyLabel, onChange }: AiModelPickerProps) {
  const [open, setOpen] = useState(false)
  const { triggerRef, panelRef } = useSubmenuEngine<HTMLButtonElement, HTMLDivElement>({
    open,
    onClose: () => setOpen(false),
  })
  const choose = (model: string) => {
    onChange(model)
    setOpen(false)
  }
  const shown = value || emptyLabel || (loading ? 'Cargando modelos…' : 'No hay modelos disponibles')
  return (
    <div className="notia-ai-model-select">
      <button
        ref={triggerRef}
        type="button"
        className="notia-ai-model-select-trigger notia-settings-field"
        aria-label={`${label}: ${value || emptyLabel || 'sin seleccionar'}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((current) => !current)}
        disabled={loading || models.length === 0}
      >
        <span>{shown}</span>
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      {open ? (
        <NotiaSubmenuPanel ref={panelRef} id={id} className="notia-ai-model-select-menu" role="listbox" aria-label={label}>
          {emptyLabel ? (
            <button
              type="button"
              role="option"
              aria-selected={value === ''}
              className={`notia-ai-model-select-option${value === '' ? ' is-selected' : ''}`}
              onClick={() => choose('')}
            >
              <span className="notia-ai-model-select-name">{emptyLabel}</span>
            </button>
          ) : null}
          {models.map((model) => (
            <button
              type="button"
              role="option"
              aria-selected={model.name === value}
              className={`notia-ai-model-select-option${model.name === value ? ' is-selected' : ''}`}
              key={model.name}
              onClick={() => choose(model.name)}
            >
              <span className="notia-ai-model-select-name">{model.name}</span>
              <ModelCapabilities model={model} />
            </button>
          ))}
        </NotiaSubmenuPanel>
      ) : null}
    </div>
  )
}
