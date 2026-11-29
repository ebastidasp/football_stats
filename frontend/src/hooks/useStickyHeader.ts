import { useLayoutEffect, useRef } from 'react'

export function useStickyHeader() {
  const ref = useRef<HTMLElement>(null)

  useLayoutEffect(() => {
    const header = ref.current
    const shell = header?.parentElement
    if (!header || !shell) return

    // Use the rendered height so wrapping and zoom keep scroll offsets in sync.
    const update = () => shell.style.setProperty('--header-height', `${header.getBoundingClientRect().height}px`)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(header, { box: 'border-box' })
    return () => {
      observer.disconnect()
      shell.style.removeProperty('--header-height')
    }
  }, [])

  return ref
}
