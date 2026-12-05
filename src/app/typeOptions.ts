import type { Option } from '../components/Fields'
import type { CategoryNode } from '../lib/categories'
import type { Category } from '../lib/model'

const label = (emoji: string, name: string) => (emoji ? `${emoji} ${name}` : name)

/** Типи для системного списку вибору: підтип стоїть одразу під своїм типом і названий разом із ним. */
export function typeOptions(tree: readonly CategoryNode[], categoryName: (category: Category | undefined) => string): Option[] {
  return tree.flatMap(({ category, children }) => [
    { value: category.id, label: label(category.emoji, categoryName(category)) },
    ...children.map((child) => ({
      value: child.id,
      label: label(child.emoji, `${categoryName(category)} · ${categoryName(child)}`),
    })),
  ])
}
