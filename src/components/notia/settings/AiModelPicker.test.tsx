// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { AiModelOption } from '../../../services/ai/aiRuntime'
import { AiModelPicker } from './AiModelPicker'

const model = (name: string, supportsVision = false): AiModelOption => ({
  name,
  supportsThinking: false,
  supportsThinkingLevels: false,
  supportsVision,
  supportsTools: false,
})

const models = [model('qwen3:4b'), model('gemma4', true)]

afterEach(cleanup)

describe('AiModelPicker', () => {
  it('offers the general model as the empty choice and picks another one', () => {
    const onChange = vi.fn()
    render(<AiModelPicker id="picker" label="Modelo para imágenes" value="" models={models} loading={false} emptyLabel="Igual que el general" onChange={onChange} />)
    const trigger = screen.getByRole('button', { name: 'Modelo para imágenes: Igual que el general' })
    fireEvent.click(trigger)
    const options = screen.getAllByRole('option')
    expect(options.map((option) => option.textContent)).toEqual(['Igual que el general', 'qwen3:4bTexto', 'gemma4 Vision'])
    expect(options[0].getAttribute('aria-selected')).toBe('true')
    fireEvent.click(options[2])
    expect(onChange).toHaveBeenCalledWith('gemma4')
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('has no empty choice for the general model and waits for the list', () => {
    const { rerender } = render(<AiModelPicker id="picker" label="Modelo general" value="" models={[]} loading onChange={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Modelo general: sin seleccionar' })).toHaveProperty('disabled', true)
    expect(screen.getByText('Cargando modelos…')).toBeTruthy()
    rerender(<AiModelPicker id="picker" label="Modelo general" value="qwen3:4b" models={models} loading={false} onChange={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Modelo general: qwen3:4b' }))
    expect(screen.getAllByRole('option')).toHaveLength(2)
  })
})
