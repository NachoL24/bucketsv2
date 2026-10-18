import React, { type ComponentProps } from "react";
/** Shared navigation: regular URLs on web; the local Android shell intercepts
 * supported paths without depending on the Next.js router runtime. */
export function FeatureLink(props: ComponentProps<"a">) {
  return <a {...props} />;
}
