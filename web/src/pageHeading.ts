export function visiblePageHeading(selector: string) {
  return Array.from(document.querySelectorAll<HTMLElement>(selector)).find(heading =>
    !heading.closest('[hidden], [inert], #site-feedback-root') && (heading.checkVisibility?.() ?? true))
}
