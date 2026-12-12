import { Image } from "expo-image";

import { T3_CODE_BRAND_MARK_SOURCE } from "./brandAssets";

export function BrainCodeMark(props: { readonly size: number }) {
  return (
    <Image
      source={T3_CODE_BRAND_MARK_SOURCE}
      accessibilityIgnoresInvertColors
      style={{ width: props.size, height: props.size, borderRadius: props.size * 0.22 }}
    />
  );
}
