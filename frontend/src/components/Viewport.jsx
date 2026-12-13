import { forwardRef, lazy, Suspense, useLayoutEffect, useState } from "react";

const MountedViewport = lazy(() => import("./MountedViewport.jsx"));

export default forwardRef(function Viewport(
  { active = true, url, ...props },
  ref,
) {
  const [lastVisibleUrl, setLastVisibleUrl] = useState(null);
  useLayoutEffect(() => {
    if (active) setLastVisibleUrl(url);
  }, [active, url]);
  const displayedUrl = active ? url : lastVisibleUrl;
  return displayedUrl ? (
    <Suspense fallback={null}>
      <MountedViewport {...props} active={active} url={displayedUrl} ref={ref} />
    </Suspense>
  ) : null;
});
