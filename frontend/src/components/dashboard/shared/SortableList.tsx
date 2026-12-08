'use client';

import React, { createContext, useContext, useState } from 'react';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  rectSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical } from 'lucide-react';
import { cn } from '@/lib/utils';
import { moveId } from '@/lib/reorder';

const SortableEnabledContext = createContext(true);

export interface SortableListProps {
  /** Ids of the items in their current visual order. */
  ids: string[];
  /** Called with the new full order of `ids` after a successful drop. */
  onReorder: (orderedIds: string[]) => void;
  /** Turns dragging off (e.g. while a non-manual sort is active). */
  disabled?: boolean;
  layout?: 'vertical' | 'grid';
  children: React.ReactNode;
  /** Optional preview rendered under the pointer while dragging. */
  renderOverlay?: (activeId: string) => React.ReactNode;
}

/**
 * Accessible drag & drop list. Items are dragged by their handle only, so
 * clicks, links and menus inside a row keep working. Keyboard: focus the
 * handle, press Space, move with arrow keys, Space again to drop.
 */
export function SortableList({
  ids,
  onReorder,
  disabled = false,
  layout = 'vertical',
  children,
  renderOverlay,
}: SortableListProps) {
  const [activeId, setActiveId] = useState<string | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const handleDragStart = (event: DragStartEvent) => {
    setActiveId(String(event.active.id));
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveId(null);
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const next = moveId(ids, String(active.id), String(over.id));
    if (next !== ids) onReorder(next);
  };

  return (
    <SortableEnabledContext.Provider value={!disabled}>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        onDragCancel={() => setActiveId(null)}
        accessibility={{
          screenReaderInstructions: {
            draggable:
              'To pick up an item, press space or enter. Use the arrow keys to move it, then press space or enter again to drop it, or escape to cancel.',
          },
        }}
      >
        <SortableContext
          items={ids}
          strategy={layout === 'grid' ? rectSortingStrategy : verticalListSortingStrategy}
          disabled={disabled}
        >
          {children}
        </SortableContext>
        {renderOverlay && (
          <DragOverlay dropAnimation={{ duration: 180, easing: 'ease-out' }}>
            {activeId ? renderOverlay(activeId) : null}
          </DragOverlay>
        )}
      </DndContext>
    </SortableEnabledContext.Provider>
  );
}

export interface SortableItemRenderProps {
  /** Drag handle to place inside the item, or null when sorting is disabled. */
  handle: React.ReactNode;
  isDragging: boolean;
}

export interface SortableItemProps {
  id: string;
  as?: 'li' | 'div' | 'tr';
  className?: string;
  /** Label for the handle, e.g. the item name. */
  label?: string;
  children: (props: SortableItemRenderProps) => React.ReactNode;
}

export function SortableItem({ id, as = 'li', className, label, children }: SortableItemProps) {
  const enabled = useContext(SortableEnabledContext);
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id, disabled: !enabled });

  const style: React.CSSProperties = {
    transform: CSS.Translate.toString(transform),
    transition,
    position: 'relative',
    zIndex: isDragging ? 20 : undefined,
  };

  const handle = enabled ? (
    <DragHandle
      ref={setActivatorNodeRef}
      label={label ? `Reorder ${label}` : 'Reorder'}
      {...attributes}
      {...listeners}
    />
  ) : null;

  const Tag = as;
  return (
    <Tag
      ref={setNodeRef as React.Ref<never>}
      style={style}
      className={cn(className, isDragging && 'opacity-40')}
    >
      {children({ handle, isDragging })}
    </Tag>
  );
}

type DragHandleProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  ref?: React.Ref<HTMLButtonElement>;
};

export function DragHandle({ label, className, ref, ...rest }: DragHandleProps) {
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      title="Drag to reorder"
      onClick={(e) => e.stopPropagation()}
      className={cn(
        'flex h-7 w-6 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay/40 active:cursor-grabbing',
        className
      )}
      {...rest}
    >
      <GripVertical className="h-4 w-4" aria-hidden />
    </button>
  );
}
