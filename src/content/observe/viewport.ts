export interface ViewportContainer {
  id: string;
  container: Element;
}

export type ViewportContainerInput =
  Element | ViewportContainer | readonly [id: string, container: Element];

export interface ViewportObserver {
  add(container: ViewportContainerInput, id?: string): void;
  remove(container: Element | string): void;
  disconnect(): void;
}

export interface ViewportObserverOptions {
  rootMargin?: string;
}

function isElement(value: unknown): value is Element {
  return (
    typeof value === "object" &&
    value !== null &&
    "nodeType" in value &&
    value.nodeType === 1
  );
}

function normalizeContainer(
  input: ViewportContainerInput,
  explicitId?: string,
): ViewportContainer {
  if (isElement(input)) {
    const id = explicitId ?? input.getAttribute("data-imt-id") ?? input.id;
    if (!id) {
      throw new Error("A viewport container requires an id");
    }
    return { id, container: input };
  }
  if (Array.isArray(input)) {
    return { id: input[0], container: input[1] };
  }
  return input as ViewportContainer;
}

/** Observe paragraph containers and batch ids once they approach the viewport. */
export function observeViewport(
  containers: Iterable<ViewportContainerInput>,
  onVisible: (ids: string[]) => void,
  options: ViewportObserverOptions = {},
): ViewportObserver {
  const idsByElement = new Map<Element, Set<string>>();
  const visibleIds = new Set<string>();
  let idleHandle: number | undefined;
  let timerHandle: ReturnType<typeof setTimeout> | undefined;
  let disconnected = false;

  const flush = (): void => {
    idleHandle = undefined;
    timerHandle = undefined;
    if (disconnected || visibleIds.size === 0) {
      return;
    }
    const ids = [...visibleIds];
    visibleIds.clear();
    onVisible(ids);
  };

  const schedule = (): void => {
    if (idleHandle !== undefined || timerHandle !== undefined) {
      return;
    }
    if (typeof globalThis.requestIdleCallback === "function") {
      idleHandle = globalThis.requestIdleCallback(flush, { timeout: 100 });
    } else {
      timerHandle = setTimeout(flush, 100);
    }
  };

  const IntersectionObserverConstructor = globalThis.IntersectionObserver;
  const observer = IntersectionObserverConstructor
    ? new IntersectionObserverConstructor(
        (entries) => {
          let hasVisibleEntry = false;
          for (const entry of entries) {
            if (!entry.isIntersecting) {
              continue;
            }
            const ids = idsByElement.get(entry.target);
            if (!ids || ids.size === 0) {
              continue;
            }
            for (const id of ids) {
              visibleIds.add(id);
            }
            hasVisibleEntry = true;
            observer?.unobserve(entry.target);
            idsByElement.delete(entry.target);
          }
          if (hasVisibleEntry) {
            schedule();
          }
        },
        { rootMargin: options.rootMargin ?? "100%" },
      )
    : null;

  const add = (input: ViewportContainerInput, id?: string): void => {
    if (disconnected) {
      return;
    }
    const normalized = normalizeContainer(input, id);
    let ids = idsByElement.get(normalized.container);
    const alreadyObserved = ids !== undefined && ids.size > 0;
    if (!ids) {
      ids = new Set<string>();
      idsByElement.set(normalized.container, ids);
    }
    ids.add(normalized.id);
    if (observer) {
      if (!alreadyObserved) {
        observer.observe(normalized.container);
      }
    } else {
      visibleIds.add(normalized.id);
      schedule();
    }
  };

  const remove = (containerOrId: Element | string): void => {
    if (isElement(containerOrId)) {
      const ids = idsByElement.get(containerOrId);
      if (ids) {
        for (const id of ids) {
          visibleIds.delete(id);
        }
      }
      observer?.unobserve(containerOrId);
      idsByElement.delete(containerOrId);
      return;
    }

    visibleIds.delete(containerOrId);
    for (const [container, ids] of [...idsByElement.entries()]) {
      if (!ids.delete(containerOrId)) {
        continue;
      }
      if (ids.size === 0) {
        observer?.unobserve(container);
        idsByElement.delete(container);
      }
    }
  };

  const disconnect = (): void => {
    disconnected = true;
    observer?.disconnect();
    idsByElement.clear();
    visibleIds.clear();
    if (idleHandle !== undefined) {
      globalThis.cancelIdleCallback?.(idleHandle);
    }
    if (timerHandle !== undefined) {
      clearTimeout(timerHandle);
    }
    idleHandle = undefined;
    timerHandle = undefined;
  };

  for (const container of containers) {
    add(container);
  }

  return { add, remove, disconnect };
}
