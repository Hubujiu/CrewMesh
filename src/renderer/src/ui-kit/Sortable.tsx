import { createContext, useContext, useId, useRef } from 'react'
import type { ReactNode } from 'react'
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, pointerWithin, useSensor, useSensors } from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Slot } from 'radix-ui'
import { GripVertical } from './icons'
import { Button } from './Button'
import { useUiLanguage } from '../ui-language'
import './sortable.css'

// Adapted from ReUI's Sortable registry (MIT): https://v1.reui.io/r/sortable.json
type Move = (sourceId: string, targetId: string) => void
type ItemControls = Pick<ReturnType<typeof useSortable>, 'attributes' | 'listeners' | 'setActivatorNodeRef'> & { disabled: boolean }
const HandleContext = createContext<ItemControls | null>(null)

export function Sortable({ ids, move, children }: { ids: string[]; move: Move; children: ReactNode }) {
  const { t } = useUiLanguage()
  const id = useId()
  const start = useRef<{ ids: string[]; move: Move } | null>(null)
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 7 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }))

  return <DndContext id={id} sensors={sensors} collisionDetection={event => event.pointerCoordinates ? pointerWithin(event) : closestCenter(event)}
    accessibility={{
      screenReaderInstructions: { draggable: t('按空格键拾取，用方向键移动，按空格键放下，按 Escape 取消。', 'Press Space to pick up the item, use the arrow keys to move it, then press Space to drop it or Escape to cancel.') },
      announcements: {
        onDragStart: () => t('已拾取。', 'Item picked up.'),
        onDragOver: ({ over }) => over ? `${t('位置', 'Position')} ${ids.indexOf(String(over.id)) + 1}` : t('已离开列表。', 'Outside the list.'),
        onDragEnd: ({ over }) => over ? t('已放下。', 'Item dropped.') : t('已取消排序。', 'Reordering canceled.'),
        onDragCancel: () => t('已取消排序。', 'Reordering canceled.'),
      },
    }}
    onDragStart={() => { start.current = { ids, move } }}
    onDragCancel={() => { start.current = null }}
    onDragEnd={({ active, over }) => {
      const before = start.current
      start.current = null
      if (!before || !over || active.id === over.id || before.ids.length !== ids.length ||
          before.ids.some((entry, index) => entry !== ids[index])) return
      const sourceId = String(active.id), targetId = String(over.id)
      if (ids.includes(sourceId) && ids.includes(targetId)) before.move(sourceId, targetId)
    }}>
    <SortableContext id={id} items={ids} strategy={verticalListSortingStrategy}>{children}</SortableContext>
  </DndContext>
}

export function SortableItem({ id, disabled = false, asChild = false, className, children }: {
  id: string; disabled?: boolean; asChild?: boolean; className?: string; children: ReactNode
}) {
  const { setNodeRef, setActivatorNodeRef, transform, transition, attributes, listeners, isDragging } = useSortable({ id, disabled })
  const Element = asChild ? Slot.Slot : 'div'
  return <HandleContext.Provider value={{ attributes, listeners, setActivatorNodeRef, disabled }}>
    <Element ref={setNodeRef} data-slot="sortable-item" data-dragging={isDragging || undefined} className={className}
      style={{ transform: CSS.Translate.toString(transform), transition }}>
      {children}
    </Element>
  </HandleContext.Provider>
}

export function SortableItemHandle({ label }: { label: string }) {
  const controls = useContext(HandleContext)
  if (!controls) return null
  return <Button type="button" variant="ghost" size="sm" mode="icon" className="reui-sortable-handle" data-slot="sortable-item-handle"
    {...controls.attributes} {...controls.listeners} ref={controls.setActivatorNodeRef} aria-label={label} disabled={controls.disabled}>
    <GripVertical size={15} aria-hidden="true" />
  </Button>
}
