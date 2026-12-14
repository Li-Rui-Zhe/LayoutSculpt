import { forwardRef, lazy, Suspense, useLayoutEffect, useState } from "react";

const MountedViewport = lazy(() => import("./MountedViewport.jsx"));

export default forwardRef(function Viewport(
  { active = true, url, layoutUrl, ...props },
  ref,
) {
  const [lastVisible, setLastVisible] = useState(null);
  useLayoutEffect(() => {
    if (active) setLastVisible({ url, layoutUrl });
  }, [active, url, layoutUrl]);
  const displayed = active ? { url, layoutUrl } : lastVisible;
  return displayed?.url ? (
    <Suspense fallback={null}>
      <MountedViewport {...props} active={active} {...displayed} ref={ref} />
    </Suspense>
  ) : null;
});
