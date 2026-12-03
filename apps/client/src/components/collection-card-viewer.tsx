import { Image } from 'expo-image';
import { ChevronLeft, ChevronRight, ImageOff } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { Animated, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';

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

export function CollectionCardViewer({ entry, catalogImage, navigation, compact }: {
  entry: CollectionEntry;
  catalogImage: string | null;
  navigation: CollectionCardNavigation;
  compact: boolean;
}) {
  const { height } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const [translation] = useState(() => new Animated.Value(0));
  const [changingCard, setChangingCard] = useState(false);
  const { previous, next, index, total, onSelect } = navigation;
  const cardWidth = Math.floor(Math.min(width * 0.86, height * 0.58 * cardAspectRatio, 340));
  const cardHeight = cardWidth / cardAspectRatio;
  const stride = cardWidth + slideGap;
  const hasNeighbors = !!(previous || next);

  useEffect(() => () => translation.stopAnimation(), [translation]);

  const gesture = useMemo(() => (
    Gesture.Pan()
      .enabled(hasNeighbors)
      .activeOffsetX([-12, 12])
      .failOffsetY([-10, 10])
      .maxPointers(1)
      .runOnJS(true)
      .onUpdate(({ translationX }) => {
        if (changingCard) return;
        const left = next ? -stride : -spacing.lg;
        const right = previous ? stride : spacing.lg;
        translation.setValue(Math.max(left, Math.min(right, translationX)));
      })
      .onEnd(({ translationX, velocityX }, success) => {
        if (changingCard) return;
        const swipe = success && (Math.abs(translationX) > 48 ||
          (Math.abs(translationX) > 18 && Math.abs(velocityX) > 550));
        const target = swipe ? (translationX < 0 ? next : previous) : undefined;
        const destination = target ? (translationX < 0 ? -stride : stride) : 0;
        if (target) setChangingCard(true);
        Animated.timing(translation, { toValue: destination, duration: 180, useNativeDriver: Platform.OS !== 'web' })
          .start(({ finished }) => {
            if (!target) return;
            if (finished) onSelect(target.id);
            setChangingCard(false);
          });
      })
  ), [changingCard, hasNeighbors, next, onSelect, previous, stride, translation]);

  const slides = [previous, entry, next];
  return (
    <View style={[styles.viewer, !compact && styles.viewerWide]} onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}>
      <GestureDetector gesture={gesture} touchAction="pan-y">
        <View collapsable={false} style={[styles.stage, { height: cardHeight }]} testID="collection-card-viewer">
          <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { transform: [{ translateX: translation }] }]}>
            {width > 0 ? slides.map((card, slot) => {
              if (!card) return null;
              const active = slot === 1;
              return (
                <View
                  key={card.id}
                  accessibilityElementsHidden={!active}
                  aria-hidden={!active}
                  style={[styles.frame, !active && styles.adjacent, {
                    left: (width - cardWidth) / 2 + (slot - 1) * stride, width: cardWidth,
                  }]}>
                  <ViewerImage entry={card} catalogImage={active ? catalogImage : null} active={active} />
                </View>
              );
            }) : null}
          </Animated.View>
        </View>
      </GestureDetector>
      {hasNeighbors ? (
        <View style={styles.controls}>
          <Pressable accessibilityRole="button" accessibilityLabel="Previous card" disabled={!previous || changingCard}
            onPress={() => { if (previous) onSelect(previous.id); }} style={[styles.arrow, !previous && styles.disabled]}>
            <ChevronLeft color={colors.brand} size={22} />
          </Pressable>
          <Text accessibilityLiveRegion="polite" style={styles.position}>
            {index + 1} of {total.toLocaleString()}
          </Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Next card" disabled={!next || changingCard}
            onPress={() => { if (next) onSelect(next.id); }} style={[styles.arrow, !next && styles.disabled]}>
            <ChevronRight color={colors.brand} size={22} />
          </Pressable>
        </View>
      ) : null}
    </View>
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
      allowDownscaling={!active}
      cachePolicy="disk"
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
  adjacent: { opacity: 0.56 },
  controls: { alignItems: 'center', flexDirection: 'row', gap: spacing.md, justifyContent: 'center' },
  arrow: {
    alignItems: 'center', backgroundColor: colors.surfaceRaised, borderColor: colors.border,
    borderRadius: 8, borderWidth: 1, height: 44, justifyContent: 'center', width: 44,
  },
  disabled: { opacity: 0.35 },
  position: { color: colors.textMuted, fontSize: 13, fontVariant: ['tabular-nums'] },
  unavailable: { alignItems: 'center', flex: 1, gap: spacing.sm, justifyContent: 'center' },
});
