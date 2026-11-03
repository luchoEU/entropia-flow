import type { ItemOwned, TradeItemData, OwnedHideCriteria } from '../state/inventory'
import type { ItemState } from '../state/items'
import type { TTServiceState, TTServiceInventoryWebData } from '../state/ttService'
import type { ItemData } from '../../../common/state'
import { joinDuplicates, aggregateRefinedChains, parseAggregatedName } from './inventory'

type InventoryFilterOptions = { reserve: boolean, auction: boolean, aggregateRefined: boolean }

export const computeEnrichedItems = (
  items: ItemOwned[],
  options: InventoryFilterOptions,
  itemsMap: Record<string, ItemState>,
  ttService: TTServiceState | null,
  chain: TradeItemData[] | undefined,
  hideCriteria: OwnedHideCriteria,
  forceShow: boolean
): ItemOwned[] => {
  // Helper functions to calculate hidden status based on current criteria
  const isHiddenByName = (itemName: string): boolean => hideCriteria.name.includes(itemName)
  const isHiddenByContainer = (container: string): boolean => hideCriteria.container.includes(container)
  const isHiddenByValue = (value: string): boolean => Number(value) <= hideCriteria.value

  // Filter hidden items unless explicitly showing them
  const showHidden = forceShow || hideCriteria.show
  let list = items.filter(d => {
    const hidden = {
      name: isHiddenByName(d.data.n),
      container: isHiddenByContainer(d.data.c),
      value: isHiddenByValue(d.data.v),
    }
    const isHidden = hidden.name || hidden.container || hidden.value
    return showHidden || !isHidden
  })

  let finalItems: ItemData[]
  const auctionRawItems = list.filter(d => d.data.c === 'AUCTION')
  const ownedRawItems = list.filter(d => d.data.c !== 'AUCTION')
  if (options.auction && auctionRawItems.length > 0) {
    // Legacy semantic (f8b093b): hide every item whose name appears on auction,
    // including the non-auction copies. Not just the AUCTION container rows.
    const auctionNames = new Set(auctionRawItems.map(d => d.data.n))
    const filteredOwned = ownedRawItems.filter(d => !auctionNames.has(d.data.n))
    finalItems = joinDuplicates(filteredOwned.map(d => d.data))
  } else {
    // Join owned and auction items SEPARATELY so auction items always stay
    // as distinct rows from the non-auction copies of the same item.
    finalItems = [
      ...joinDuplicates(ownedRawItems.map(d => d.data)),
      ...joinDuplicates(auctionRawItems.map(d => d.data)),
    ]
  }

  // Apply refined aggregation if enabled
  if (options.aggregateRefined) {
    finalItems = aggregateRefinedChains(finalItems, itemsMap)
  }

  const chainRootName = chain?.[0]?.name
  const ttServiceWebData: TTServiceInventoryWebData | undefined = ttService?.web?.inventory?.data?.value
  const ttServiceValueMap: Record<string, number> = ttServiceWebData?.reduce(
    (p, c) => ({ ...p, [c.name]: c.value + (p[c.name] ?? 0) }),
    {} as Record<string, number>
  ) ?? {}

  return finalItems.map(d => {
    const { baseName } = parseAggregatedName(d.n)
    const m: ItemState = itemsMap[baseName]
    let enrichedItem: ItemOwned = {
      data: d,
      c: {
        hidden: {
          name: isHiddenByName(d.n),
          container: isHiddenByContainer(d.c),
          value: isHiddenByValue(d.v),
          any: false
        }
      }
    }
    enrichedItem.c.hidden.any = enrichedItem.c.hidden.name || enrichedItem.c.hidden.container || enrichedItem.c.hidden.value

    // Add reserve amount
    if (options.reserve && m?.reserveAmount) {
      const reserve: number = parseFloat(m.reserveAmount)
      if (!isNaN(reserve)) {
        const nv = Math.max(0, Number(d.v) - reserve)
        const v = nv.toFixed(2)
        const unitValue = m.web?.item?.data?.value?.value
        const q = unitValue ? (nv / unitValue).toFixed(0) : ''
        enrichedItem.data = { ...d, v, q }
      }
    }

    // Add tabular state
    enrichedItem.t = {
      showingTradeItem: d.n === chainRootName,
      reserveAmount: m?.reserveAmount ? parseFloat(m.reserveAmount) : undefined,
      ttServiceValue: ttServiceValueMap[d.n]
    }

    return enrichedItem
  })
}

