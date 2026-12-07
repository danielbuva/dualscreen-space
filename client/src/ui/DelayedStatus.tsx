import { useEffect, useState, type HTMLAttributes } from "react";
import { duration } from "../motion/tokens";

/**
 * A loading line that appears only when the wait becomes noticeable. Warm
 * chunks and local reads usually finish within a frame or two; showing their
 * status for that long reads as a flicker. The line is inserted, not merely
 * revealed, so assistive technology announces it when it does appear.
 */
export function DelayedStatus({ children, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), duration.short);
    return () => clearTimeout(timer);
  }, []);
  return visible ? <p role="status" {...props}>{children}</p> : null;
}
