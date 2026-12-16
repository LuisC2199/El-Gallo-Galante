import { useCallback, useEffect, useRef, useState } from "react";

/** Track every edit, including further changes while a save is in flight. */
export function useEditorRevision(onDirtyChange?: (dirty: boolean) => void) {
  const revision = useRef(0);
  const [dirty, setDirtyInternal] = useState(false);
  const setDirty = useCallback(
    (value: boolean) => {
      revision.current++;
      setDirtyInternal(value);
      onDirtyChange?.(value);
    },
    [onDirtyChange],
  );

  // A response for a closed editor must not clear the next editor's warning.
  useEffect(() => {
    return () => { revision.current++; };
  }, []);

  return { dirty, setDirty, revision };
}
