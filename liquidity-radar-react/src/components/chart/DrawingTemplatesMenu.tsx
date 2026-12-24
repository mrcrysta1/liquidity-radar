// The templates dropdown of the drawing toolbar, as TradingView's "Templates"
// on a drawing: the tool's saved styles by name — click one to apply it to
// the selected drawing, star it to make new drawings start with it, rename
// or delete it — and "Save as…" for the current style. Loaded only when the
// menu is opened (DrawingPropsBar lazy-imports it).
import { useEffect, useState } from 'react'
import {
  defaultToolTemplateName,
  drawToolDef,
  editSelectedDrawing,
  subscribeDrawTools,
  templateStore,
  toolTemplates,
  updateTemplateStore,
} from '../../features/charts/drawTools'
import type { DrawTemplate, SelectedInfo } from '../../features/charts/drawTools'
import { MAX_TEMPLATES_PER_TOOL, TEMPLATE_NAME_MAX } from '../../features/charts/drawings/templates'
import {
  deleteTemplate,
  renameTemplate,
  saveTemplate,
  setDefaultTemplate,
} from '../../features/charts/drawings/templatesEdit'

/** The selected drawing's style as a template would store it. */
function styleOf(sel: SelectedInfo, withFont: boolean): DrawTemplate {
  const t: DrawTemplate = { color: sel.color, width: sel.width, dash: sel.dash }
  if (withFont) t.fontSize = sel.fontSize
  return t
}

function Icon({ d, fill }: { d: string; fill?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
      <path
        d={d}
        fill={fill ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
const STAR = 'M12 3.5l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8Z'
const PEN = 'M4 20h4l11-11-4-4L4 16Z'
const X = 'M6 6l12 12M18 6L6 18'

export function DrawingTemplatesMenu({ sel, withFont }: { sel: SelectedInfo; withFont: boolean }) {
  const [, force] = useState(0)
  useEffect(() => subscribeDrawTools(() => force((n) => n + 1)), [])
  const [name, setName] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const list = toolTemplates(sel.type)
  const def = defaultToolTemplateName(sel.type)
  const tool = drawToolDef(sel.type)?.name || 'this tool'
  const full = list.length >= MAX_TEMPLATES_PER_TOOL
  const trimmed = name.trim()
  const exists = list.some((t) => t.name === trimmed)
  const canSave = !!trimmed && (exists || !full)

  const save = () => {
    if (!canSave) return
    if (
      updateTemplateStore(saveTemplate(templateStore(), sel.type, trimmed, styleOf(sel, withFont)))
    )
      setName('')
  }
  const commitRename = () => {
    if (editing !== null)
      updateTemplateStore(renameTemplate(templateStore(), sel.type, editing, editName))
    setEditing(null)
  }

  return (
    <div className="dp-pop dp-tpl" role="group" aria-label="Drawing templates">
      <p className="dp-pop-note">Templates for {tool}</p>
      {list.length ? (
        <ul className="dp-tpl-list">
          {list.map((t) => {
            const isDef = t.name === def
            return (
              <li key={t.name} className={'dp-tpl-row' + (isDef ? ' def' : '')}>
                {editing === t.name ? (
                  <input
                    aria-label="Template name"
                    value={editName}
                    maxLength={TEMPLATE_NAME_MAX}
                    autoFocus
                    onChange={(e) => setEditName(e.target.value)}
                    onBlur={commitRename}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitRename()
                      else if (e.key === 'Escape') setEditing(null)
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    className="dp-tpl-name"
                    title={'Apply "' + t.name + '"'}
                    onClick={() => editSelectedDrawing({ ...t.style })}
                  >
                    <span
                      className="dp-tpl-dot"
                      style={{ background: t.style.color || sel.color }}
                      aria-hidden="true"
                    />
                    {t.name}
                  </button>
                )}
                <button
                  type="button"
                  className={'dp-btn' + (isDef ? ' on' : '')}
                  aria-pressed={isDef}
                  aria-label={isDef ? 'Stop using as default' : 'Use as default for new ' + tool}
                  title={isDef ? 'Default for new drawings — click to clear' : 'Set as default'}
                  onClick={() =>
                    updateTemplateStore(
                      setDefaultTemplate(templateStore(), sel.type, isDef ? null : t.name),
                    )
                  }
                >
                  <Icon d={STAR} fill={isDef} />
                </button>
                <button
                  type="button"
                  className="dp-btn"
                  aria-label={'Rename ' + t.name}
                  title="Rename"
                  onClick={() => {
                    setEditing(t.name)
                    setEditName(t.name)
                  }}
                >
                  <Icon d={PEN} />
                </button>
                <button
                  type="button"
                  className="dp-btn"
                  aria-label={'Delete ' + t.name}
                  title="Delete"
                  onClick={() =>
                    updateTemplateStore(deleteTemplate(templateStore(), sel.type, t.name))
                  }
                >
                  <Icon d={X} />
                </button>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="dp-pop-note">No templates yet. Save the current style under a name.</p>
      )}
      <form
        className="dp-tpl-add"
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        <input
          aria-label="New template name"
          placeholder={full ? MAX_TEMPLATES_PER_TOOL + ' templates max' : 'Save current style as…'}
          value={name}
          maxLength={TEMPLATE_NAME_MAX}
          disabled={full}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="submit" className="primary" disabled={!canSave}>
          {exists ? 'Update' : 'Save'}
        </button>
      </form>
    </div>
  )
}
