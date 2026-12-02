import { Image } from 'expo-image';
import { Grip } from 'lucide-react-native';
import { type KeyboardEvent, type ReactNode, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type LayoutRectangle, Platform, Pressable, type ScrollView, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';

import { colors, spacing } from '@/constants/theme';
import type { CollectionTotals } from '@/lib/collection-totals';
import { formatCurrency, formatPercent } from '@/lib/formatters';

type InventoryTile = {
  name: string;
  cover: ReactNode;
  totals: CollectionTotals;
  caption?: string;
};

type FolderTile = InventoryTile & { id: number };

export function CollectionInventorySummary({ totals, folderCount, onOpen }: {
  totals: CollectionTotals;
  folderCount: number;
  onOpen?: () => void;
}) {
  return (
    <Pressable
      accessibilityLabel="All my cards"
      accessibilityRole="button"
      disabled={!onOpen}
      onPress={onOpen}
      style={({ pressed }) => [styles.tile, styles.inventorySummary, pressed && styles.pressed]}>
      <TileContent
        summary
        item={{
          name: 'All my cards',
          caption: `${folderCount} ${folderCount === 1 ? 'folder' : 'folders'} · ${totals.priced} priced`,
          totals,
          cover: (
            <Image
              accessible={false}
              contentFit="contain"
              source={require('../../assets/images/binderledger-mark-header.png')}
              style={styles.summaryMark}
            />
          ),
        }}
      />
    </Pressable>
  );
}

type Point = { x: number; y: number };

type Drag = {
  id: number;
  from: number;
  start: Point;
  pointer: Point;
  startScroll: number;
  grid?: LayoutRectangle & { measuredScroll: number };
  viewport?: { top: number; bottom: number };
};

type Placement = {
  from: number;
  target: number | null;
  left: number;
  top: number;
  width: number;
};

type DragStart = (id: number, index: number, start: Point, pointer: Point) => void;
type DragUpdate = (id: number, pointer: Point) => void;
type DragEnd = (id: number, pointer?: Point) => void;

const gap = spacing.md;
const scrollEdge = 64;

export function CollectionFolderGrid({
  folders, columns, tileWidth, dragEnabled, editing, scrollRef, scrollOffset, onMove, onOpen,
}: {
  folders: FolderTile[];
  columns: number;
  tileWidth: number;
  dragEnabled: boolean;
  editing: boolean;
  scrollRef: RefObject<ScrollView | null>;
  scrollOffset: RefObject<number>;
  onMove: (id: number, index: number) => void;
  onOpen: (id: number) => void;
}) {
  const gridRef = useRef<View>(null);
  const tileSize = useRef({ width: 0, height: 0 });
  const drag = useRef<Drag | null>(null);
  const [placement, setPlacement] = useState<Placement | null>(null);

  const locate = useCallback((current: Drag): Placement | null => {
    if (!current.grid || !tileSize.current.width || !tileSize.current.height) return null;
    const { width, height } = tileSize.current;
    const stepX = width + gap;
    const stepY = height + gap;
    const scroll = scrollOffset.current;
    const x = current.pointer.x - current.grid.x;
    const y = current.pointer.y - current.grid.y + scroll - current.grid.measuredScroll;
    const inside = x >= 0 && x < current.grid.width && y >= 0 && y < current.grid.height;
    const column = Math.min(columns - 1, Math.floor((x + gap / 2) / stepX));
    const row = Math.floor((y + gap / 2) / stepY);
    return {
      from: current.from,
      target: inside ? Math.min(folders.length - 1, row * columns + column) : null,
      left: (current.from % columns) * stepX + current.pointer.x - current.start.x,
      top: Math.floor(current.from / columns) * stepY + current.pointer.y - current.start.y +
        scroll - current.startScroll,
      width,
    };
  }, [columns, folders.length, scrollOffset]);

  const startDrag: DragStart = useCallback((id, from, start, pointer) => {
    const current: Drag = { id, from, start, pointer, startScroll: scrollOffset.current };
    drag.current = current;
    gridRef.current?.measureInWindow((x, y, width, height) => {
      if (drag.current !== current) return;
      current.grid = { x, y, width, height, measuredScroll: scrollOffset.current };
      setPlacement(locate(current));
    });
    scrollRef.current?.getNativeScrollRef()?.measureInWindow((_x, y, _width, height) => {
      if (drag.current === current) current.viewport = { top: y, bottom: y + height };
    });
  }, [locate, scrollOffset, scrollRef]);

  const updateDrag: DragUpdate = useCallback((id, pointer) => {
    const current = drag.current;
    if (!current || current.id !== id) return;
    current.pointer = pointer;
    setPlacement(locate(current));
  }, [locate]);

  const endDrag: DragEnd = useCallback((id, pointer) => {
    const current = drag.current;
    if (!current || current.id !== id) return;
    drag.current = null;
    setPlacement(null);
    if (!pointer) return;

    current.pointer = pointer;
    const destination = locate(current)?.target;
    if (destination != null && destination !== current.from) onMove(id, destination);
  }, [locate, onMove]);

  const dragging = placement !== null;
  useEffect(() => {
    if (!dragging) return;
    let previousScroll = scrollOffset.current;
    const timer = setInterval(() => {
      const current = drag.current;
      if (!current?.viewport || !current.grid) return;
      const { top, bottom } = current.viewport;
      const scroll = scrollOffset.current;
      const y = current.pointer.y;
      const gridBottom = current.grid.y + current.grid.height + current.grid.measuredScroll - scroll;
      const remaining = Math.max(0, gridBottom - bottom);
      const step = y < top + scrollEdge ? -22 : y > bottom - scrollEdge ? Math.min(22, remaining) : 0;
      if (step) scrollRef.current?.scrollTo({ y: Math.max(0, scroll + step), animated: false });
      if (scroll !== previousScroll) {
        setPlacement(locate(current));
        previousScroll = scroll;
      }
    }, 25);
    return () => clearInterval(timer);
  }, [dragging, locate, scrollOffset, scrollRef]);

  return (
    <View collapsable={false} ref={gridRef} style={styles.grid}>
      {folders.map((folder, index) => (
        <DraggableFolder
          key={folder.id}
          folder={folder}
          index={index}
          width={tileWidth}
          enabled={dragEnabled}
          editing={editing}
          lifted={placement?.from === index}
          target={placement?.from !== index && placement?.target === index}
          startDrag={startDrag}
          updateDrag={updateDrag}
          endDrag={endDrag}
          onOpen={onOpen}
          onMove={onMove}
          columns={columns}
          lastIndex={folders.length - 1}
          onMeasure={index === 0 ? (layout) => { tileSize.current = layout; } : undefined}
        />
      ))}
      {placement && folders[placement.from] ? (
        <View
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          pointerEvents="none"
          style={[styles.tile, styles.dragPreview, {
            left: placement.left, top: placement.top, width: placement.width,
          }]}>
          <TileContent item={folders[placement.from]} handle />
        </View>
      ) : null}
    </View>
  );
}

function DraggableFolder({
  folder, index, width, enabled, editing, lifted, target, startDrag, updateDrag, endDrag, onOpen, onMove, columns, lastIndex, onMeasure,
}: {
  folder: FolderTile;
  index: number;
  width: number;
  enabled: boolean;
  editing: boolean;
  lifted: boolean;
  target: boolean;
  startDrag: DragStart;
  updateDrag: DragUpdate;
  endDrag: DragEnd;
  onOpen: (id: number) => void;
  onMove: (id: number, index: number) => void;
  columns: number;
  lastIndex: number;
  onMeasure?: (layout: LayoutRectangle) => void;
}) {
  const [dragged, setDragged] = useState(false);
  const id = folder.id;
  const gesture = useMemo(() => {
    const pan = Gesture.Pan()
      .enabled(enabled)
      .minDistance(6)
      .maxPointers(1)
      .runOnJS(true)
      .activeCursor('grabbing')
      .onStart((event) => {
        setDragged(true);
        startDrag(id, index, {
          x: event.absoluteX - event.translationX,
          y: event.absoluteY - event.translationY,
        }, { x: event.absoluteX, y: event.absoluteY });
      })
      .onUpdate((event) => updateDrag(id, { x: event.absoluteX, y: event.absoluteY }))
      .onEnd((event, success) => endDrag(id, success ? { x: event.absoluteX, y: event.absoluteY } : undefined))
      .onFinalize(() => endDrag(id));
    return Platform.OS !== 'web' && !editing ? pan.activateAfterLongPress(180) : pan;
  }, [editing, enabled, endDrag, id, index, startDrag, updateDrag]);

  const keyControls = enabled && editing && Platform.OS === 'web' ? {
    onKeyDown: (event: KeyboardEvent) => {
      const shifts: Record<string, number> = {
        ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns,
      };
      const shift = shifts[event.key];
      if (shift === undefined) return;
      event.preventDefault();
      const destination = index + shift;
      if (destination >= 0 && destination <= lastIndex) onMove(id, destination);
    },
  } : {};

  const dragCursor = Platform.OS === 'web' && enabled
    ? { dataSet: { folderDrag: lifted ? 'active' : 'ready', folderReordering: editing } }
    : {};

  return (
    <GestureDetector gesture={gesture} touchAction="pan-y">
      <View
        {...dragCursor}
        collapsable={false}
        onLayout={onMeasure ? ({ nativeEvent }) => onMeasure(nativeEvent.layout) : undefined}
        style={{ width: width || '100%' }}>
        <Pressable
          {...keyControls}
          accessibilityLabel={`${folder.name}, ${folder.totals.copies.toLocaleString()} ${folder.totals.copies === 1 ? 'card' : 'cards'}`}
          accessibilityRole="button"
          accessibilityHint={editing ? 'Drag or use the arrow keys to move this folder.' : undefined}
          accessibilityActions={enabled && editing ? [
            { name: 'decrement', label: 'Move earlier' },
            { name: 'increment', label: 'Move later' },
          ] : undefined}
          onAccessibilityAction={({ nativeEvent }) => {
            const { actionName } = nativeEvent;
            if (!enabled || !editing || (actionName !== 'increment' && actionName !== 'decrement')) return;
            const destination = index + (actionName === 'decrement' ? -1 : 1);
            if (destination >= 0 && destination <= lastIndex) onMove(id, destination);
          }}
          onPressIn={() => setDragged(false)}
          onPress={() => {
            if (!editing && !dragged) onOpen(id);
          }}
          style={({ pressed }) => [
            styles.tile,
            pressed && styles.pressed,
            target && styles.dropTarget,
            lifted && styles.lifted,
          ]}>
          <TileContent item={folder} handle={enabled} />
        </Pressable>
      </View>
    </GestureDetector>
  );
}

function TileContent({ item, handle = false, summary = false }: {
  item: InventoryTile;
  handle?: boolean;
  summary?: boolean;
}) {
  const { name, cover, totals, caption } = item;
  return (
    <>
      <View style={[styles.banner, summary && styles.summaryBanner]}>
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>{cover}</View>
        {!summary ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.scrim]} /> : null}
        <View style={[styles.bannerTitle, handle && styles.bannerTitleWithHandle]}>
          <Text numberOfLines={2} style={[styles.name, summary && styles.summaryName]}>{name}</Text>
          {caption ? <Text style={styles.caption}>{caption}</Text> : null}
        </View>
        {handle ? (
          <View pointerEvents="none" style={styles.handle}>
            <Grip color={colors.paper} size={17} />
          </View>
        ) : null}
        <View style={styles.count}>
          <Text style={[styles.countNumber, summary && styles.summaryCount]}>{totals.copies.toLocaleString()}</Text>
          <Text style={styles.countLabel}>{totals.copies === 1 ? 'Card' : 'Cards'}</Text>
        </View>
      </View>
      <View style={styles.figures}>
        <InventoryFigure label="Paid" value={totals.paid === null ? '—' : formatCurrency(totals.paid)} />
        <InventoryFigure label="Market" value={totals.value === null ? '—' : formatCurrency(totals.value)} />
        <InventoryFigure
          label="Return"
          value={totals.returnPercent === null ? '—' : formatPercent(totals.returnPercent)}
          color={totals.returnPercent === null ? colors.textMuted
            : totals.returnPercent >= 0 ? colors.positive : colors.negative}
        />
      </View>
    </>
  );
}

function InventoryFigure({ label, value, color = colors.text }: {
  label: string;
  value: string;
  color?: string;
}) {
  return (
    <View style={styles.figure}>
      <Text style={styles.figureLabel}>{label}</Text>
      <Text
        adjustsFontSizeToFit
        minimumFontScale={0.72}
        numberOfLines={1}
        style={[styles.figureValue, { color }]}>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap,
  },
  tile: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: 10,
    borderWidth: 1,
    overflow: 'hidden',
  },
  pressed: {
    backgroundColor: colors.surfaceRaised,
  },
  dropTarget: {
    backgroundColor: colors.surfaceRaised,
    borderColor: colors.brand,
    outlineColor: colors.brand,
    outlineWidth: 2,
  },
  lifted: {
    opacity: 0.28,
  },
  dragPreview: {
    borderColor: colors.brand,
    elevation: 10,
    opacity: 0.93,
    position: 'absolute',
    zIndex: 10,
  },
  inventorySummary: {
    marginBottom: spacing.lg,
  },
  banner: {
    aspectRatio: 3.65,
    backgroundColor: colors.cardBackdrop,
    minHeight: 106,
    maxHeight: 156,
    overflow: 'hidden',
  },
  summaryBanner: {
    backgroundColor: colors.surfaceRaised,
    minHeight: 126,
    maxHeight: 150,
  },
  summaryMark: {
    height: 188,
    left: '44%',
    opacity: 0.28,
    position: 'absolute',
    top: -22,
    transform: [{ rotate: '-18deg' }],
    width: 124,
  },
  scrim: {
    backgroundColor: 'rgba(3, 15, 32, 0.56)',
  },
  bannerTitle: {
    gap: spacing.xs,
    left: 12,
    position: 'absolute',
    right: 66,
    top: 12,
  },
  bannerTitleWithHandle: {
    right: 56,
  },
  name: {
    color: colors.text,
    fontSize: 20,
    fontWeight: '800',
    lineHeight: 23,
    textShadowColor: 'rgba(3, 15, 32, 0.72)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  summaryName: {
    fontSize: 25,
    lineHeight: 29,
  },
  caption: {
    color: colors.paper,
    fontSize: 13,
    fontWeight: '600',
  },
  count: {
    alignItems: 'flex-end',
    bottom: 10,
    position: 'absolute',
    right: 12,
  },
  countNumber: {
    color: colors.paper,
    fontSize: 38,
    fontVariant: ['tabular-nums'],
    fontWeight: '800',
    letterSpacing: -1.3,
    lineHeight: 41,
  },
  summaryCount: {
    color: colors.text,
    fontSize: 48,
    lineHeight: 49,
  },
  countLabel: {
    color: colors.paper,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
  },
  handle: {
    alignItems: 'center',
    backgroundColor: 'rgba(3, 15, 32, 0.75)',
    borderColor: colors.border,
    borderRadius: 6,
    borderWidth: 1,
    height: 27,
    justifyContent: 'center',
    position: 'absolute',
    right: spacing.sm,
    top: spacing.sm,
    width: 27,
  },
  figures: {
    backgroundColor: colors.surface,
    borderTopColor: colors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: spacing.sm,
    minHeight: 57,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  figure: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  figureLabel: {
    color: colors.textMuted,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  figureValue: {
    fontSize: 16,
    fontVariant: ['tabular-nums'],
    fontWeight: '800',
    lineHeight: 20,
  },
});
