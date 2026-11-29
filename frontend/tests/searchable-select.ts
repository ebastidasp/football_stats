import { expect, type Locator } from '@playwright/test'

export async function openOptions(control: Locator) {
  await expect(control).toBeEnabled()
  if (await control.getAttribute('aria-expanded') !== 'true') await control.click()
  await expect(control).toHaveAttribute('aria-expanded', 'true')
  const listId = await control.getAttribute('aria-controls')
  return control.page().getByRole('listbox').and(control.page().locator(`[id="${listId}"]`)).getByRole('option')
}

export async function chooseOption(control: Locator, label: string) {
  const options = await openOptions(control)
  await options.and(control.page().getByRole('option', { name: label, exact: true })).click()
  await expect(control).toHaveAttribute('aria-expanded', 'false')
}

export function selectedLabel(control: Locator, label: string) {
  return control.and(control.page().locator(`input[value=${JSON.stringify(label)}]`))
}

export async function expectOptions(control: Locator, labels: string[] | number) {
  const options = await openOptions(control)
  if (typeof labels === 'number') await expect(options).toHaveCount(labels)
  else await expect(options).toHaveText(labels)
  await control.press('Escape')
}

export async function expectDisabledOption(control: Locator, label: string) {
  const options = await openOptions(control)
  await expect(options.and(control.page().getByRole('option', { name: label, exact: true }))).toBeDisabled()
  await control.press('Escape')
}
