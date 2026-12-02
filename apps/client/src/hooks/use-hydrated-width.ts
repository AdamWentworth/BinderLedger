import { useWindowDimensions } from 'react-native';

import { useHydrated } from './use-hydrated';

export function useHydratedWidth(): number {
  const { width } = useWindowDimensions();
  const hydrated = useHydrated();
  return hydrated ? width : 0;
}
