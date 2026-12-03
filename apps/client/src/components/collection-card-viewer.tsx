import { Image } from 'expo-image';
import { ChevronLeft, ChevronRight, ImageOff } from 'lucide-react-native';
import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { Animated, Easing, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useReducedMotion } from 'react-native-reanimated';

import { colors, spacing } from '@/constants/theme';
import { type CollectionEntry, resolveImageURL } from '@/lib/api';

export type CollectionCardNavigation = {
  previous?: CollectionEntry;
  next?: CollectionEntry;
  index: number;
  total: number;
  onSelect: (id: number) => void;
};

const cardAspectRatio = 5 / 7;
const slideGap = spacing.sm;
type SlideDirection = -1 | 0 | 1;

export function CollectionCardViewer({ entry, catalogImage, navigation, compact }: {
  entry: CollectionEntry;
  catalogImage: string | null;
  navigation: CollectionCardNavigation;
  compact: boolean;
}) {
  const { height } = useWindowDimensions();
  const reduceMotion = useReducedMotion();
  const { previous, next, index, total, onSelect } = navigation;
  const activeIndex = Math.max(0, index);
  const [width, setWidth] = useState(0);
  const [position] = useState(() => new Animated.Value(activeIndex));
  const [changingCard, setChangingCard] = useState(false);
  const cardWidth = Math.floor(Math.min(width * 0.86, height * 0.58 * cardAspectRatio, 340));
  const cardHeight = cardWidth / cardAspectRatio;
  const stride = cardWidth + slideGap;
  const hasNeighbors = !!(previous || next);

  useEffect(() => () => position.stopAnimation(), [position]);
  useLayoutEffect(() => {
    position.setValue(activeIndex);
  }, [activeIndex, entry.id, position]);

  const slide = useCallback((direction: SlideDirection) => {
    if (changingCard) return;
    const target = direction === 1 ? next : direction === -1 ? previous : undefined;
    const destination = target ? activeIndex + direction : activeIndex;
    if (reduceMotion) {
      position.setValue(destination);
      if (target) onSelect(target.id);
      return;
    }
    if (target) setChangingCard(true);
    Animated.timing(position, {
      toValue: destination,
      duration: target ? 260 : 180,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
    }).start(({ finished }) => {
      if (target) {
        if (finished) onSelect(target.id);
        setChangingCard(false);
      }
    });
  }, [activeIndex, changingCard, next, onSelect, position, previous, reduceMotion]);

  const gesture = useMemo(() => (
    Gesture.Pan()
      .enabled(hasNeighbors)
      .activeOffsetX([-12, 12])
      .failOffsetY([-10, 10])
      .maxPointers(1)
      .runOnJS(true)
      .onUpdate(({ translationX }) => {
        if (changingCard || reduceMotion) return;
        const left = next ? -stride : -spacing.lg;
        const right = previous ? stride : spacing.lg;
        const offset = Math.max(left, Math.min(right, translationX));
        position.setValue(activeIndex - offset / stride);
      })
      .onEnd(({ translationX, velocityX }, success) => {
        if (changingCard) return;
        const swipe = success && (Math.abs(translationX) > 48 ||
          (Math.abs(translationX) > 18 && Math.abs(velocityX) > 550));
        slide(swipe ? (translationX < 0 ? 1 : -1) : 0);
      })
  ), [activeIndex, changingCard, hasNeighbors, next, position, previous, reduceMotion, slide, stride]);

  const slides = [previous, entry, next];
  return (
    <View style={[styles.viewer, !compact && styles.viewerWide]} onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}>
      <GestureDetector gesture={gesture} touchAction="pan-y">
        <View collapsable={false} style={[styles.stage, { height: cardHeight }]} testID="collection-card-viewer">
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            {width > 0 ? slides.map((card, slot) => {
              if (!card) return null;
              const active = slot === 1;
              return (
                <ViewerSlide
                  key={card.id}
                  entry={card}
                  catalogImage={active ? catalogImage : null}
                  active={active}
                  index={activeIndex + slot - 1}
                  position={position}
                  left={(width - cardWidth) / 2}
                  width={cardWidth}
                  stride={stride}
                />
              );
            }) : null}
          </View>
        </View>
      </GestureDetector>
      {hasNeighbors ? (
        <View style={styles.controls}>
          <Pressable accessibilityRole="button" accessibilityLabel="Previous card" disabled={!previous || changingCard}
            onPress={() => slide(-1)} style={[styles.arrow, !previous && styles.disabled]}>
            <ChevronLeft color={colors.brand} size={22} />
          </Pressable>
          <Text accessibilityLiveRegion="polite" style={styles.position}>
            {index + 1} of {total.toLocaleString()}
          </Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Next card" disabled={!next || changingCard}
            onPress={() => slide(1)} style={[styles.arrow, !next && styles.disabled]}>
            <ChevronRight color={colors.brand} size={22} />
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

function ViewerSlide({ entry, catalogImage, active, index, position, left, width, stride }: {
  entry: CollectionEntry;
  catalogImage: string | null;
  active: boolean;
  index: number;
  position: Animated.Value;
  left: number;
  width: number;
  stride: number;
}) {
  const motion = useMemo(() => {
    const distance = Animated.subtract(index, position);
    return {
      opacity: distance.interpolate({
        inputRange: [-1, 0, 1], outputRange: [0.56, 1, 0.56], extrapolate: 'clamp',
      }),
      transform: [{ translateX: Animated.multiply(distance, stride) }],
    };
  }, [index, position, stride]);

  return (
    <Animated.View accessibilityElementsHidden={!active} aria-hidden={!active}
      style={[styles.frame, { left, width }, motion]}>
      <ViewerImage entry={entry} catalogImage={catalogImage} active={active} />
    </Animated.View>
  );
}

function ViewerImage({ entry, catalogImage, active }: {
  entry: CollectionEntry;
  catalogImage: string | null;
  active: boolean;
}) {
  const [failed, setFailed] = useState<string[]>([]);
  const source = [entry.imageUrl, catalogImage, entry.artworkUrl]
    .map(resolveImageURL)
    .find((url): url is string => !!url && !failed.includes(url));
  return source ? (
    <Image
      accessible={active}
      accessibilityLabel={active ? `${entry.cardName} card image` : undefined}
      allowDownscaling={false}
      cachePolicy="memory-disk"
      contentFit="contain"
      source={source}
      onError={() => setFailed((urls) => urls.includes(source) ? urls : [...urls, source])}
      style={StyleSheet.absoluteFill}
    />
  ) : (
    <View style={styles.unavailable}>
      <ImageOff color={colors.textMuted} size={25} />
      {active ? <Text style={styles.position}>Card image unavailable</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  viewer: { alignSelf: 'center', gap: spacing.xs, width: '100%' },
  viewerWide: { alignSelf: 'flex-start', width: 336 },
  stage: { overflow: 'hidden' },
  frame: {
    backgroundColor: colors.cardBackdrop, borderRadius: 10, bottom: 0, top: 0,
    overflow: 'hidden', position: 'absolute',
  },
  controls: { alignItems: 'center', flexDirection: 'row', gap: spacing.md, justifyContent: 'center' },
  arrow: {
    alignItems: 'center', backgroundColor: colors.surfaceRaised, borderColor: colors.border,
    borderRadius: 8, borderWidth: 1, height: 44, justifyContent: 'center', width: 44,
  },
  disabled: { opacity: 0.35 },
  position: { color: colors.textMuted, fontSize: 13, fontVariant: ['tabular-nums'] },
  unavailable: { alignItems: 'center', flex: 1, gap: spacing.sm, justifyContent: 'center' },
});
